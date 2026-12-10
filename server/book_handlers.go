package main

import (
	"bytes"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const catalogPageSize = 100
const pdfSignatureBytes = 1024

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
	books := make([]book, 0, catalogPageSize)
	search, category := strings.ToLower(q.Get("q")), q.Get("category")
	next := ""
	for i := offset; i < len(current.Books); i++ {
		entry := current.Books[i]
		if !strings.Contains(strings.ToLower(entry.Title+" "+entry.Author), search) || (category != "" && entry.Category != category) {
			continue
		}
		if len(books) == catalogPageSize {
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
	var signature [pdfSignatureBytes]byte
	n, _ := file.ReadAt(signature[:], 0)
	if !bytes.Contains(signature[:n], []byte("%PDF-")) {
		http.Error(w, "Invalid PDF", http.StatusUnsupportedMediaType)
		return
	}
	if err := http.NewResponseController(w).SetWriteDeadline(time.Now().Add(pdfWriteTimeout)); err != nil {
		http.Error(w, "Could not set PDF response deadline", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Cache-Control", "private, max-age=0, must-revalidate")
	w.Header().Set("ETag", entry.ETag)
	http.ServeContent(w, r, "book.pdf", info.ModTime(), file)
}

