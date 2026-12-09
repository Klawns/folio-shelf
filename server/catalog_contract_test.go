package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

const (
	contractPageCount        = 2
	contractFixtureBookCount = 101
	contractFirstPageSize    = 100
)

type catalogContract struct {
	Health        map[string]any `json:"health"`
	PendingHealth map[string]any `json:"pendingHealth"`
	Pages         []struct {
		Version    string `json:"version"`
		NextCursor string `json:"nextCursor"`
		Books      []book `json:"books"`
	} `json:"pages"`
	StaleCursorStatus     int `json:"staleCursorStatus"`
	PartialResponseStatus int `json:"partialResponseStatus"`
}

func loadCatalogContract(t *testing.T) catalogContract {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("..", "contracts", "catalog-contract.json"))
	if err != nil {
		t.Fatal(err)
	}
	var contract catalogContract
	if err := json.Unmarshal(data, &contract); err != nil {
		t.Fatal(err)
	}
	return contract
}

func TestCatalogContractFixtureMatchesServerPagination(t *testing.T) {
	contract := loadCatalogContract(t)
	if len(contract.Pages) != contractPageCount || contract.StaleCursorStatus != http.StatusConflict || contract.PartialResponseStatus != http.StatusServiceUnavailable {
		t.Fatalf("fixture does not describe the expected pagination contract: %+v", contract)
	}

	s := testLibrary(t)
	first := contract.Pages[0].Books[0]
	second := contract.Pages[1].Books[0]
	books := make([]record, 0, contractFixtureBookCount)
	for i := range contractFixtureBookCount {
		entry := first
		if i == 100 {
			entry = second
		}
		entry.ID = fmt.Sprintf("%08d-1111-4111-8111-111111111111", i)
		books = append(books, record{book: entry})
	}
	s.catalog.Store(&index{Schema: 1, Version: contract.Pages[0].Version, Books: books})

	response := httptest.NewRecorder()
	s.routes("").ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/v1/books", nil))
	var page struct {
		Version    string `json:"version"`
		NextCursor string `json:"nextCursor"`
		Books      []book `json:"books"`
	}
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &page) != nil ||
		page.Version != contract.Pages[0].Version || page.NextCursor == "" || len(page.Books) != contractFirstPageSize {
		t.Fatalf("server response diverged from shared contract: %d %s", response.Code, response.Body)
	}

	stale := httptest.NewRecorder()
	s.routes("").ServeHTTP(stale, httptest.NewRequest(http.MethodGet, "/api/v1/books?cursor=old:0", nil))
	if stale.Code != contract.StaleCursorStatus {
		t.Fatalf("expected stale cursor status %d, got %d", contract.StaleCursorStatus, stale.Code)
	}
}
