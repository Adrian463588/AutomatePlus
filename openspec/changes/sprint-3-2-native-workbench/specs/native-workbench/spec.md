## ADDED Requirements

### Requirement: Owned browser recording

The native host SHALL open a pack-backed browser on explicit Start. Captured actions SHALL be canonical ActionIR. Stop SHALL drain captured actions before closing the owned browser.

#### Scenario: Save a real browser interaction

- **WHEN** a user starts recording and interacts with the authorized site
- **THEN** the native connection reports ready, actions reach the timeline, and the saved session can be reopened

### Requirement: Measured execution

Native replay and load execution SHALL use their selected verified runtimes. Status, metrics and artifacts SHALL derive from observed execution. Unsupported runtimes SHALL report Blocked.

#### Scenario: A loopback load assertion fails

- **WHEN** the controlled service fails a required k6 check
- **THEN** the threshold fails, the process exits unsuccessfully, and the desktop reports Failed with measured evidence

#### Scenario: The operator cancels an active process

- **WHEN** the operator presses Stop during a running operation
- **THEN** the owned process tree is closed and the desktop reports Cancelled
