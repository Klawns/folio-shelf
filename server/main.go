package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const pdfWriteTimeout = 5 * time.Minute

var errCatalogChanged = errors.New("catalog changed during scan")

type service struct {
	catalog   atomic.Pointer[index]
	catalogMu sync.Mutex
	indexPath string
	root      string
	marker    string
	reads     chan struct{}
	ready     atomic.Bool
	covers    string
	coverTool string
	pdfWork   chan struct{}
}

type scanState struct {
	LastSuccessful time.Time `json:"lastSuccessful,omitempty"`
	PausedAt       time.Time `json:"pausedAt,omitempty"`
}

func loadScanState(name string) scanState {
	data, err := os.ReadFile(name)
	if err != nil {
		return scanState{}
	}
	var state scanState
	if json.Unmarshal(data, &state) != nil {
		return scanState{}
	}
	return state
}

func saveScanState(name string, state scanState) error {
	if err := os.MkdirAll(filepath.Dir(name), 0750); err != nil {
		return err
	}
	data, err := json.Marshal(state)
	if err != nil {
		return err
	}
	temp, err := os.CreateTemp(filepath.Dir(name), ".scan-state-*")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	if _, err = temp.Write(data); err == nil {
		err = temp.Sync()
	}
	if closeErr := temp.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(temp.Name(), name)
}

func pausedDuration(state scanState, now time.Time, interval time.Duration) time.Duration {
	if !state.PausedAt.IsZero() {
		return max(0, now.Sub(state.PausedAt))
	}
	if state.LastSuccessful.IsZero() || now.Sub(state.LastSuccessful) <= interval*2 {
		return 0
	}
	return max(0, now.Sub(state.LastSuccessful.Add(interval)))
}

func (s *service) openRoot() (*os.Root, error) {
	root, err := os.OpenRoot(s.root)
	if err != nil {
		return nil, err
	}
	marker, err := root.Stat(s.marker)
	if err != nil || !marker.Mode().IsRegular() {
		root.Close()
		return nil, os.ErrNotExist
	}
	return root, nil
}

func writeJSON(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(value)
}

func (s *service) routes(corsOrigins string) http.Handler {
	allowedOrigins := make(map[string]bool)
	for _, origin := range strings.Split(corsOrigins, ",") {
		if origin = strings.TrimSpace(origin); origin != "" && origin != "*" {
			allowedOrigins[origin] = true
		}
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		health := map[string]any{"version": applicationVersion, "catalogReady": s.ready.Load()}
		if current := s.catalog.Load(); current != nil {
			health["catalogVersion"] = current.Version
		}
		writeJSON(w, health)
	})
	mux.HandleFunc("GET /api/v1/books", s.listBooks)
	mux.HandleFunc("GET /api/v1/books/{id}", s.getBook)
	mux.HandleFunc("GET /api/v1/books/{id}/file", s.getBook)
	mux.HandleFunc("GET /api/v1/books/{id}/cover", s.getBook)
	mux.HandleFunc("DELETE /api/v1/books/{id}", s.deleteMissingBook)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Add("Vary", "Origin")
		if origin := r.Header.Get("Origin"); allowedOrigins[origin] {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Expose-Headers", "Accept-Ranges, Content-Range, Content-Length, ETag")
			if r.Method == http.MethodOptions {
				w.Header().Set("Access-Control-Allow-Methods", "GET, HEAD, DELETE")
				w.Header().Set("Access-Control-Allow-Headers", "Range, If-Range, If-Match")
				w.WriteHeader(http.StatusNoContent)
				return
			}
		}
		mux.ServeHTTP(w, r)
	})
}

func (s *service) deleteMissingBook(w http.ResponseWriter, r *http.Request) {
	if !s.ready.Load() {
		http.Error(w, "Catalog unavailable", http.StatusServiceUnavailable)
		return
	}
	s.catalogMu.Lock()
	defer s.catalogMu.Unlock()
	current := s.catalog.Load()
	if current == nil {
		http.Error(w, "Catalog unavailable", http.StatusServiceUnavailable)
		return
	}
	if strings.Trim(r.Header.Get("If-Match"), "\"") != current.Version {
		http.Error(w, "Catalog changed", http.StatusConflict)
		return
	}
	books := make([]record, 0, len(current.Books))
	removed := false
	for _, entry := range current.Books {
		if entry.ID == r.PathValue("id") {
			if entry.Availability != missingStatus {
				http.Error(w, "Only missing books can be removed", http.StatusConflict)
				return
			}
			removed = true
			continue
		}
		books = append(books, entry)
	}
	if !removed {
		http.NotFound(w, r)
		return
	}
	next := index{Schema: current.Schema, Version: newID(), Books: books}
	if err := saveIndex(s.indexPath, next); err != nil {
		http.Error(w, "Could not persist catalog", http.StatusInternalServerError)
		return
	}
	s.catalog.Store(&next)
	writeJSON(w, map[string]string{"version": next.Version})
}

