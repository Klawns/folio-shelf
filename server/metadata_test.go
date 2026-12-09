package main

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestPDFMetadata(t *testing.T) {
	entry := record{book: book{Title: "filename"}}
	applyPDFInfo(&entry, []byte("Title:   Aprendendo Go\nAuthor:  Ana Silva\nPages:   137\n"))
	if entry.Title != "Aprendendo Go" || entry.Author != "Ana Silva" || entry.PageCount != 137 {
		t.Fatalf("metadata not extracted: %+v", entry)
	}
}

func TestPDFMetadataSurvivesRescan(t *testing.T) {
	s := testLibrary(t)
	put(t, s.root, "example.pdf", "%PDF-1.7 example")
	first := scanTestLibrary(t, s, index{})
	entry := &first.Books[0]
	entry.MetadataScanned = true
	entry.Title = "Original title"
	entry.Author = "Author"
	entry.PageCount = 23
	next := scanTestLibrary(t, s, first)
	if next.Version != first.Version || next.Books[0] != *entry {
		t.Fatalf("rescan replaced stored metadata: %+v", next)
	}
	put(t, s.root, "example.pdf", "%PDF-1.7 different content")
	next = scanTestLibrary(t, s, next)
	if next.Books[0].ID != entry.ID || next.Books[0].MetadataScanned || next.Books[0].Author != "" {
		t.Fatalf("changed PDF did not invalidate metadata: %+v", next)
	}
}

func TestPDFEnrichmentRetriesIndependentFailures(t *testing.T) {
	s := testLibrary(t)
	s.covers = t.TempDir()
	put(t, s.root, "example.pdf", "%PDF-1.7 example")
	initial := scanTestLibrary(t, s, index{})
	indexPath := filepath.Join(t.TempDir(), "catalog.json")
	root, err := s.openRoot()
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	original := runPDFTool
	defer func() { runPDFTool = original }()
	runPDFTool = func(_ *os.File, _ string, _ int, _ ...string) ([]byte, error) {
		return nil, errors.New("temporary extractor failure")
	}
	if got := s.enrich(initial, indexPath, "pdfinfo", "pdftoppm"); got.Books[0].MetadataScanned || got.Books[0].CoverVersion != 0 {
		t.Fatalf("failed enrichment was marked complete: %+v", got.Books[0])
	}
	runPDFTool = func(_ *os.File, _ string, _ int, args ...string) ([]byte, error) {
		if len(args) > 0 && args[0] == "-enc" {
			return []byte("Title: Recovered\nPages: 12\n"), nil
		}
		return []byte{0xff, 0xd8, 0x00, 0xff, 0xd9}, nil
	}
	got := s.enrich(initial, indexPath, "pdfinfo", "pdftoppm")
	entry := got.Books[0]
	if !entry.MetadataScanned || entry.CoverVersion != coverVersion || !entry.HasGeneratedCover || entry.Title != "Recovered" {
		t.Fatalf("successful retry was not persisted in memory: %+v", entry)
	}
}

func TestScanReopensLegacyEnrichmentMarkers(t *testing.T) {
	s := testLibrary(t)
	put(t, s.root, "example.pdf", "%PDF-1.7 example")
	first := scanTestLibrary(t, s, index{})
	first.Books[0].MetadataScanned = true
	first.Books[0].CoverVersion = coverVersion
	first.Books[0].HasGeneratedCover = false
	first.Books[0].CoverURL = ""
	next := scanTestLibrary(t, s, first)
	if next.Books[0].MetadataScanned || next.Books[0].CoverVersion != 0 {
		t.Fatalf("legacy failed markers were not reopened: %+v", next.Books[0])
	}
}
