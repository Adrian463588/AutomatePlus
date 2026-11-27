# R07 Quality and performance

Ponytail review removed duplicate preset runners, synthetic metrics, default targets, and duplicate execution UI. The agent path reuses the versioned native command boundary, standard-library networking, saved session repository, generator, and API/farm services. No new application dependency.

Baseline/final renderer build output measured the main JS bundle at 486.55/466.93 kB and the MCP chunk at 41.04/8.93 kB before gzip. These are build outputs. Startup, process memory, and interactive timings require separate measurements.

Independent review found and prompted fixes for saved session revisions, cancellation during farm startup or API credential resolution, pack overwrite protection, capability scope, literal credential exports, and artifact parity. The 128 MiB streaming hash check passed with a 32 MiB Node heap. Final regression results follow the latest evidence files.
