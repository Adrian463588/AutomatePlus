# R06 MCP integration

Changed `scripts/mcp-server.mjs`, `backend/src/agent_bridge.rs`, `mcpBridge.ts`, and `McpBridgeView.tsx`. Stdio negotiates MCP 2024-11-05, lists five standard tools and six aliases, and forwards one bounded request to the running desktop over authenticated loopback. Saved IR generates files through the shared factory. Scoped functional API uses the same runner as the desktop UI.

The replacement stdio verifier passed lifecycle, discoverability, invalid input, and no-grant checks for all aliases. MCP Inspector listed 11 tools. The native socket unit test verifies authorization and real response forwarding. Scope, generated files and loopback API have dedicated regression tests. Live native inspection, Web/API load tool execution, and actual Android farm remain open.
