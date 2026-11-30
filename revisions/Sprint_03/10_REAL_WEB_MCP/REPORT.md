# Sprint 3 real Web and MCP continuation

30 November 2026 WIB. Windows x64. Stabilization base `44e734b`. The continuation is tracked in [OpenSpec](../../../openspec/changes/sprint-3-real-web-validation/proposal.md) against the [Sprint 3 acceptance PRD](../../../specs/PRD_SPRINT_03_REAL_WEB_AUTOMATION_MCP_VALIDATION.md).

## Baseline and implementation

| Baseline observation | Change |
|---|---|
| SauceDemo records `data-test`. Treating it as Playwright's default `data-testid` loses the observed selector. Some observed role names were empty strings. | Preserve the concrete attribute, rank the observed test ID, and omit absent names. |
| Password typing produced literal values and key events. A password field can change type before the edit is flushed. | Collapse text edits, retain password sensitivity at input time, and carry a runtime environment reference. Wait for final binding calls before recorder cleanup. |
| Live select and check observations carried fields rejected by ActionIR. Some observation types generated unrelated actions. | Encode observations with valid ActionIR fields. Implement state-aware actions for the supported Playwright and Cypress variants. Block popup, frame, file chooser, and multi-select replay until their semantics exist. |
| Playwright JS/TS could retry assertions or reissue an action after failure. | Resolve a unique locator before issuing an action. A fallback needs two agreeing recorded locators, including a semantic candidate. Assertions keep their fixed primary target and expected value. |
| Cypress lacked its standalone configuration. Playwright Python depended on an invalid pytest adapter version. Puppeteer's full package can download a browser at install time. | Emit standalone setup and README files. Share one Python browser fixture across pytest and Behave. Generate Puppeteer Core projects with an explicit local browser, the SessionIR viewport, and Node test reporting. [Puppeteer installation contract](https://pptr.dev/guides/installation) |
| An invalid initialization frame could consume the MCP handshake. Existing saved Web password values could be exposed through generation. | Validate MCP initialization and block recognized literal credential fields before export. Keep the five tools and six aliases. |

## Boundaries

The standalone suite uses the selected framework and a fresh browser for each run. Its observation browser restricts requests to the authorized origin. Generated standalone runners launch their own browsers. The native Web origin, redirect, process isolation, and cleanup gates remain open.

The recorder artifact comes from a real local browser driven with Playwright input events. The native desktop uses a separate gate. It can create and persist a manually authored Web session and give a local client a scoped grant. Its Web recording, live inspection, replay, and BDD execution path still require implementation and verified packs.

The generated Behave feature has one scenario for a recorded session. It carries each selected ActionID and keeps input values in the executable projection. No scenario outline is generated without an examples dataset. The recorded checkout replay uses the observed action IDs and omits incidental hover and navigation observations caused by clicks.

## Reproduction and artifacts

Run `rtk proxy node scripts/verify-sprint3-web.mjs` from the repository after the package build. Set `AUTOMATEPLUS_ONLINE_E2E=1`, the installed Playwright module path in `AUTOMATEPLUS_QA_PLAYWRIGHT`, and public dummy passwords in `AUTOMATEPLUS_DEMO_SAUCE_PASSWORD` and `AUTOMATEPLUS_DEMO_ORANGE_PASSWORD`. Optional runtime paths are `AUTOMATEPLUS_QA_PLAYWRIGHT_TEST` for the Playwright Test CLI, `AUTOMATEPLUS_QA_CYPRESS` for the Cypress CLI, and `AUTOMATEPLUS_QA_PUPPETEER` for the local Puppeteer Core package with `AUTOMATEPLUS_BROWSER_EXECUTABLE`. These commands have no provisioning step. The suite writes observations, generated source, reports, commands, exit codes, and durations under `.automateplus/evidence/sprint03-web/`.

Standalone results apply to the installed versions reported in the evidence. Native pack verification separately checks the pinned distribution, license, and binary. The portable candidate receipt continues to identify the stabilization build.

## Requirement results

