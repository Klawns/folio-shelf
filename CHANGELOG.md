# Folio Shelf changelog

## 0.2.45

- Ship a server release archive with Docker Compose, a guided installer, and a pinned multi-platform image.
- Wait for a ready catalog during server updates and restore the previous image when the replacement fails.
- Document and test local reading, progress, and study notes without a server.
- Scan Git history for credentials in CI.

## 0.2.35

### Library storage

- Use **Use existing library** to open a Folio Shelf library that has already synced to another device.
- When both folders contain library data, the confirmation shows both paths and preserves the files in each folder.

## 0.2.34

### Book records

- New book records show their purpose in Obsidian's inline title, for example **Book record - Designing Data-Intensive Applications**. Existing records keep their filenames.

## 0.2.33

### Study notes

- The confirmation button now shows progress while Folio Shelf creates and opens a study note. On desktop, the indicator stays visible while Folio Shelf also tries to open the book PDF.
- If creating a note fails, you can retry without retyping its filename.
- The book menu now uses **Open book record** for the book's reference note.
