package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

// Opt-in diagnostic. The fixture is temporary and the Linux pdfinfo stub has a controlled delay.
func TestCatalogSyncBaseline(t *testing.T) {
	if os.Getenv("FOLIO_SYNC_BASELINE") != "1" || runtime.GOOS != "linux" {
		t.Skip("run on Linux with FOLIO_SYNC_BASELINE=1")
	}
	work := t.TempDir()
	started := filepath.Join(work, "extracting")
	t.Setenv("FOLIO_BASELINE_STARTED", started)
	tool := filepath.Join(work, "pdfinfo")
	if err := os.WriteFile(tool, []byte("#!/bin/sh\n: > \"$FOLIO_BASELINE_STARTED\"\nsleep 0.03\nprintf 'Pages: 1\\n'\n"), 0700); err != nil {
		t.Fatal(err)
	}
	for _, count := range []int{121, 1201} {
		t.Run(fmt.Sprintf("%d", count), func(t *testing.T) {
			if err := os.Remove(started); err != nil && !os.IsNotExist(err) {
				t.Fatal(err)
			}
			s := testLibrary(t)
			payload := strings.Repeat("x", 16<<10)
			for i := range count {
				put(t, s.root, fmt.Sprintf("%04d.pdf", i), fmt.Sprintf("%%PDF-1.7 %04d\n", i)+payload)
			}
			root, err := s.openRoot()
			if err != nil {
				t.Fatal(err)
			}
			defer root.Close()
			coldStart := time.Now()
			initial, err := scan(root, index{}, testOrigin)
			if err != nil {
				t.Fatal(err)
			}
			cold := time.Since(coldStart)
			// Limit controlled metadata work to 16 PDFs in both fixtures.
			for i := 16; i < len(initial.Books); i++ {
				initial.Books[i].MetadataScanned = true
			}
			warmStart := time.Now()
			initial, err = scan(root, initial, testOrigin)
			if err != nil {
				t.Fatal(err)
			}
			warm := time.Since(warmStart)
			indexPath := filepath.Join(t.TempDir(), "catalog.json")
			persistStart := time.Now()
			if err := saveIndex(indexPath, initial); err != nil {
				t.Fatal(err)
			}
			persist := time.Since(persistStart)
			s.catalog.Store(&initial)
			s.ready.Store(true)
			server := httptest.NewServer(s.routes(""))
			defer server.Close()
			client := server.Client()

			_, first := baselinePage(t, client, server.URL, "")
			// Short tick for the controlled overrun. Production cadence is configured separately.
			tick := time.NewTicker(20 * time.Millisecond)
			defer tick.Stop()
			enrichStart := time.Now()
			done := make(chan index, 1)
			go func() { done <- s.enrich(initial, indexPath, tool, "") }()
			for deadline := time.Now().Add(time.Second); ; {
				if _, err := os.Stat(started); err == nil {
					break
				}
				if time.Now().After(deadline) {
					t.Fatal("metadata worker did not start")
				}
				time.Sleep(time.Millisecond)
			}
			put(t, s.root, "arrival.pdf", "%PDF-1.7 arrived during metadata")
			arrived := time.Now()
			enriched := <-done
			enrichDuration := time.Since(enrichStart)
			due := <-tick.C
			nextScan := time.Now()
			if len(enriched.Books) != count || enriched.Version == initial.Version || first.NextCursor == "" {
				t.Fatal("expected changed metadata and a cursor for the previous version")
			}
			status, _ := baselinePage(t, client, server.URL, first.NextCursor)
			if status != http.StatusConflict {
				t.Fatalf("stale cursor returned %d", status)
			}
			next, err := scan(root, enriched, testOrigin)
			if err != nil || len(next.Books) != count+1 {
				t.Fatalf("next scan did not find arrival: %v", err)
			}
			scanDuration := time.Since(nextScan)
			if err := saveIndex(indexPath, next); err != nil {
				t.Fatal(err)
			}
			s.catalog.Store(&next)
			published := time.Now()
			downloadStart := time.Now()
			pages, received := 0, 0
			for cursor := ""; ; {
				status, page := baselinePage(t, client, server.URL, cursor)
				if status != http.StatusOK || page.Version != next.Version {
					t.Fatalf("unexpected page: status=%d version=%q", status, page.Version)
				}
				pages++
				received += len(page.Books)
				cursor = page.NextCursor
				if cursor == "" {
					break
				}
			}
			if received != len(next.Books) {
				t.Fatalf("received %d of %d records", received, len(next.Books))
			}
			t.Logf("cold_scan=%v warm_scan=%v initial_save=%v enrichment=%v arrival_to_tick=%v tick_overrun=%v next_scan=%v next_save_publish=%v arrival_to_publish=%v pages=%d download=%v conflicts=1 restarts=1",
				cold, warm, persist, enrichDuration, due.Sub(arrived), nextScan.Sub(due), scanDuration,
				published.Sub(nextScan)-scanDuration, published.Sub(arrived), pages, time.Since(downloadStart))
		})
	}
}

type catalogBaselinePage struct {
	Version    string `json:"version"`
	NextCursor string `json:"nextCursor"`
	Books      []book `json:"books"`
}

func baselinePage(t *testing.T, client *http.Client, origin, cursor string) (int, catalogBaselinePage) {
	t.Helper()
	res, err := client.Get(origin + "/api/v1/books?cursor=" + url.QueryEscape(cursor))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var result catalogBaselinePage
	if res.StatusCode == http.StatusOK {
		if err := json.NewDecoder(res.Body).Decode(&result); err != nil {
			t.Fatal(err)
		}
	}
	return res.StatusCode, result
}