| Requirement | Implementation | Test result | Evidence | Status |
|---|---|---|---|---|
| FR-S3-01 recorder component | Reused Playwright CDP transport with masked and coalesced input. | Headed Chrome captured 44 actions on SauceDemo, including checkout and logout. | `live-UIApmG/saucedemo-recording.json` | Verified |
| FR-S3-02 transcript | Canonical ActionIR v2, valid select/check observations and environment references. | The recorded JSON was written, reloaded, and validated. Native recording and edit/save/reopen remain open. | `live-UIApmG/observations.json` | NeedsReview |
| FR-S3-03 Web generators | 13 registered combinations and standalone support files. | Source and runtime results are listed separately for each combination and target. | [Generator matrix](MATRIX.md) | Blocked |
| FR-S3-04 standalone BDD | Playwright Python and Behave from the same action emitter. | Headed recorded checkout passed 19 steps in each of three fresh browsers with zero undefined. Incorrect expectation failed with exit 1. | [Recorded feature](recorded-checkout.feature) · [Command evidence](EVIDENCE.json) | Verified |
| FR-S3-05 native auto runner | Native Windows build and Web workspace exercised. | Host starts, persists a manually authored session and displays the generated Gherkin. The Web recorder and run controls are disabled. Inspection, native loops and cancellation remain blocked. | [Command evidence](EVIDENCE.json) | Blocked |
| FR-S3-06 locator recovery on loopback | Unique candidate resolution and unchanged assertion target. | Generated Playwright passed a changed locator on a real loopback page. Ambiguous candidates failed before an action. | `healing-TO5N1A/results.json` | Verified |
| FR-S3-07 evidence | Measured standalone reports with session ID, source hash, command, exit code and time. | Standalone logs and JUnit saved. Native Web run ID and trace are unavailable. | [Command evidence](EVIDENCE.json) | NeedsReview |
| FR-S3-08 MCP | Scoped stdio and authenticated native grant. | Discovered 11 tools, generated a Behave-enabled project from native storage, and rejected foreign scope, target and revoked access. Web inspection and replay stayed Blocked. | [Command evidence](EVIDENCE.json) | Blocked |
| FR-S3-09 actual clients | Tested installed client CLIs with local configuration. | Codex discovered 11 tools and generated a project. Claude Code reported pending approval. Antigravity did not list the workspace server. | [Client compatibility](#client-compatibility) | Blocked |
| FR-S3-10 security | Offline control plane, explicit online QA, bounded MCP requests and password references. | Malformed and oversized MCP frames, cross-session and target access, legacy credential export, and revocation were checked. Web redirect enforcement and process-tree cleanup require a native runner. | [Command evidence](EVIDENCE.json) | NeedsReview |
| FR-S3-11 regression | Existing workbench UI and runtime capabilities. | Browser UI and TypeScript/Rust regression checks ran. A physical Android target was found and launched by the generator gate. Appium, farm and native k6 require their verified runtime prerequisites. | [Command evidence](EVIDENCE.json) | NeedsReview |

SauceDemo, DemoQA and OrangeHRM direct browser flows were verified. The Internet and TodoMVC passed the extended browser checks. UI Testing Playground returned a Bitdefender block page for both requested paths. No bypass was attempted.

Playwright, Cypress and Puppeteer passed their baseline assertions on each P0 target. The matrix contains 21 verified target cells across seven combinations. Selenium and Robot Framework execution remains open, as does Playwright Java.

Playwright Python ran three independent fresh-browser replays per P0 baseline. These cover SauceDemo login, DemoQA form submission, and OrangeHRM dashboard login. The full native acceptance remains open.

The independent review caught four recorder and locator risks addressed in the patch. Sensitivity now survives a password reveal. Final binding calls are awaited, control changes retain ordering, and recovery requires a semantic witness. Multi-select is recognized as an observation with an explicit replay blocker. The evidence distinguishes replay of selected recorded actions from recording and saving inside the Windows workbench.

## Quality and blockers

- Offline npm install, lint, format, typecheck, the three builds, 225 TypeScript tests, Cargo format and Clippy, 34 Rust tests, and the native check/build passed. Sidecar, MCP stdio, authenticity, runtime-manager component, memory bounds, and browser UI regression gates passed.
- Native preflight exited 2 with zero verified packs. The Windows build gate separately produced the native executable. Runtime catalog, offline installation, and release manifest readiness gates exited 2.
- The Android generator gate launched the installed target on a physical device and captured a hierarchy. It reported Blocked for native farm replay. Only one authorized physical device was discovered, and a verified farm pack was unavailable.
- The scoped k6 loopback fixture passed. Native and online k6 acceptance depends on its verified pack and a separately authorized target. The extended public Web suite did not run a load test.
- The native Web bridge still has no working browser-recorder executor, live element inspector, or framework/BDD runner. This blocks native headed/headless runs, native loops, failed-assertion and cancellation acceptance, and a real Web run ID through any MCP client.
- Standalone source checks and installed-version replays have direct evidence. Pinned Windows runtime-pack and clean-install distribution acceptance remain open.

## Client compatibility

Use **MCP Integration** to enable access for one saved session and copy the local config. Use the saved session ID in the tool arguments. Keep the desktop view open while connected. Revoke access when finished. The config includes a session grant and belongs in local client settings.

| Client | Local configuration and verification entry point |
|---|---|
| OpenAI Codex | Map the generated command, arguments and environment to a named MCP server. The actual `codex app-server` can discover tools and call them locally. |
| Claude Code | Use a project `.mcp.json` and local approval. `claude mcp get <name>` checks a configured server. |
| Google Antigravity | Put the generated entry in the workspace `.agents/mcp_config.json`. `agy mcp list` checks registration. Use the interactive MCP panel for the connection state. [Antigravity MCP documentation](https://antigravity.google/docs/cli/mcp/) |

## Release decision

Keep v1.8.0 as a local, unsigned candidate. Native Web, the full five-framework runtime matrix, and verified actual Web execution through each MCP client are required before release.