func (s *service) listBooks(w http.ResponseWriter, r *http.Request) {
	current := s.catalog.Load()
	if current == nil {
		http.Error(w, "Catalog unavailable", http.StatusServiceUnavailable)
		return
	}
	q := r.URL.Query()
	offset := 0
	if cursor := q.Get("cursor"); cursor != "" {
		version, rawOffset, ok := strings.Cut(cursor, ":")
		if !ok || version != current.Version {
			http.Error(w, "Catalog changed", http.StatusConflict)
			return
		}
		var err error
		offset, err = strconv.Atoi(rawOffset)
		if err != nil || offset < 0 || offset > len(current.Books) {
			http.Error(w, "Invalid cursor", http.StatusBadRequest)
			return
		}
	}
	books := make([]book, 0, 100)
	search, category := strings.ToLower(q.Get("q")), q.Get("category")
	next := ""
	for i := offset; i < len(current.Books); i++ {
		entry := current.Books[i]
		if !strings.Contains(strings.ToLower(entry.Title+" "+entry.Author), search) || (category != "" && entry.Category != category) {
			continue
		}
		if len(books) == 100 {
			next = current.Version + ":" + strconv.Itoa(i)
			break
		}
		books = append(books, entry.book)
	}
	writeJSON(w, map[string]any{"version": current.Version, "books": books, "nextCursor": next})
}

func (s *service) getBook(w http.ResponseWriter, r *http.Request) {
	current := s.catalog.Load()
	if current == nil {
		http.Error(w, "Catalog unavailable", http.StatusServiceUnavailable)
		return
	}
	for _, entry := range current.Books {
		if entry.ID != r.PathValue("id") {
			continue
		}
		if strings.HasSuffix(r.URL.Path, "/cover") {
			s.serveCover(w, r, entry)
			return
		}
		if !strings.HasSuffix(r.URL.Path, "/file") {
			writeJSON(w, entry.book)
			return
		}
		if entry.Availability != "available" {
			break
		}
		s.serveFile(w, r, entry)
		return
	}
	http.NotFound(w, r)
}

