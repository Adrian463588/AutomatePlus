# Sprint 3 stabilization

## Why

The v1.7.1 preview can generate automation projects, but some interactive paths report success without exercising a target. The same problem affects MCP, where smoke tests accept fabricated execution and load evidence. Stabilize the existing Windows workbench and tie release claims to observed results.

## What Changes

- Keep project and session context visible while editing a target, generating code, running automation, and inspecting results.
- Require actual runners and explicit target scope before reporting execution. Return a recoverable Blocked result when native prerequisites are missing.
- Route MCP calls to the same persisted sessions and execution services as the workbench. Preserve the five standard tools and six aliases.
- Verify runtime prerequisites, browser and native behavior, and the contents and checksums of the Windows preview candidate.

## Capabilities

### New Capabilities

- `verified-automation-workbench` — truthful authoring, execution, MCP, and distribution gates for the local desktop workbench.

### Modified Capabilities

None in the existing OpenSpec registry. The baseline implementation contracts live in `specs/`.

## Impact

Tauri IPC 1.0, React workbench, runner-core, MCP stdio adapter, portable packager, and Sprint 3 evidence. No application dependency on OpenSpec, Inspector, or other development tools.
