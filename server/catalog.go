package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

type book struct {
	ID           string     `json:"id"`
	Title        string     `json:"title"`
	Author       string     `json:"author,omitempty"`
	PageCount    int        `json:"pageCount,omitempty"`
	CoverURL     string     `json:"coverUrl,omitempty"`
	Category     string     `json:"category"`
	Format       string     `json:"format"`
	Size         int64      `json:"sizeBytes"`
	Modified     time.Time  `json:"lastModified"`
	ETag         string     `json:"etag"`
	Availability string     `json:"availability"`
	MissingSince *time.Time `json:"missingSince,omitempty"`
	ReadURL      string     `json:"readUrl"`
}

type record struct {
	book
	Path              string `json:"path"`
	Hash              string `json:"hash,omitempty"`
	MetadataScanned   bool   `json:"metadataScanned,omitempty"`
	CoverVersion      int    `json:"coverVersion,omitempty"`
	HasSidecar        bool   `json:"hasSidecar,omitempty"`
	HasGeneratedCover bool   `json:"hasGeneratedCover,omitempty"`
}

type index struct {
	Schema  int      `json:"schema"`
	Version string   `json:"version"`
	Books   []record `json:"books"`
}

type pdfObservation struct {
	Path       string
	Hash       string
	Size       int64
	Modified   time.Time
	HasSidecar bool
}

const (
	pdfExtension     = ".pdf"
	availableStatus  = "available"
	missingStatus    = "missing"
	filePathSuffix   = "/file"
	coverPathSuffix  = "/cover"
	singleMatchCount = 1
	missingRetention = 7 * 24 * time.Hour
)

func newID() string {
	b := make([]byte, 16)
	rand.Read(b)
	b[6] = b[6]&15 | 64
	b[8] = b[8]&63 | 128
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}

func loadIndex(name string) (index, error) {
	data, err := os.ReadFile(name)
	if os.IsNotExist(err) {
		return index{Schema: 1, Version: newID(), Books: []record{}}, nil
	}
	if err != nil {
		return index{}, err
	}
	var result index
	if err := json.Unmarshal(data, &result); err != nil {
		return index{}, err
	}
	if result.Schema != 1 || result.Version == "" {
		return index{}, fmt.Errorf("unsupported index")
	}
	return result, nil
}

func saveIndex(name string, next index) error {
	if err := os.MkdirAll(filepath.Dir(name), 0750); err != nil {
		return err
	}
	temp, err := os.CreateTemp(filepath.Dir(name), ".catalog-*")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	err = json.NewEncoder(temp).Encode(next)
	if err == nil {
		err = temp.Sync()
	}
	closeErr := temp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(temp.Name(), name)
}

func hashFile(root *os.Root, name string, expected fs.FileInfo) (string, error) {
	file, err := root.Open(name)
	if err != nil {
		return "", err
	}
	defer file.Close()
	before, err := file.Stat()
	if err != nil {
		return "", err
	}
	if !before.Mode().IsRegular() || !os.SameFile(before, expected) {
		return "", fmt.Errorf("file changed")
	}
	hash := sha256.New()
	if _, err := io.Copy(hash, file); err != nil {
		return "", err
	}
	after, err := file.Stat()
	if err != nil {
		return "", err
	}
	if after.Size() != expected.Size() || !after.ModTime().Equal(expected.ModTime()) {
		return "", fmt.Errorf("file changed")
	}
	return fmt.Sprintf("%x", hash.Sum(nil)), nil
}

func categoryForPath(name string) string {
	category := path.Base(path.Dir(name))
	if category == "." {
		return "Uncategorized"
	}
	return category
}

func discoverPDFs(root *os.Root, known map[string]pdfObservation) ([]pdfObservation, error) {
	observations := make([]pdfObservation, 0)
	err := fs.WalkDir(root.FS(), ".", func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() || !entry.Type().IsRegular() || !strings.EqualFold(path.Ext(name), pdfExtension) {
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		knownFile := known[name]
		hash := knownFile.Hash
		if hash == "" || knownFile.Size != info.Size() || !knownFile.Modified.Equal(info.ModTime()) {
			hash, err = hashFile(root, filepath.FromSlash(name), info)
			if err != nil {
				return err
			}
		}
		observations = append(observations, pdfObservation{
			Path: name, Hash: hash, Size: info.Size(), Modified: info.ModTime().UTC(),
			HasSidecar: existingCoverSidecar(root, name),
		})
		return nil
	})
	if err != nil {
		return nil, err
	}
	return observations, nil
}

func reconcileCatalog(observations []pdfObservation, previous index, origin string) index {
	return reconcileCatalogAfterScan(observations, previous, origin, time.Now(), 0)
}

func reconcileCatalogAfterScan(observations []pdfObservation, previous index, origin string, now time.Time, pausedFor time.Duration) index {
	byPath := make(map[string]record)
	for _, old := range previous.Books {
		byPath[old.Path] = old
	}
	found := availableRecords(observations, byPath)
	missing := missingRecords(previous, found)
	moved := matchMovedBooks(found, byPath, missing)
	next := index{Schema: 1, Version: previous.Version, Books: reconcileAvailableBooks(found, byPath, origin)}
	next.Books = append(next.Books, reconcileMissingBooks(missing, moved, origin, now, pausedFor)...)
	sort.Slice(next.Books, func(i, j int) bool { return next.Books[i].ID < next.Books[j].ID })
	if !catalogChanged(next.Books, previous.Books) {
		return previous
	}
	next.Version = newID()
	return next
}

