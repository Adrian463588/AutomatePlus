# Sprint 3.2 native workbench continuation

Baseline `f1d6f38` on `codex/sprint-3-real-web-validation`. The product remains a v1.8.0 local candidate.

## Implementation and traceability

| Requirement | Implementation | Verification entry point |
|---|---|---|
| Native Web recorder and inspection | Tauri Workbench IPC, headed Chrome and existing Playwright CDP transport | `verify-native.mjs`, recording section |
| Replay, assertions and loop | Generated Playwright JavaScript and TypeScript use the selected runtime and an ActionID reporter | `verify-native.mjs`, Web section |
| Verified runtime packs | Runtime Manager verifies official local ZIP identity, executable and license before health execution | `verify-native.mjs`, onboarding section |
| Standalone Selenium and Robot Framework | Selenium JavaScript and TypeScript await text assertions. Selenium TypeScript pins the WebDriver declarations. Robot Framework uses explicit browser and driver paths with SeleniumLibrary | [Matrix](MATRIX.md), standalone receipts in [EVIDENCE.json](EVIDENCE.json) |
| Real load | Shared k6 runner uses one saved HTTP request and six supported executors | `verify-native.mjs`, independent HTTP counter |
| Process cleanup | Rust Windows Job Object and independent timeout watchdog | `verify-native.mjs`, cancellation section |
| Workbench UX | Existing dark console with online opt-in, live recorder state, observed elements and workload inputs | [FigCraft design](../../../design/sprint-03-2-native-workbench.figcraft) |

[OpenSpec acceptance](../../../openspec/changes/sprint-3-2-native-workbench/specs/native-workbench/spec.md) and [runtime contract](../../../specs/native-web-k6-workbench.md).

## Evidence conventions

The native verifier requires a Windows executable staged with `resources/sidecar` and the three baseline pinned archives. The optional `--chromedriver` flag adds the matching catalog-pinned driver archive. Its local HTTP fixture counts each path independently. It writes measured results under `.automateplus/evidence/sprint32/`. The checked-in fixture source uses dummy values and loopback traffic.

[Framework execution matrix](MATRIX.md) · [Acceptance checklist](CHECKLIST.md) · [Sprint 3 baseline evidence](../10_REAL_WEB_MCP/REPORT.md).

## Native runtime results

- The Windows executable installed Node.js 24.11.0, Chrome for Testing 159.0.8154.6 and k6 1.3.0 from the official catalog-pinned ZIPs. All measured health commands exited 0. The empty-workspace k6 request was blocked before any fixture traffic.
- The headed recorder captured navigation, a real keyboard input and the resulting click. The inspector observed the textbox and button with scored DOM locator candidates. The browser process launched Chromium 159.0.8154.6.
- Native Playwright TypeScript passed 12 out of 12 actions across three fresh fixture contexts. Native Playwright JavaScript headed passed 4 out of 4. An intentionally false text assertion produced one failed action and exit 1. These results use the controlled loopback fixture.

## Independent k6 traffic

| Native profile | k6 requests | Server requests | Process outcome |
|---|---:|---:|---|
| 1 VU, 10 s | 10 | 10 | Passed, exit 0 |
| 5 VUs, 30 s | 150 | 150 | Passed, exit 0 |
| 10 iterations/s, 30 s | 300 | 300 | Passed, exit 0 |
| Ramp from 1 to 10 VUs and down | 70 | 70 | Passed, exit 0 |
| Ramping arrival rate | 20 | 20 | Passed, exit 0 |
| Shared iterations | 4 | 4 | Passed, exit 0 |
| Per-VU iterations | 4 | 4 | Passed, exit 0 |
| HTTP 500 threshold | 2 | 2 | Failed, exit 99 |
| Required status check threshold | 2 | 2 | Failed, exit 99 |
| Redirect | 2 | 2, redirect destination 0 | Failed, exit 99 |
| HTTP timeouts | 2 | 2 | Failed, exit 99 |
| Insufficient VU allocation | 6 | 6 | Passed, exit 0, 44 dropped iterations |
| Cancel while sending traffic | No terminal k6 summary | 1 | Cancelled, process exit 1, traffic stopped |

The first dropped-iteration run interrupted one in-flight HTTP request at scenario shutdown and returned 5 k6 requests against 6 recorded by the server. The verified rerun allowed in-flight requests to finish within the bounded grace period. The live smoke yielded 10 interval samples from k6 JSON points. Charts display interval means and counts. The final summary supplies whole-run percentiles.

## UI and regression boundaries

The browser migration shell passed 198 checks across seven viewports and 49 screen visits with no external requests. Native recording, replay, load and migration-shell layout checks have separate evidence. Compare the [native baseline](native-web-before.png) and [FigCraft states](figcraft-states.png).

