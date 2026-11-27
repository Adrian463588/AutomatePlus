# AutomatePlus local MCP contract

The packaged `scripts/mcp-server.mjs` uses MCP 2024-11-05 over JSON-RPC 2.0 stdio. It supports initialization, tool listing, tool calls, and cancellation notifications. A listening Windows workbench and local Node.js 22 or newer are required for tool invocation.

In **MCP Integration**, select **Enable agent access** for the active saved session and copy the client configuration. The configuration contains the absolute script path, loopback port, and a random session grant token. Leaving the view closes the connection. An edited saved session requires a new grant.

| Tool | Routing and limits |
|---|---|
| `generate_runnable_test_script` | `session_id`, `framework`, optional `language`. Generates the persisted IR through the registered factory. Recognized literal credentials in headers, query parameters, and environment variables block external generation. |
| `run_automation_task` | Uses `task_id` as the saved session ID. API runs use the desktop functional runner and measured assertions. A grant permits up to three stored GET/HEAD requests on one loopback origin, with five-second request timeouts, omitted credentials from the WebView, and redirects disabled. Farm uses the selected device IDs and the existing native worker. |
| `inspect_element_context` | Requires the saved Web or Android session. Returns Blocked while the live inspector is unavailable. |
| `run_load_test` | Requires the saved API session and a loopback fixture. Returns Blocked while the native executor is unavailable. |
| `test_web_page` | Requires the saved Web session. Optional URL must match the saved target. Returns Blocked while the native executor is unavailable. |

Six tool names remain available as aliases. These include `automateplus_run_web`, `automateplus_run_android`, `automateplus_run_phone_farm`, `automateplus_run_k6`, `automateplus_inspect_web_elements`, and `automateplus_generate_test_script`. Every alias follows the same desktop grant.

One 64 KiB request is active per grant and the response is capped at 512 KiB. Caller timeouts and disconnects cancel active desktop work where supported. MCP content reports status and a relevant run ID or generated files. A Blocked response carries an explicit reason and no claimed target activity.

[Sprint 3 MCP evidence](../revisions/Sprint_03/06_MCP/REPORT.md) · [MCP 2024-11-05 lifecycle](https://modelcontextprotocol.io/specification/2024-11-05/basic/lifecycle)
