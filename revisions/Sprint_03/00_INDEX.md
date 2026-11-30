# AutomatePlus Sprint 3 stabilization

Baseline `1f4dea6e12217efc6e4c317912bbb3e8086e7f2c` · Windows 11 x64 · 28 November 2026 (WIB)

[OpenSpec change](../../openspec/changes/sprint-3-stabilization/proposal.md) · [Tasks](../../openspec/changes/sprint-3-stabilization/tasks.md) · [Final acceptance](09_FINAL_CHECKLIST.md)

| Revision | Scope | Acceptance | Evidence |
|---|---|---|---|
| R01 | Baseline and defect reproduction | PASS | [Audit](01_AUDIT/REPORT.md) |
| R02 | Workbench, context, and accessibility | Browser viewport and native API flows verified | [UI review](02_UI_UX/REPORT.md) |
| R03 | Runtime roots and pack verification | Partial, verified packs unavailable | [Runtime review](03_RUNTIME/REPORT.md) |
| R04 | Composition, recording, and 27 generators | Partial, native recording unavailable | [Automation review](04_AUTOMATION/REPORT.md) |
| R05 | Functional, k6, farm, and evidence | Partial, native Web/k6 and physical farm blocked | [Execution review](05_EXECUTION_EVIDENCE/REPORT.md) |
| R06 | Scoped desktop MCP bridge | Partial, packaged generation and API verified | [MCP review](06_MCP/REPORT.md) |
| R07 | Quality, performance, and simplification | Source gates passed, observed warm-start regression open | [Regressions](07_QUALITY_PERFORMANCE/REPORT.md) |
| R08 | Windows portable preview and README | Local candidate verified, separate clean host open | [Release review](08_RELEASE_README/REPORT.md) |

The local unsigned v1.8.0 candidate was built from `8a4c97d3a116117a5c8a111832ed05717f9a7111` in the isolated `codex/sprint-3-stabilization` worktree. [Artifact receipt](08_RELEASE_README/tests/candidate-receipt.json) · [Checksums](08_RELEASE_README/tests/SHA256SUMS.txt)

Sprint 3 acceptance remains open until the unchecked device, executor, and distribution gates have direct evidence.

[R10 real Web, BDD and MCP continuation](10_REAL_WEB_MCP/REPORT.md) records the newer source and acceptance results separately from the portable candidate.

[R11 native Web, k6 and UI/UX continuation](11_NATIVE_WEB_K6_UIUX/REPORT.md) records Sprint 3.2 acceptance from baseline `f1d6f38`.
