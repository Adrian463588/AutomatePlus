# Sprint 3 real Web validation

Continue from stabilization commit `44e734b` under the [Sprint 3 PRD](../../../specs/PRD_SPRINT_03_REAL_WEB_AUTOMATION_MCP_VALIDATION.md). The current recorder component can connect to a real Playwright browser. The desktop WebView cannot load that Node adapter, and Web execution and inspection are capability-blocked in the current desktop bridge.

Fix reproducible recorder and generator gaps. Add a Playwright Python Behave projection that reuses the existing action emitter. Audits and reports must distinguish parsed source, framework runs, native host activity, and actual agent client activity. Keep the shared IR, generator registry, native IPC 1.0, and existing MCP tools.
