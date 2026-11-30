# R03 Runtime Manager

Changed `backend/src/{lib,persistence,preflight,runtime}.rs` and `frontend/src/services/desktopBridge.ts`. Host readiness now remains independent of individual capability prerequisites. Native preflight and execution resolve the configured runtime root against the bundled catalog. Archive import checks the file and canonical destination before writing, and preserves existing records with the same pack ID.

Status **BLOCKED** for production runtime readiness. The component verifier passed five cases. The catalog contains 24 NeedsReview entries and zero downloadable entries. The workspace has zero verified packs. Local imports remain NeedsReview until authoritative metadata and health evidence are available.

The extracted app scanned its bundled catalog and selected a disposable local root. Through real Rust IPC, a ZIP with a mismatched payload digest was rejected before copying. A matching test archive staged successfully as NeedsReview and exposed zero verified installs. [Native import evidence](tests/native-import.json) · [Browser runtime view](../02_UI_UX/after/runtime-desktop.png)
