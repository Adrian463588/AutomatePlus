# Design

- Preserve the offline local control plane. An explicit online E2E invocation authorizes only named targets, uses fresh browser state and dummy data, and runs a bounded functional suite. Runtime onboarding has a separate opt-in. Public demos are excluded from load tests.
- Use the existing recorder transport and ActionIR. Password input is represented by a named environment reference. Preserve the DOM attribute used for test IDs so replay uses the recorded selector.
- Make the Playwright Python generator emit an additional Behave feature and executable steps from the same validated session and action emitter. Feature prose excludes action values. Full Action IDs map to the generated steps. Use Python Playwright and a fresh browser context in each scenario.
- Keep generated execution and privileges separate. Acceptance runs may use installed local dependencies and record version drift. Native verification still requires trusted packs and the native process boundary.

## Proposed native authoring contract

The saved-session MCP tools keep their existing names and meanings. An additive authoring proposal depends on a usable Rust-owned Web recorder and verified runtime. `start_web_recording` would bind one active recording to the shared session revision and saved target. `perform_web_action` would accept only the recorder's supported typed actions and bounded values. `stop_web_recording` would flush the validated action stream through the desktop repository. Revocation or revision change would close the recording and reject further actions. The tool schema would exclude executable names, shell text, and arbitrary browser scripts.
