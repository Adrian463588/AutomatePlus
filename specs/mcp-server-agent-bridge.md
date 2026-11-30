# AutomatePlus local MCP contract

The packaged `scripts/mcp-server.mjs` uses MCP 2024-11-05 over JSON-RPC 2.0 stdio. It supports initialization, tool listing, tool calls, and cancellation notifications. A listening Windows workbench and local Node.js 22 or newer are required for tool invocation.

Initialization validates the requested version, client identity, and capabilities.
The server responds with its supported version and waits for `notifications/initialized`
before listing or accepting tools.

In **MCP Integration**, select **Enable agent access** for the active saved session and copy the client configuration. The configuration contains the absolute script path, loopback port, and a random session grant token. Leaving the view closes the connection. An edited saved session requires a new grant.

| Tool | Routing and limits |
|---|---|
| `generate_runnable_test_script` | `session_id`, `framework`, optional `language`. Generates the persisted IR through the registered factory. URL userinfo and recognized literal credentials in URL parameters, request maps, structured bodies, environment variables, and Web credential fields block external generation. Opaque request bodies require a secret reference for external generation. |
| `run_automation_task` | Uses `task_id` as the saved session ID. The Web lane shares `test_web_page`. API runs permit up to three stored GET/HEAD requests on one loopback origin, five-second timeouts, omitted WebView credentials and disabled redirects. Farm uses the selected device IDs and the existing native worker. |
| `inspect_element_context` | A verified browser opens the saved Web loopback target, observes up to 20 elements, and closes the context. Any supplied selector filters only observed locator values. Results label element metadata as untrusted page data. |
| `run_load_test` | A verified k6 executable runs one saved loopback GET or HEAD request. Defaults to one iteration per second and one VU for three seconds. Explicit settings are bounded to ten iterations per second, ten VUs and twenty seconds. |
| `test_web_page` | The shared Playwright Test runner executes up to 20 actions from the saved Web loopback session. The optional URL must match the saved target. It returns the native run ID and hashed evidence references. |

Six tool names remain available as aliases. These include `automateplus_run_web`, `automateplus_run_android`, `automateplus_run_phone_farm`, `automateplus_run_k6`, `automateplus_inspect_web_elements`, and `automateplus_generate_test_script`. Every alias follows the same desktop grant.

One 64 KiB request is active per grant and the response is capped at 512 KiB. Caller timeouts and disconnects cancel active desktop work where supported. MCP content reports status and a relevant run ID or generated files. A Blocked response carries an explicit reason and no claimed target activity.

[Sprint 3 MCP evidence](../revisions/Sprint_03/06_MCP/REPORT.md) · [MCP 2024-11-05 lifecycle](https://modelcontextprotocol.io/specification/2024-11-05/basic/lifecycle)
