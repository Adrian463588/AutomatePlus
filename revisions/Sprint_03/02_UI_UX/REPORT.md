# R02 Workbench and navigation

Changed `App.tsx`, `Sidebar.tsx`, `Header.tsx`, `index.css`, `appStore.ts`, `VisualCanvas.tsx`, `TerminalPanel.tsx` and added `TestResults.tsx`. Workspace retains the opened project and session. Web, Android, and API have separate views. Runtime, MCP, and results use the full work surface. Execution logs can be collapsed.

FigCraft MCP ran in headless mode. [Editable working prototype](../../../design/sprint-03-workbench.figcraft) · [Design tokens](../../../design/tokens.json) · [Prototype render](after/workbench-prototype.png)

Playwright found a 31.36 px API URL field at 1024 px. The toolbar now wraps and holds a 144 px minimum for the URL label. Browser and native evidence are tracked separately.
