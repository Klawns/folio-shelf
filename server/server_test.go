package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const testOrigin = "https://books.example.test"

func TestPausedDurationIgnoresUnavailableAndUnobservedIntervals(t *testing.T) {
	lastScan := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	interval := time.Minute
	now := lastScan.Add(10 * time.Minute)
	if got := pausedDuration(scanState{LastSuccessful: lastScan}, now, interval); got != 9*time.Minute {
		t.Fatalf("unobserved time should pause after one scan interval, got %s", got)
	}
	if got := pausedDuration(scanState{LastSuccessful: lastScan, PausedAt: lastScan.Add(time.Minute)}, now, interval); got != 9*time.Minute {
		t.Fatalf("failed scan should pause from its first failure, got %s", got)
	}
	if got := pausedDuration(scanState{LastSuccessful: lastScan}, lastScan.Add(interval), interval); got != 0 {
		t.Fatalf("normal scan interval should not pause, got %s", got)
	}
}

func TestDeleteMissingBookUsesCatalogVersionAndPersists(t *testing.T) {
	s := testLibrary(t)
	s.indexPath = filepath.Join(t.TempDir(), "catalog.json")
	current := index{Schema: 1, Version: "current", Books: []record{{book: book{
		ID: firstBookID, Title: "Missing", Availability: missingStatus,
	}}}}
	if err := saveIndex(s.indexPath, current); err != nil {
		t.Fatal(err)
	}
	s.catalog.Store(&current)
	s.ready.Store(true)
	handler := s.routes("https://obsidian.example")

	stale := httptest.NewRecorder()
	staleRequest := httptest.NewRequest(http.MethodDelete, "/api/v1/books/"+firstBookID, nil)
	staleRequest.Header.Set("If-Match", "stale")
	handler.ServeHTTP(stale, staleRequest)
	if stale.Code != http.StatusConflict || len(s.catalog.Load().Books) != 1 {
		t.Fatalf("stale removal should be rejected without changing the catalog: %d", stale.Code)
	}

	removed := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodDelete, "/api/v1/books/"+firstBookID, nil)
	request.Header.Set("If-Match", current.Version)
	handler.ServeHTTP(removed, request)
	if removed.Code != http.StatusOK || len(s.catalog.Load().Books) != 0 {
		t.Fatalf("missing book was not removed: status %d, catalog %+v", removed.Code, s.catalog.Load())
	}
	persisted, err := loadIndex(s.indexPath)
	if err != nil || len(persisted.Books) != 0 {
		t.Fatalf("removed book was not persisted: %+v, %v", persisted, err)
	}
}

func TestDeleteMissingBookCannotRemoveAvailableBook(t *testing.T) {
	s := testLibrary(t)
	s.indexPath = filepath.Join(t.TempDir(), "catalog.json")
	current := index{Schema: 1, Version: "current", Books: []record{{book: book{
		ID: firstBookID, Title: "Available", Availability: availableStatus,
	}}}}
	s.catalog.Store(&current)
	s.ready.Store(true)
	request := httptest.NewRequest(http.MethodDelete, "/api/v1/books/"+firstBookID, nil)
	request.Header.Set("If-Match", current.Version)
	response := httptest.NewRecorder()
	s.routes("").ServeHTTP(response, request)
	if response.Code != http.StatusConflict || len(s.catalog.Load().Books) != 1 {
		t.Fatalf("available book should not be removable from the missing-book endpoint: %d", response.Code)
	}
}

func testLibrary(t *testing.T) *service {
	t.Helper()
	dir := t.TempDir()
	put(t, dir, ".obsidian-library", "")
	return &service{root: dir, marker: ".obsidian-library", reads: make(chan struct{}, 2)}
}

func put(t *testing.T, directory, name, contents string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(directory, name), []byte(contents), 0600); err != nil {
		t.Fatal(err)
	}
}

func scanTestLibrary(t *testing.T, s *service, previous index) index {
	t.Helper()
	root, err := s.openRoot()
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	next, err := scan(root, previous, testOrigin)
	if err != nil {
		t.Fatal(err)
	}
	s.catalog.Store(&next)
	return next
}

