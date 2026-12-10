package main

import (
	"encoding/json"
	"errors"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	pdfWriteTimeout       = 5 * time.Minute
	maxPublicURLLength    = 300
	bookIDLength          = 36
	maxConcurrentReads    = 4
	maxConcurrentPDFWork  = 1
	readHeaderTimeout     = 5 * time.Second
	idleConnectionTimeout = 60 * time.Second
)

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
	if len(publicURL)+len("/api/v1/books//file")+bookIDLength > maxPublicURLLength {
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
	s := &service{root: env("LIBRARY_ROOT", "/srv/biblioteca/livros"), marker: ".obsidian-library", reads: make(chan struct{}, maxConcurrentReads)}
	indexPath := env("LIBRARY_INDEX", "/var/lib/obsidian-library/catalog.json")
	s.indexPath = indexPath
	s.covers = filepath.Join(filepath.Dir(indexPath), "covers")
	infoTool, _ := exec.LookPath("pdfinfo")
	var coverTool string
	if env("LIBRARY_GENERATE_COVERS", "true") == "true" {
		coverTool, _ = exec.LookPath("pdftoppm")
	}
	s.coverTool = coverTool
	s.pdfWork = make(chan struct{}, maxConcurrentPDFWork)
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
	server := &http.Server{Addr: address, Handler: s.routes(os.Getenv("LIBRARY_PDF_ORIGIN")), ReadHeaderTimeout: readHeaderTimeout, IdleTimeout: idleConnectionTimeout}
	log.Fatal(server.ListenAndServe())
}

