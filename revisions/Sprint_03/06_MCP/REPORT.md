# R06 MCP integration

Changed `scripts/mcp-server.mjs`, `backend/src/agent_bridge.rs`, `mcpBridge.ts`, and `McpBridgeView.tsx`. Stdio negotiates MCP 2024-11-05, lists five standard tools and six aliases, and forwards one bounded request to the running desktop over authenticated loopback. Saved IR generates files through the shared factory. Scoped functional API uses the same runner as the desktop UI.

The replacement stdio verifier passed lifecycle, discoverability, invalid input, and no-grant checks for all aliases. The first extracted package reproduced Node rejecting a Windows namespace path in client configuration. The native bridge now verifies the script inside the installation and supplies a regular drive path to Node.

The rebuilt ZIP passed MCP Inspector generation and independent stdio tests for discovery, alias generation, actual API run ID and HTTP 200, in-flight cancellation, foreign-scope rejection, access revocation, and truthful k6 Blocked. Live native inspection, Web execution, native k6, and physical Android farm remain open. [Packaged client evidence](tests/packaged-acceptance.json)