func TestHealthReportsCatalogVersion(t *testing.T) {
	s := testLibrary(t)
	put(t, s.root, "book.pdf", "%PDF-1.7 example")
	catalog := scanTestLibrary(t, s, index{})
	s.ready.Store(true)
	response := httptest.NewRecorder()
	s.routes("").ServeHTTP(response, httptest.NewRequest("GET", "/health", nil))

	var health struct {
		Version        string `json:"version"`
		CatalogReady   bool   `json:"catalogReady"`
		CatalogVersion string `json:"catalogVersion"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &health); err != nil {
		t.Fatal(err)
	}
	if response.Code != http.StatusOK || health.Version != applicationVersion || !health.CatalogReady || health.CatalogVersion != catalog.Version {
		t.Fatalf("unexpected health response: %d %s", response.Code, response.Body)
	}
}

func TestCategoryForPath(t *testing.T) {
	tests := map[string]string{
		"book.pdf":                "Uncategorized",
		"fiction/book.pdf":        "fiction",
		"fiction/nested/book.pdf": "nested",
	}
	for name, expected := range tests {
		if got := categoryForPath(name); got != expected {
			t.Errorf("categoryForPath(%q) = %q, want %q", name, got, expected)
		}
	}
}

func TestScanPreservesIdentity(t *testing.T) {
	s := testLibrary(t)
	put(t, s.root, "book.pdf", "%PDF-1.7 example")
	initial := scanTestLibrary(t, s, index{})
	file := filepath.Join(t.TempDir(), "catalog.json")
	if err := saveIndex(file, initial); err != nil {
		t.Fatal(err)
	}
	saved, err := loadIndex(file)
	if err != nil || saved.Books[0].ID != initial.Books[0].ID {
		t.Fatalf("could not restore persisted ID: %v", err)
	}
	if err := os.Rename(filepath.Join(s.root, "book.pdf"), filepath.Join(s.root, "renamed.pdf")); err != nil {
		t.Fatal(err)
	}
	moved := scanTestLibrary(t, s, saved)
	if len(moved.Books) != 1 || moved.Books[0].ID != initial.Books[0].ID || moved.Books[0].Title != "renamed" {
		t.Fatalf("unexpected move result: %+v", moved)
	}
	if err := os.Remove(filepath.Join(s.root, "renamed.pdf")); err != nil {
		t.Fatal(err)
	}
	missing := scanTestLibrary(t, s, moved)
	if len(missing.Books) != 1 || missing.Books[0].Availability != "missing" {
		t.Fatalf("expected a preserved unavailable record: %+v", missing)
	}
}

type pdfResponseRecorder struct {
	*httptest.ResponseRecorder
	deadline time.Time
	writeErr error
}

func (w *pdfResponseRecorder) SetWriteDeadline(deadline time.Time) error {
	w.deadline = deadline
	return nil
}

func (w *pdfResponseRecorder) Write(data []byte) (int, error) {
	if w.writeErr != nil {
		return 0, w.writeErr
	}
	return w.ResponseRecorder.Write(data)
}

func TestPDFWriteFailureReleasesReaderSlot(t *testing.T) {
	s := testLibrary(t)
	s.reads = make(chan struct{}, 1)
	put(t, s.root, "book.pdf", "%PDF-1.7 sample content")
	catalog := scanTestLibrary(t, s, index{})
	handler := s.routes("")
	target := catalog.Books[0].ReadURL

	for _, writeErr := range []error{os.ErrDeadlineExceeded, io.ErrClosedPipe} {
		started := time.Now()
		failed := &pdfResponseRecorder{ResponseRecorder: httptest.NewRecorder(), writeErr: writeErr}
		handler.ServeHTTP(failed, httptest.NewRequest(http.MethodGet, target, nil))
		if failed.deadline.Before(started.Add(pdfWriteTimeout)) ||
			failed.deadline.After(time.Now().Add(pdfWriteTimeout)) || failed.Code != http.StatusOK || len(s.reads) != 0 {
			t.Fatalf("write error %v: deadline %v, status %d, occupied slots %d", writeErr, failed.deadline, failed.Code, len(s.reads))
		}
		success := &pdfResponseRecorder{ResponseRecorder: httptest.NewRecorder()}
		handler.ServeHTTP(success, httptest.NewRequest(http.MethodHead, target, nil))
		if success.Code != http.StatusOK || success.Body.Len() != 0 || success.Header().Get("Content-Length") != "23" {
			t.Fatalf("unexpected HEAD response: %d %v %s", success.Code, success.Header(), success.Body)
		}
	}
}

func TestRangeAndUnavailableDisk(t *testing.T) {
	s := testLibrary(t)
	put(t, s.root, "book.pdf", "%PDF-1.7 sample content")
	current := scanTestLibrary(t, s, index{})
	target := current.Books[0].ReadURL
	handler := s.routes("app://obsidian.md")
	request := httptest.NewRequest(http.MethodGet, target, nil)
	request.Header.Set("Range", "bytes=0-7")
	request.Header.Set("Origin", "app://obsidian.md")
	result := &pdfResponseRecorder{ResponseRecorder: httptest.NewRecorder()}
	handler.ServeHTTP(result, request)
	if result.Code != 206 || result.Body.String() != "%PDF-1.7" ||
		result.Header().Get("Content-Range") != "bytes 0-7/23" ||
		result.Header().Get("ETag") != current.Books[0].ETag ||
		result.Header().Get("Access-Control-Allow-Origin") != "app://obsidian.md" {
		t.Fatalf("unexpected range: %d %v %s", result.Code, result.Header(), result.Body)
	}
	if err := os.Remove(filepath.Join(s.root, s.marker)); err != nil {
		t.Fatal(err)
	}
	result = &pdfResponseRecorder{ResponseRecorder: httptest.NewRecorder()}
	handler.ServeHTTP(result, request)
	if result.Code != 503 || s.catalog.Load().Version != current.Version {
		t.Fatalf("missing disk should preserve catalog and prevent reads: %d", result.Code)
	}
}

func TestCursorInvalidatedAndPathsPrivate(t *testing.T) {
	s := testLibrary(t)
	for i := range 101 {
		put(t, s.root, fmt.Sprintf("%03d.pdf", i), fmt.Sprintf("%%PDF-1.7 %d", i))
	}
	first := scanTestLibrary(t, s, index{})
	handler := s.routes("")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest("GET", "/api/v1/books", nil))
	if response.Code != 200 || !strings.Contains(response.Body.String(), first.Version+":100") ||
		strings.Contains(response.Body.String(), `"path":`) {
		t.Fatalf("unexpected catalog response: %d", response.Code)
	}
	put(t, s.root, "new.pdf", "%PDF-1.7 new")
	scanTestLibrary(t, s, first)
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest("GET", "/api/v1/books?cursor="+first.Version+":100", nil))
	if response.Code != 409 {
		t.Fatalf("expected stale cursor conflict, got %d", response.Code)
	}
}

func TestRootRejectsOutsideSymlink(t *testing.T) {
	s := testLibrary(t)
	outside := t.TempDir()
	put(t, outside, "book.pdf", "%PDF-1.7 outside")
	if err := os.Symlink(outside, filepath.Join(s.root, "linked")); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	root, err := s.openRoot()
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	file, err := root.Open("linked/book.pdf")
	if err == nil {
		file.Close()
		t.Fatal("root allowed access outside the library")
	}
	if next := scanTestLibrary(t, s, index{}); len(next.Books) != 0 {
		t.Fatal("scan indexed a file outside the library")
	}
}

func TestRootRejectsPathsOutsideLibrary(t *testing.T) {
	s := testLibrary(t)
	root, err := s.openRoot()
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	for _, name := range []string{"../", filepath.Dir(s.root)} {
		file, err := root.Open(name)
		if err == nil {
			file.Close()
			t.Fatalf("root accepted an out-of-library path: %s", name)
		}
	}
}

func TestInvalidPDFReturnsUnsupportedMediaType(t *testing.T) {
	s := testLibrary(t)
	put(t, s.root, "broken.pdf", "not a PDF")
	current := scanTestLibrary(t, s, index{})
	response := &pdfResponseRecorder{ResponseRecorder: httptest.NewRecorder()}
	s.routes("").ServeHTTP(response, httptest.NewRequest("HEAD", current.Books[0].ReadURL, nil))
	if response.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("expected invalid PDF to be rejected, got %d", response.Code)
	}
}
