## ADDED Requirements

### Requirement: Explicit online Web acceptance

Online Web acceptance SHALL require explicit opt-in and SHALL use only declared target profiles. Tests SHALL keep the control plane local and SHALL NOT download dependencies or load test a public demo.

#### Scenario: Online acceptance is disabled

- **WHEN** the online acceptance opt-in is absent
- **THEN** the acceptance command reports Blocked before opening any target.

### Requirement: Playwright Python BDD projection

A supported Web SessionIR SHALL export executable Behave steps using the Playwright Python action emitter. Assertions SHALL preserve the IR expectation, and each step SHALL be traceable to its ActionID.

#### Scenario: An explicit expectation is false

- **WHEN** the generated Behave scenario executes an incorrect expectation
- **THEN** the real assertion fails and Behave exits unsuccessfully.

### Requirement: Recorded credentials and test IDs

The recorder SHALL omit password field text from browser event payloads. Generator projections SHALL preserve the recorded test-ID attribute without assuming every site uses `data-testid`.

#### Scenario: Recording a public demo password

- **WHEN** a user edits a password field
- **THEN** its action carries an environment reference and replay resolves that reference at runtime.
