package main

import (
	"testing"
	"time"
)

const (
	firstBookID  = "book-one"
	secondBookID = "book-two"
	firstHash    = "hash-one"
	secondHash   = "hash-two"
)

func observedPDF(path, hash string) pdfObservation {
	return pdfObservation{
		Path:     path,
		Hash:     hash,
		Size:     int64(len(hash)),
		Modified: time.Unix(0, 0).UTC(),
	}
}

func previousRecord(id, path, hash string) record {
	return record{
		book: book{ID: id, Size: int64(len(hash)), Modified: time.Unix(0, 0).UTC()},
		Path: path,
		Hash: hash,
	}
}

func TestReconcileCatalogPreservesIdentityAcrossUniqueRename(t *testing.T) {
	previous := index{Version: "old-version", Books: []record{previousRecord(firstBookID, "old.pdf", firstHash)}}
	next := reconcileCatalog([]pdfObservation{observedPDF("renamed.pdf", firstHash)}, previous, testOrigin)

	if len(next.Books) != 1 || next.Books[0].ID != firstBookID || next.Books[0].Availability != availableStatus {
		t.Fatalf("unique rename did not preserve identity: %+v", next.Books)
	}
}

func TestReconcileCatalogDoesNotGuessAmbiguousIdentity(t *testing.T) {
	previous := index{Version: "old-version", Books: []record{
		previousRecord(firstBookID, "old-one.pdf", firstHash),
		previousRecord(secondBookID, "old-two.pdf", firstHash),
	}}
	next := reconcileCatalog([]pdfObservation{
		observedPDF("new-one.pdf", firstHash),
		observedPDF("new-two.pdf", firstHash),
	}, previous, testOrigin)

	available := make([]record, 0, len(next.Books))
	for _, entry := range next.Books {
		if entry.Availability == availableStatus {
			available = append(available, entry)
		}
	}
	if len(available) != 2 || available[0].ID == firstBookID || available[0].ID == secondBookID || available[1].ID == firstBookID || available[1].ID == secondBookID {
		t.Fatalf("ambiguous observations were assigned old identities: %+v", available)
	}
}

func TestReconcileCatalogInvalidatesMetadataWhenContentChanges(t *testing.T) {
	old := previousRecord(firstBookID, "book.pdf", firstHash)
	old.MetadataScanned = true
	old.Author = "Stored author"
	previous := index{Version: "old-version", Books: []record{old}}
	next := reconcileCatalog([]pdfObservation{observedPDF("book.pdf", secondHash)}, previous, testOrigin)

	entry := next.Books[0]
	if entry.ID != firstBookID || entry.MetadataScanned || entry.Author != "" {
		t.Fatalf("changed content did not invalidate metadata: %+v", entry)
	}
}

func TestReconcileCatalogRetainsMissingAndRestoresAvailability(t *testing.T) {
	previous := index{Version: "old-version", Books: []record{previousRecord(firstBookID, "book.pdf", firstHash)}}

	missing := reconcileCatalog(nil, previous, testOrigin)
	if len(missing.Books) != 1 || missing.Books[0].Availability != missingStatus {
		t.Fatalf("missing record was not retained: %+v", missing.Books)
	}

	restored := reconcileCatalog([]pdfObservation{observedPDF("book.pdf", firstHash)}, missing, testOrigin)
	if len(restored.Books) != 1 || restored.Books[0].ID != firstBookID || restored.Books[0].Availability != availableStatus {
		t.Fatalf("missing record did not restore: %+v", restored.Books)
	}
}

func TestMissingBookRetentionPausesDuringUnavailableScans(t *testing.T) {
	started := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	old := previousRecord(firstBookID, "book.pdf", firstHash)
	old.Availability = availableStatus
	previous := index{Version: "before", Books: []record{old}}
	missing := reconcileCatalogAfterScan(nil, previous, testOrigin, started, 0)
	if len(missing.Books) != 1 || missing.Books[0].MissingSince == nil || !missing.Books[0].MissingSince.Equal(started) {
		t.Fatalf("missing record should start its recovery window on the first successful scan: %+v", missing.Books)
	}
	unchanged := reconcileCatalogAfterScan(nil, missing, testOrigin, started.Add(time.Minute), 0)
	if unchanged.Version != missing.Version {
		t.Fatal("successful scans should not churn the catalog version during normal retention")
	}

	resume := started.Add(10 * 24 * time.Hour)
	paused := reconcileCatalogAfterScan(nil, missing, testOrigin, resume, 10*24*time.Hour)
	if len(paused.Books) != 1 || paused.Books[0].MissingSince == nil || !paused.Books[0].MissingSince.Equal(resume) {
		t.Fatalf("unavailable time must not consume the recovery window: %+v", paused.Books)
	}

	stillRecoverable := reconcileCatalogAfterScan(nil, paused, testOrigin, resume.Add(6*24*time.Hour), 0)
	if len(stillRecoverable.Books) != 1 {
		t.Fatal("record should remain recoverable before seven valid days")
	}
	expired := reconcileCatalogAfterScan(nil, stillRecoverable, testOrigin, resume.Add(7*24*time.Hour), 0)
	if len(expired.Books) != 0 {
		t.Fatalf("record should expire after seven valid days: %+v", expired.Books)
	}
}
