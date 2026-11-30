# R01 Baseline audit

Status **PASS** for baseline audit. Baseline revision `1f4dea6e12217efc6e4c317912bbb3e8086e7f2c`, published preview tag v1.7.1. The Sprint brief and execution/index templates supplied scope and reporting guidance.

| Reproduction | Expected | Observed and owning code |
|---|---|---|
| Run Web and Android steps in the renderer without a live executor | Blocked before any step | Seven revised tests failed on the baseline. `desktopBridge.ts` invoked executors that only checked IR values, and its farm fallback accepted UI profiles. |
| Run baseline stdio verifier | Detect synthetic results and enforce MCP lifecycle | Exit 0 with 16 responses accepted. The synthetic k6 handler returned configured RPS as observed RPS. The new verifier failed on baseline because the initialized notification elicited a phantom response. |
| Execute native preflight | Distinguish host readiness and pack readiness | Host ready, preflight exit 2, zero verified packs. Native recording, generic execution and UI k6 had no wired executor. |
| Inspect project/session state | Scope agent operations to saved work | Both browser and desktop used WebView local storage, while stdio owned a separate preset runner. |
| Examine launcher and packager | One runtime/catalog root and verifiable MCP distribution | Direct EXE and BAT resolved different paths. v1.7.1 ZIP contained no MCP entrypoint. |

Baseline renderer suite passed 235 tests, including tests that expected simulated execution to pass. [Baseline browser screen](before/workbench.png)
