---
id: "TASK-0110"
title: "Establish shared MCP profiles and workspace boundaries"
status: completed
schemaVersion: 2
dependencies:
  - "TASK-0109"
decisionRefs:
  - "docs/decisions/ADR-0036-local-mcp-workspace-and-permission-boundary.md"
createdAt: "2026-11-27"
completedAt: 2026-11-27
---

## Purpose

Introduce a reusable profile and root-binding layer while retaining the existing default project server and SDK.

## Scope

- Inventory ACKit public CLI and SDK operations and existing MCP tools, then add a typed shared registry with per-profile availability.
- Canonically bind a workspace at startup. Negotiate and validate Roots hints, reuse bounded project detection, and protect workspace identity and cancellation across in-flight calls.
- Set pnpm workspace boundaries only where dependencies and consumer package behavior have been verified.

## Out of scope

- Unbounded parent/disk discovery, client-provided authority, per-call root overrides, global last-root state and mandatory desktop dependencies.

## Affected files

- `src/mcp/**`
- `src/core/filesystem/**`
- `src/core/workspace/**`
- `src/cli/commands/mcp.ts`
- `package.json`
- `pnpm-workspace.yaml`
- `tests/integration/mcp/**`
- `tests/security/**`

## Implementation checklist

- [x] Execute and verify the scoped work.

## Acceptance criteria

- [x] Real SDK stdio tests validate existing tool names and result contracts, canonical roots and hints, nested/new repositories, worktrees, Unicode, traversal, links, system roots, and in-flight root isolation.
- [x] Default CLI and stdio run without desktop installation or network and preserve npm, Action and extension consumer compatibility.

## Test steps

1. Run `pnpm exec vitest run tests/integration/mcp tests/security`, `pnpm typecheck`, `pnpm build`, `pnpm run smoke:package`, and `pnpm run smoke:action`.
2. Inspect protocol output, cancellation, startup errors, isolated roots and absence of optional modules in the lightweight dependency tree.

## Risks and security

A client hint can be stale or malicious. SDK consumers may explicitly bind a non-Git directory; preserve documented explicit-root use.

## Rollback plan

Keep the old exported setup signature and protocol. Revert registration and root resolver changes without modifying user settings.

## Completion notes

Verified the existing sixteen-tool project profile with strict input schemas
and one registry. A server binds one canonical workspace per connection
lifetime. The optional launch hint resolves a nested repository or worktree
inside the approved boundary. Client Roots only update advisory health
metadata. Moving or replacing the workspace revokes the capability before
subsequent calls and before returning a result already in flight.
Scan and pack discovery reject linked files whose alias paths are unknown.

Windows x64, Node 26.13.1, pnpm 11.22.0: lint, formatting, typecheck, build,
and `pnpm exec vitest run tests/integration/mcp tests/contract/mcp
tests/security tests/unit/filesystem --maxWorkers=4` exited 0. The suite
ran 149 passing tests in 21 files, with two platform-gated skips.
The independent real Windows Git worktree stdio probe exited 0: selected
a Unicode/spaces path within the launch scope and returned the worktree's
changed file. Network-disabled Linux x64, Node 24.22.3 passed 46/46 MCP,
root and offline runtime tests in eight files. Tests include nested roots,
non-Git fixtures, malicious root arguments, junction/symlink and hard-link
boundaries, absent workspace, multiple Roots hints and revocation in flight.

The isolated real npm package and external Action smokes passed. Text
hygiene, static egress, doctor, task doctor, scan CI and diff checks exited 0.
The root dependencies and optional desktop prerequisites did not change.
The default profile remains read-only. Local macOS and exact integration
CI are part of the final program gate.
