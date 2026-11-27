---
id: "TASK-0111"
title: "Expand typed MCP operations and client setup"
status: pending
schemaVersion: 2
dependencies:
  - "TASK-0110"
decisionRefs:
  - "docs/decisions/ADR-0036-local-mcp-workspace-and-permission-boundary.md"
  - "docs/decisions/ADR-0037-project-mcp-client-setup.md"
createdAt: "2026-11-27"
completedAt: null
---

## Purpose

Make local MCP the preferred workflow surface for agents while preserving CLI fallback and explicit consent.

## Scope

- Add capability/version, workspace, readiness, evidence, compact scan/pack and focused workflow operations from shared core. Preserve full legacy result contracts.
- Implement scoped client preview, apply, status and uninstall with reversible edits. Document verified and manual configurations.
- Add gated typed state transitions only where the approved permission design and canonical stores can enforce them.

## Out of scope

- Installing clients, editing real user config during tests, hosted credentials, remote transport, generic shell/CLI triggers and any evidence bypass.

## Affected files

- `src/mcp/**`
- `src/core/**`
- `src/cli/commands/mcp.ts`
- `src/shared/**`
- `templates/**`
- `docs/reference/mcp.md`
- `docs/guides/agent-integration.md`
- `tests/integration/mcp/**`
- `tests/security/**`

## Implementation checklist

- [ ] Execute and verify the scoped work.

## Acceptance criteria

- [ ] Stdio parity tests exercise all added tools, input/schema errors, limits/pagination, canonical error codes, auth failure, stale state and stdout integrity.
- [ ] Isolated setup tests cover comments, unrelated keys, malformed input, repeated installs, ownership conflicts, race conditions and rollback. Capture actual installed-client results or record a specific limitation.
- [ ] Generated guidance prefers MCP where available and preserves the independent CLI, managed sync behavior and task policy.

## Test steps

1. Run `pnpm exec vitest run tests/integration/mcp tests/security tests/contract`, `pnpm typecheck`, `pnpm build`, `pnpm smoke:cli`, `pnpm run smoke:package` and `node dist/cli/index.js sync --check`.
2. Exercise actual installed clients where safely possible with isolated configurations and no provider login.

## Risks and security

Installed versions may consume different config formats. Invalid/malformed config or changed ownership must fail closed with user-visible diagnostics.

## Rollback plan

Use owned uninstall operations or restore the scoped backup. Leave third-party settings and approvals intact.

## Completion notes

(placeholder)