func availableRecords(observations []pdfObservation, byPath map[string]record) map[string]record {
	found := make(map[string]record, len(observations))
	for _, observation := range observations {
		old := byPath[observation.Path]
		found[observation.Path] = record{Path: observation.Path, Hash: observation.Hash, book: book{
			ID: old.ID, Title: strings.TrimSuffix(path.Base(observation.Path), path.Ext(observation.Path)), Category: categoryForPath(observation.Path),
			Format: "pdf", Size: observation.Size, Modified: observation.Modified, ETag: fmt.Sprintf("%q", observation.Hash), Availability: availableStatus,
		}, HasSidecar: observation.HasSidecar}
	}
	return found
}

func missingRecords(previous index, found map[string]record) map[string][]record {
	missing := map[string][]record{}
	for _, old := range previous.Books {
		if _, ok := found[old.Path]; !ok {
			missing[old.Hash] = append(missing[old.Hash], old)
		}
	}
	return missing
}

func matchMovedBooks(found map[string]record, byPath map[string]record, missing map[string][]record) map[string]bool {
	newCount := map[string]int{}
	for _, current := range found {
		if current.ID == "" {
			newCount[current.Hash]++
		}
	}
	moved := map[string]bool{}
	for name, current := range found {
		if current.ID != "" {
			continue
		}
		matches := missing[current.Hash]
		if len(matches) == singleMatchCount && newCount[current.Hash] == singleMatchCount {
			current.ID = matches[0].ID
			byPath[name] = matches[0]
			moved[current.ID] = true
		} else {
			current.ID = newID()
		}
		found[name] = current
	}
	return moved
}

func reconcileAvailableBooks(found map[string]record, byPath map[string]record, origin string) []record {
	books := make([]record, 0, len(found))
	for _, current := range found {
		old := byPath[current.Path]
		current.ReadURL = origin + "/api/v1/books/" + current.ID + filePathSuffix
		preserveBookMetadata(&current, old)
		if current.HasSidecar || current.HasGeneratedCover {
			current.CoverURL = strings.TrimSuffix(current.ReadURL, filePathSuffix) + coverPathSuffix
		}
		books = append(books, current)
	}
	return books
}

func preserveBookMetadata(current *record, old record) {
	if old.Hash != current.Hash || !old.MetadataScanned {
		return
	}
	current.MetadataScanned, current.CoverVersion = true, old.CoverVersion
	if old.Title != strings.TrimSuffix(path.Base(old.Path), path.Ext(old.Path)) {
		current.Title = old.Title
	}
	current.Author, current.PageCount = old.Author, old.PageCount
	current.HasGeneratedCover = old.HasGeneratedCover || (old.CoverURL != "" && !old.HasSidecar)
	if current.CoverVersion == coverVersion && !current.HasGeneratedCover && !current.HasSidecar {
		current.MetadataScanned, current.CoverVersion = false, 0
	}
}

func reconcileMissingBooks(groups map[string][]record, moved map[string]bool, origin string, now time.Time, pausedFor time.Duration) []record {
	books := make([]record, 0)
	for _, group := range groups {
		for _, old := range group {
			if moved[old.ID] {
				continue
			}
			wasMissing := old.Availability == missingStatus
			old.Category, old.Availability = categoryForPath(old.Path), missingStatus
			if wasMissing && old.MissingSince != nil {
				if pausedFor > 0 {
					shifted := old.MissingSince.Add(pausedFor)
					old.MissingSince = &shifted
				}
				if now.Sub(*old.MissingSince) >= missingRetention {
					continue
				}
			} else {
				started := now
				old.MissingSince = &started
			}
			old.ReadURL = origin + "/api/v1/books/" + old.ID + filePathSuffix
			if old.CoverURL != "" {
				old.CoverURL = strings.TrimSuffix(old.ReadURL, filePathSuffix) + coverPathSuffix
			}
			books = append(books, old)
		}
	}
	return books
}

func catalogChanged(next, previous []record) bool {
	if len(next) != len(previous) {
		return true
	}
	for i := range next {
		if next[i] != previous[i] {
			return true
		}
	}
	return false
}

func scan(root *os.Root, previous index, origin string) (index, error) {
	return scanAfter(root, previous, origin, time.Now(), 0)
}

func scanAfter(root *os.Root, previous index, origin string, now time.Time, pausedFor time.Duration) (index, error) {
	known := make(map[string]pdfObservation, len(previous.Books))
	for _, old := range previous.Books {
		known[old.Path] = pdfObservation{Path: old.Path, Hash: old.Hash, Size: old.Size, Modified: old.Modified}
	}
	observations, err := discoverPDFs(root, known)
	if err != nil {
		return previous, err
	}
	return reconcileCatalogAfterScan(observations, previous, origin, now, pausedFor), nil
}

