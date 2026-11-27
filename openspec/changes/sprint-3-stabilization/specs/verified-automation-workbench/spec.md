## ADDED Requirements

### Requirement: Workspace continuity

The workbench SHALL preserve locally created projects and sessions and make the active session, target, generation, run status, and evidence accessible.

#### Scenario: Reopen a session

- **WHEN** a user selects an existing project and session
- **THEN** the workbench displays its persisted platform, target, and actions

### Requirement: Verified execution outcomes

Automation SHALL report success only for actions executed by an available runner and assertions evaluated against the target. Unavailable prerequisites SHALL produce a recoverable Blocked state.

#### Scenario: Required runtime is missing

- **WHEN** a user or MCP client invokes a run without a verified executor
- **THEN** the result states why execution is blocked and provides no fabricated measurements or artifacts

### Requirement: Scoped MCP access

The desktop and stdio tools SHALL share automation services and SHALL validate scope, limits, and allowed operations before execution.

#### Scenario: Client requests a different session

- **WHEN** an initialized client requests a session outside the enabled scope
- **THEN** the call fails without running any automation

### Requirement: Portable preview provenance

The candidate SHALL identify its source, list packaged files and prerequisites, and provide SHA-256 checksums. Acceptance SHALL record observed package and runtime checks.

#### Scenario: Fresh extraction

- **WHEN** the verified candidate is extracted to a fresh Windows folder
- **THEN** the launcher opens the native host with WebView2 and runtime readiness reflects the installed verified packs
