# Sprint 3 design

## Workbench

Keep the existing editor, project picker, runtime manager, and farm services. Use a compact session-and-target header and a separate results view. Structured readiness explains what the user can do next. Use Segoe UI Variable and Cascadia Mono with neutral surfaces and one primary action per screen.

## Execution

Web, Android, and k6 require verified executors. API functional runs use the existing request and assertion engine. Native device work stays behind existing Rust discovery, leases, and process supervision. The run and evidence views distinguish failure, cancellation, and a preflight that prevented execution.

## MCP

The stdio entrypoint uses a bounded, explicitly enabled local connection to the running workbench. The workspace chooses which persisted session a client may access. Shared services validate, generate, and execute. Session configuration and runtime gates constrain the permitted target. A disconnected client, unsupported operation, or missing runtime yields a truthful failure. Keep MCP development tooling outside the app dependency tree.

## Release

Verify host build separately from runtime-pack readiness. Build a versioned preview from an identified source revision and check every staged file against the manifest after fresh extraction. Keep historical published links and record candidate provenance, unsigned status, and device or pack blockers.
