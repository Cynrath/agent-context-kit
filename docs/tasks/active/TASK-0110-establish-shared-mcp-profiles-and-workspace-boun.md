---
id: "TASK-0110"
title: "Establish shared MCP profiles and workspace boundaries"
status: pending
schemaVersion: 2
dependencies:
  - "TASK-0109"
decisionRefs:
  - "docs/decisions/ADR-0036-local-mcp-workspace-and-permission-boundary.md"
createdAt: "2026-11-27"
completedAt: null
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

- [ ] Execute and verify the scoped work.

## Acceptance criteria

- [ ] Real SDK stdio tests validate existing tool names and result contracts, canonical roots and hints, nested/new repositories, worktrees, Unicode, traversal, links, system roots, and in-flight root isolation.
- [ ] Default CLI and stdio run without desktop installation or network and preserve npm, Action and extension consumer compatibility.

## Test steps

1. Run `pnpm exec vitest run tests/integration/mcp tests/security`, `pnpm typecheck`, `pnpm build`, `pnpm run smoke:package`, and `pnpm run smoke:action`.
2. Inspect protocol output, cancellation, startup errors, isolated roots and absence of optional modules in the lightweight dependency tree.

## Risks and security

A client hint can be stale or malicious. SDK consumers may explicitly bind a non-Git directory; preserve documented explicit-root use.

## Rollback plan

Keep the old exported setup signature and protocol. Revert registration and root resolver changes without modifying user settings.

## Completion notes

(placeholder)
