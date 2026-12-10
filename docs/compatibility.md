# Compatibility

The [plugin manifest](../manifest.json) declares Obsidian **1.13.0** as the minimum version. Settings use Obsidian's declarative settings API, introduced in Obsidian 1.13.0.

| Mode | Desktop | Mobile |
| --- | --- | --- |
| **Local folder** | Local and shared folders | Disabled with a **Desktop only** label |
| **Remote server** | Private HTTPS | Private HTTPS |

PDF++ with external PDFs enabled is required to open books. Fast Note Sync is optional and syncs vault files. It does not provide access to the original PDFs.

The server's ARMv7 Docker build and basic HTTPS and byte-range requests from a Windows client were validated on a Raspberry Pi. Those checks covered the server and HTTP client. End-to-end testing of Obsidian's mobile viewer, cross-device links, and sync remains pending. See the [validation record](VALIDACAO.md) for the original test results and device test procedures.

## Settings and sync

Local folder selection and the device identifier stay on each device. The server address remains in Obsidian plugin data. The remote catalog, progress, preferences per book and study notes remain in the vault for synchronization. Local PDF references require access to the original desktop path.

## Test coverage

| Platform or target | Automated CI | Simulated bundle | Obsidian with PDF++ |
| --- | --- | --- | --- |
| Windows runner | `Plugin tests (windows-latest)` runs `npm test` and `npm run build`; both passed on 2026-12-09 in [Actions run 48387400699](https://github.com/Klawns/folio-shelf/actions/runs/48387400699). | The suite does not simulate a Windows Obsidian runtime. | Pending |
| Linux runner (Ubuntu) | `Plugin tests (ubuntu-latest)` runs `npm test` and `npm run build`; `Server tests` runs `go test ./...`. All passed on 2026-12-09 in [Actions run 48387400699](https://github.com/Klawns/folio-shelf/actions/runs/48387400699). | The suite does not simulate a Linux Obsidian runtime. | Pending |
| macOS | No macOS runner is configured in the [CI workflow](../.github/workflows/ci.yml). | No macOS runtime simulation is recorded. | Pending |
| iOS | The iOS scenario in `npm test` runs on the Windows and Ubuntu CI runners; see [Actions run 48387400699](https://github.com/Klawns/folio-shelf/actions/runs/48387400699). | [`mobile-bundle.test.js`](../plugin/src/mobile-bundle.test.js) runs the release bundle in a Node VM with mocked Obsidian APIs and the iOS platform flag. | Pending |
| Android | The Android scenario in `npm test` runs on the Windows and Ubuntu CI runners; see [Actions run 48387400699](https://github.com/Klawns/folio-shelf/actions/runs/48387400699). | [`mobile-bundle.test.js`](../plugin/src/mobile-bundle.test.js) runs the release bundle in a Node VM with mocked Obsidian APIs and the Android platform flag. | Pending |

The validation note in [PR #87](https://github.com/Klawns/folio-shelf/pull/87) for version 0.2.41, opened and merged on 2026-12-09 as commit [`8a6a5a8`](https://github.com/Klawns/folio-shelf/commit/8a6a5a8eb3671e434331b1fdb53cf94908621918), reports `npm test` (91 tests) and `npm run build`. The PR does not give the local command's exact run time or platform; 91 is a historical release count, not a current suite-size claim. The workflow and run above identify the CI runners and their results.

### Per-issue review and test flow

Implement one issue at a time. After the Coder completes an issue, the Reviewer performs its technical review. Once approved, the Tester validates the acceptance criteria for that same issue. If either finds a problem, return it to the Coder; after correction, repeat the Reviewer approval and then the Tester validation for that issue. Advance to the next issue only after both approve the current one. The Tester is the final validation step for each issue, not a single batch after all issues have been implemented. Automated CI for this flow runs on Windows and Ubuntu as configured in the [CI workflow](../.github/workflows/ci.yml); do not add separate iOS or macOS test gates.

For each real application test, use a test vault and record the OS, Obsidian and PDF++ versions and the result.

- **Desktop offline:** install Folio Shelf and PDF++ in a fresh vault, turn on external PDF support, and disconnect the device from the network. Select a folder on the device with a multi-page test PDF and leave the server address unset. Load the catalog, open the PDF, confirm a page beyond page one, reopen the book at that page, and create a study note. Restart Obsidian while offline and verify that the same book, saved page, and study note are still available. On Windows, validate mapped drives and UNC paths separately while the share is reachable.
- **Remote:** on mobile, confirm that **Local folder** is disabled and connect over private HTTPS. On all five platforms, open and resume a remote PDF through PDF++, follow page and selection links, and verify catalog, progress and notes across devices. Record connectivity and PDF++ errors using the [validation procedure](VALIDACAO.md).

## Community directory submission

Both manifests declare `isDesktopOnly: false`. The official checklist describes conditional loading behind `Platform.isDesktopApp` for mobile-capable plugins. The submission requirements say plugins using Node.js or Electron APIs must declare `isDesktopOnly: true`. The mobile guide explains that these APIs are absent on mobile. The bundle tests verify runtime compatibility for the exercised paths. Directory acceptance of the desktop-only provider is pending confirmation from the Obsidian team. [Submission requirements](https://docs.obsidian.md/community-directory/submission-requirements-for-plugins) / [Self-critique checklist](https://docs.obsidian.md/oo/plugin) / [Mobile development](https://docs.obsidian.md/Plugins/Getting%20started/Mobile%20development)

If the directory rejects conditional Node.js use, evaluate a desktop companion based on the existing Go server. It would scan local and shared folders outside Obsidian and expose a loopback HTTPS endpoint. The same plugin could keep both source options and use `requestUrl` for each. Before adopting it, validate certificate trust and PDF++ byte ranges and links on the three desktop systems, including UNC on Windows. The companion would need to reproduce existing local IDs from the device ID and canonical file URL and preserve vault reference paths and existing links when their target URLs change. A Web file picker by itself does not establish persistent access to arbitrary paths or provide the stable URLs required by the existing PDF++ flow.

