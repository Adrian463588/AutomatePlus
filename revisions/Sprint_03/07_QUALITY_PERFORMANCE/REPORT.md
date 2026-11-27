# R07 Quality and performance

Ponytail review removed duplicate preset runners, synthetic metrics, default targets, and duplicate execution UI. The agent path reuses the versioned native command boundary, standard-library networking, saved session repository, generator, and API/farm services. No new application dependency.

Baseline/candidate renderer builds measured the main JS bundle at 486.55/467.24 kB and the MCP chunk at 41.04/8.93 kB before gzip. Chrome DevTools MCP recorded an observed lab LCP of 1,026 ms and CLS of 0 on the bundled browser renderer. The trace had eight local requests and zero console errors. [Trace report](tests/chrome-performance.json) · [Console and network](tests/devtools.json)

Independent review found and prompted fixes for saved session revisions, cancellation during farm startup or API credential resolution, pack overwrite protection, capability scope, literal credential exports, and artifact parity. The 128 MiB streaming hash check passed with a 32 MiB Node heap. Final regression results follow the latest evidence files.

Final checks passed 220 TypeScript tests across 31 files, 34 Rust tests, and 198 Playwright MCP checks. Lint, formatting, typecheck, Clippy with warnings denied, sidecar, memory-bound, authenticity, docs, native check and native build passed. Runtime-catalog, offline-install, native preflight and legacy bootstrap checks returned exit 2 for missing prerequisites. [Recorded gate exits](tests/gates.json)

Three alternating baseline and candidate pairs used the same Windows workstation and WebView2. Fresh-profile timing measures launch through first usable control. Warm-profile timing reopens the same profile. Aggregate process working set includes shared pages.

| Native sample | v1.7.1 median / worst | v1.8.0 median / worst |
|---|---:|---:|
| Fresh-profile startup | 2,492 / 2,621 ms | 2,317 / 2,722 ms |
| Warm-profile startup | 2,490 / 2,563 ms | 2,657 / 2,892 ms |
| Idle working set | 382 / 384 MiB | 381 / 383 MiB |
| Runtime-view working set | 406 / 407 MiB | 406 / 409 MiB |
| Switch to Runtime Manager | 79 / 80 ms | 73 / 84 ms |

Warm startup measured 167 ms slower at the median, and 329 ms slower at the worst sample. The three pairs establish the observation. Cause and regression acceptance remain open. [Raw benchmark and method](tests/native-performance.json)