func (s *service) serveFile(w http.ResponseWriter, r *http.Request, entry record) {
	select {
	case s.reads <- struct{}{}:
		defer func() { <-s.reads }()
	default:
		http.Error(w, "Server busy", http.StatusServiceUnavailable)
		return
	}
	root, err := s.openRoot()
	if err != nil {
		http.Error(w, "Library unavailable", http.StatusServiceUnavailable)
		return
	}
	defer root.Close()
	name := filepath.FromSlash(entry.Path)
	before, err := root.Lstat(name)
	if err != nil || !before.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	file, err := root.Open(name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !os.SameFile(before, info) || !info.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	if info.Size() != entry.Size || !info.ModTime().Equal(entry.Modified) {
		http.Error(w, "Catalog update required", http.StatusServiceUnavailable)
		return
	}
	var signature [1024]byte
	n, _ := file.ReadAt(signature[:], 0)
	if !bytes.Contains(signature[:n], []byte("%PDF-")) {
		http.Error(w, "Invalid PDF", http.StatusUnsupportedMediaType)
		return
	}
	// Bound the response while this request holds a reader slot.
	if err := http.NewResponseController(w).SetWriteDeadline(time.Now().Add(pdfWriteTimeout)); err != nil {
		http.Error(w, "Could not set PDF response deadline", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Cache-Control", "private, max-age=0, must-revalidate")
	w.Header().Set("ETag", entry.ETag)
	http.ServeContent(w, r, "book.pdf", info.ModTime(), file)
}

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func main() {
	origin, err := url.Parse(os.Getenv("LIBRARY_PUBLIC_URL"))
	if err != nil || origin.Scheme != "https" || origin.Hostname() == "" || origin.User != nil ||
		origin.RawQuery != "" || origin.ForceQuery || origin.Fragment != "" || (origin.Path != "" && origin.Path != "/") {
		log.Fatal("LIBRARY_PUBLIC_URL must be an HTTPS origin")
	}
	origin.Path, origin.RawPath = "", ""
	origin.Host = strings.ToLower(strings.TrimSuffix(origin.Host, ":443"))
	publicURL := origin.String()
	if len(publicURL)+len("/api/v1/books//file")+36 > 300 {
		log.Fatal("LIBRARY_PUBLIC_URL is too long for PDF++ references")
	}
	address := env("LIBRARY_LISTEN", "127.0.0.1:8091")
	host, _, err := net.SplitHostPort(address)
	if ip := net.ParseIP(host); err != nil || ip == nil || !ip.IsLoopback() {
		log.Fatal("LIBRARY_LISTEN must be loopback")
	}
	interval, err := time.ParseDuration(env("LIBRARY_SCAN_INTERVAL", "1m"))
	if err != nil || interval < time.Minute {
		log.Fatal("LIBRARY_SCAN_INTERVAL must be at least one minute")
	}
	s := &service{root: env("LIBRARY_ROOT", "/srv/biblioteca/livros"), marker: ".obsidian-library", reads: make(chan struct{}, 4)}
	indexPath := env("LIBRARY_INDEX", "/var/lib/obsidian-library/catalog.json")
	s.indexPath = indexPath
	s.covers = filepath.Join(filepath.Dir(indexPath), "covers")
	infoTool, _ := exec.LookPath("pdfinfo")
	var coverTool string
	if env("LIBRARY_GENERATE_COVERS", "true") == "true" {
		coverTool, _ = exec.LookPath("pdftoppm")
	}
	s.coverTool = coverTool
	s.pdfWork = make(chan struct{}, 1)
	previous, err := loadIndex(indexPath)
	if err != nil {
		log.Fatal("could not load catalog index")
	}
	s.catalog.Store(&previous)
	if _, err := os.Stat(indexPath); err == nil {
		s.ready.Store(true)
	}
	scanStatePath := filepath.Join(filepath.Dir(indexPath), "scan-state.json")
	state := loadScanState(scanStatePath)
	go func() {
		tick := time.NewTicker(interval)
		defer tick.Stop()
		for {
			scanStarted := time.Now()
			pausedFor := pausedDuration(state, scanStarted, interval)
			root, err := s.openRoot()
			var scannedFrom index
			if err == nil {
				current := s.catalog.Load()
				if current == nil {
					current = &previous
				}
				scannedFrom = *current
				var next index
				next, err = scanAfter(root, scannedFrom, publicURL, scanStarted, pausedFor)
				if err == nil {
					// Reopen the configured path before committing in case the drive disappeared.
					var mounted *os.Root
					mounted, err = s.openRoot()
					if err == nil {
						before, beforeErr := root.Stat(".")
						after, afterErr := mounted.Stat(".")
						mounted.Close()
						if beforeErr != nil || afterErr != nil || !os.SameFile(before, after) {
							err = os.ErrNotExist
						}
					}
				}
				root.Close()
				if err == nil {
					s.catalogMu.Lock()
					current := s.catalog.Load()
					if current == nil || current.Version != scannedFrom.Version {
						err = errCatalogChanged
					} else if next.Version != scannedFrom.Version {
						err = saveIndex(indexPath, next)
					}
					if err == nil {
						previous = next
						s.catalog.Store(&next)
						s.ready.Store(true)
					}
					s.catalogMu.Unlock()
				}
				if err == nil {
					s.catalogMu.Lock()
					current := s.catalog.Load()
					if current != nil {
						previous = s.enrich(*current, indexPath, infoTool, coverTool)
					}
					s.catalogMu.Unlock()
					state = scanState{LastSuccessful: time.Now()}
					if saveErr := saveScanState(scanStatePath, state); saveErr != nil {
						state = scanState{LastSuccessful: time.Now(), PausedAt: time.Now()}
						log.Print("could not persist catalog scan state")
					}
				}
			}
			if errors.Is(err, errCatalogChanged) {
				<-tick.C
				continue
			}
			if err != nil {
				if state.PausedAt.IsZero() {
					state.PausedAt = time.Now()
				}
				if saveErr := saveScanState(scanStatePath, state); saveErr != nil {
					log.Print("could not persist paused catalog scan state")
				}
				s.ready.Store(false)
				log.Print("catalog scan failed; previous catalog retained")
			}
			<-tick.C
		}
	}()
	server := &http.Server{Addr: address, Handler: s.routes(os.Getenv("LIBRARY_PDF_ORIGIN")), ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 60 * time.Second}
	log.Fatal(server.ListenAndServe())
}
