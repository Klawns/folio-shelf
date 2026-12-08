# Remote catalog latency

The server publishes the disk index before processing PDF metadata and covers. Its default scan period is 15 minutes. A remote library that remains open polls every 60 seconds. **Refresh** requests the published catalog immediately. Copying a PDF just after a scan can therefore add nearly 16 minutes of scheduling delay, plus the time spent scanning, persisting and downloading. If enrichment outlasts a server tick, the serial loop can also delay the next scan.

## Repeat the isolated baseline

On Linux, from the repository root:

```sh
cd server
FOLIO_SYNC_BASELINE=1 go test -run '^TestCatalogSyncBaseline$' -count=3 -v
cd ../plugin
npm test -- src/main.test.ts
```

The server test generates independent 16 KiB PDF fixtures, uses a temporary index and serves the real catalog handlers over loopback. A stub replaces `pdfinfo` with a fixed 30 ms delay for each of 16 pending items. The accelerated server tick is 20 ms. The test adds a PDF during enrichment, checks a cursor from the previous version after enrichment, and downloads the next complete catalog. Cold and cached scans bound the cost of walking and hashing together. The test does not time a separate hashing pass. The plugin tests simulate publication on an open library, verify the configured 60-second polling boundary and verify that two cursor conflicts preserve the previous complete snapshot.

### Reference results

Three runs on Linux amd64 under WSL using a temporary volume and the Go 1.25 toolchain. The HTTP times include JSON parsing in the diagnostic client, with no remote network or Obsidian rendering.

| Phase | 121 PDFs | 1,201 PDFs |
| --- | ---: | ---: |
| Cold scan with hashing | 8?12 ms | 84?88 ms |
| Cached scan | 0.6?1 ms | 7?8 ms |
| Initial index save | 193?295 ms | 147?161 ms |
| Serial enrichment of 16 PDFs | 763?795 ms | 786?831 ms |
| Arrival to accelerated tick | 17?19 ms | 17?18 ms |
| Tick to next scan opportunity | 743?775 ms | 766?811 ms |
| Scan with one new PDF and stale-cursor check | 1?2 ms | 9?12 ms |
| Next index save and publication | 103?126 ms | 150?171 ms |
| Arrival to publication | 888?900 ms | 965?989 ms |
| Complete catalog download after restarting | 1?3 ms, 2 pages | 14?15 ms, 13 pages |

Each forced version change returned one HTTP 409 and the restarted download was complete. This setup deliberately crosses a version boundary. It does not estimate the natural rate of 409s or the cost of Poppler or covers in a deployed library.

## Measure on representative storage

1. Use two disposable libraries, one small and one representative of the actual disk, network and PDF sizes. Run the server and an Obsidian test vault against those libraries.
2. Timestamp the end of each file copy. Poll `/health` to detect version changes and use the paginated catalog to confirm the first version that includes the new book. Record that timestamp separately from the next successful refresh in the open library. Repeat with covers enabled and disabled, and start some additions while metadata is still being processed.
3. For each run, record scan interval, time to publication, time to visible entry, page count, 409s, retries and outcomes. Test an inaccessible disk and a failed second page against an already populated test vault. Keep timings from successful refreshes distinct from failures that preserve the previous catalog.

## Target and first adjustment to evaluate

For a continuously open remote library, target a 95th-percentile arrival-to-visible time of **125 seconds** on representative storage with `LIBRARY_SCAN_INTERVAL=1m`. One minute each for the scan and polling windows leaves five seconds for scan, persistence and download when enrichment does not overrun the tick. The baseline identifies the configured scan cadence as the first lever. Compare the one-minute configuration with the 15-minute default before changing deployment settings, and check the extra disk work per hour. If enrichment regularly overruns the shorter interval, measure real Poppler work before changing the scheduling model. Track recurring cursor invalidations with [the pagination contract work](https://github.com/Klawns/folio-shelf/issues/30).