The extracted portable EXE recorded and persisted navigation in the Web UI. The verifier composed a fill, edited it, reopened the session and replayed both steps successfully. The separate headed recorder test captured physical fill and click input. The native WebView passed document-width checks at all seven requested viewport sizes. The [Web screenshot](native-web-after.png) shows the reopened fixture. The [k6 screenshot](native-k6-live.png) shows measured intervals while the executable was running, and the final UI count matched 10 independently recorded HTTP requests.

The latest portable ZIP built from `e6e84bf` was extracted and checked against all 743 manifest entries and its executable and workbench sidecar receipts. Its fresh Windows workspace imported Node.js, Chrome, ChromeDriver and k6. All four health commands exited 0. The EXE smoke passed the Web navigation, inspector, transcript edit, reopen and replay flow, the k6 UI and the Codex bridge. SHA-256 is `854e212aedf17c2399ced98d5e7a2ab5e40a44383a293198d0d81f5edffdaf56`. See [clean launch](native-clean-launch.png) and [live k6 monitoring](native-k6-live.png). The k6 result card presents measured requests. Its generic execution footer still shows a zero-step denominator.

Two full UI capture attempts on the previous candidate stopped before keyboard input because the isolated Chrome window could not hold Windows foreground focus. The native navigation and editing flow and the independent headed recorder input evidence remain separate.

The checkout-wide native preflight exited 2 because the repository runtime manifest declares zero installed packs. The isolated validation workspace verified three packs and reported Web and k6 ready. The offline install and published-release gates remain open. Android device and Appium acceptance require their own verified packs and physical devices.

## Public Web and MCP

| Public profile through the Windows EXE | Independent Playwright TypeScript replays | Action result | Status |
|---|---:|---:|---|
| SauceDemo login, sorting, cart, checkout, confirmation and logout | 3/3 | 69/69 | Verified |
| SauceDemo invalid login | 3/3 | 12/12 | Verified |
| SauceDemo locked-out login | 3/3 | 12/12 | Verified |
| DemoQA text-form submission | 3/3 | 12/12 | Verified |
| DemoQA delayed enable and visibility | 1/1 | 2/2 | Verified |
| OrangeHRM dashboard after login | 0/3 | 9/12, three dashboard assertion failures | Failed |

The added DemoQA checkbox, radio, select, DOM tabs and iframe-host profiles each exited 1 before the first reported action. The independent checkbox navigation timeout reproduced in standalone Playwright at 16 seconds. Iframe content and browser-tab capture acceptance are still open.

A standalone redirect diagnostic reached the OrangeHRM dashboard. The login POST returned a same-origin HTTP 302, followed by a 200 on the dashboard. Native Web aborts HTTP redirects because subsequent browser hops are outside the current per-request interception contract. Supporting independently enforced redirect hops remains open.

The native Playwright TypeScript P1 runs passed The Internet checkboxes (2 of 2 actions) and TodoMVC task completion (5 of 5 actions). UI Testing Playground could not establish TLS on this Windows host. The independent curl check returned exit 60 and `SEC_E_WRONG_PRINCIPAL`.

R11 adds standalone SauceDemo assertions for Selenium JavaScript, TypeScript, Python and Java, Playwright Java and Robot Framework. The intentional false Selenium JavaScript text assertion produced exit 1 with the expected error. Robot Framework also verified the OrangeHRM dashboard. Both Java projects progressed from missing Surefire dependencies and an unpublished Playwright Java pin to one passing test each in Maven offline with the isolated cache and local Chrome. Across R10 and R11, all 13 standalone combinations have a successful assertion on at least one P0 site. The [framework matrix](MATRIX.md) records coverage by site.

The Codex app-server read the desktop-generated session configuration, discovered all 11 MCP tools, observed DOM metadata, generated nine project files, ran two Web actions with native exit 0, and was blocked after revocation. The latest extracted-candidate run ID is `native-51148-1796050811723617800`. Claude Code reported `loggedIn=false` and exit 1 on `claude auth status --json`. Antigravity `agy mcp list` exited 0 without listing the local server from the isolated workspace `.agents/mcp_config.json`. Actual Antigravity tool execution remains open.

[Sanitized process receipts](EVIDENCE.json) include the executable hashes, runtime pins, measured run IDs, exit codes, durations, artifact hashes and independent k6 counts.

The final task-scoped Windows process check found zero AutomatePlus, Chrome, ChromeDriver, k6 or Node executables left in the validation workspace. The full native adapter matrix, BDD desktop execution, selected-step replay, interactive report export and clean-host installation remain open.

## GitHub delivery security

The delivery changes pin Zod 4.6.7 for GHSA-mrhx-c7xc-m3w5 and add MCP export regression tests for literal credentials in URLs and request bodies. GitHub secret scanning and push protection are enabled. The public evidence normalizes checkout paths.

The Rust dependency graph is inherited from the previous release. The lockfile scan reports advisories that also appear in the Windows dependency graph, including Rustls, SQLite, and ZIP. Applicability and remediation remain part of the public release gate.
