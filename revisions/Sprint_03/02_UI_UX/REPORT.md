# R02 Workbench and navigation

Changed `App.tsx`, `Sidebar.tsx`, `Header.tsx`, `index.css`, `appStore.ts`, `VisualCanvas.tsx`, `TerminalPanel.tsx` and added `TestResults.tsx`. Workspace retains the opened project and session. Web, Android, and API have separate views. Runtime, MCP, and results use the full work surface. Execution logs can be collapsed.

FigCraft MCP ran in headless mode. [Editable working prototype](../../../design/sprint-03-workbench.figcraft) · [Design tokens](../../../design/tokens.json) · [Prototype render](after/workbench-prototype.png)

Playwright found a 31.36 px API URL field at 1024 px. The toolbar now wraps and holds a 144 px minimum for the URL label. Browser and native evidence are tracked separately.

Playwright MCP exited 0 with 198 checks across seven viewport widths and 49 screen cases. Focus, 48 px targets, no horizontal overflow, reduced motion, export, form recovery, and route navigation passed in the browser. [Viewport measurements](after/playwright.json) · [Desktop](after/workbench-desktop.png) · [Mobile](after/workbench-mobile.png) · [Runtime view](after/runtime-desktop.png)

The extracted Windows app used real WebView2 for project creation, a saved API assertion session and results. The direct EXE reopened that session. Dismissing the real Windows folder picker preserved the path draft and restored focus. Confirming a folder selection remains unverified because the Windows test harness could not drive the confirmation control. The Computer Use skill requires its own UI automation method without mixing in PowerShell UI Automation in the same turn. Native screen-reader certification and exhaustive control coverage remain open. [Native acceptance](../08_RELEASE_README/tests/native-acceptance.json) · [Native results screen](../08_RELEASE_README/tests/native-api-results.png)
