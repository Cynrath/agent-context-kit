---
id: "TASK-0111"
title: "Expand typed MCP operations and client setup"
status: completed
schemaVersion: 2
dependencies:
  - "TASK-0110"
decisionRefs:
  - "docs/decisions/ADR-0036-local-mcp-workspace-and-permission-boundary.md"
  - "docs/decisions/ADR-0037-project-mcp-client-setup.md"
createdAt: "2026-11-27"
completedAt: 2026-11-27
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

- [x] Execute and verify the scoped work.

## Acceptance criteria

- [x] Stdio parity tests exercise all added tools, input/schema errors, limits/pagination, canonical error codes, auth failure, stale state and stdout integrity.
- [x] Isolated setup tests cover comments, unrelated keys, malformed input, repeated installs, ownership conflicts, race conditions and rollback. Capture actual installed-client results or record a specific limitation.
- [x] Generated guidance prefers MCP where available and preserves the independent CLI, managed sync behavior and task policy.

## Test steps

1. Run `pnpm exec vitest run tests/integration/mcp tests/security tests/contract`, `pnpm typecheck`, `pnpm build`, `pnpm smoke:cli`, `pnpm run smoke:package` and `node dist/cli/index.js sync --check`.
2. Exercise actual installed clients where safely possible with isolated configurations and no provider login.

## Risks and security

Installed versions may consume different config formats. Invalid/malformed config or changed ownership must fail closed with user-visible diagnostics.

## Rollback plan

Use owned uninstall operations or restore the scoped backup. Leave third-party settings and approvals intact.

## Completion notes

Windows x64, Node 26.13.1, pnpm 11.22.0. Frozen install, lint, formatting,
typecheck, build, CLI and isolated npm/Action smokes, text hygiene, static
egress, task doctor, scan CI and diff checks returned 0.

The project profile keeps its sixteen original names and adds six compact
query tools. Windows MCP, setup, skills contract and offline runtime checks
ran 62/62 tests in ten files. Tests verify scoped instructions, Readiness
parity, grouped findings, limited pages, valid JSONC and TOML, conflicting
existing registrations, repeated setup/uninstall, symlink/junction denial,
concurrent editor changes and stale lock recovery.

Claude Code 2.1.332 connected to the configured server through installed
stdio in a disposable Windows project with a separate client settings
directory. The same registration first appeared pending until the isolated
user settings approved that one server. The Windows Claude Desktop global
config adapter applied and restored exact original bytes in a disposable
AppData fixture. This was a format/rollback test rather than a Desktop
client connection. Other adapters have official format references and
isolated setup coverage where stated. No live settings were edited and no
hosted model session was started.

A disposable ACKit init produced MCP-first guidance, created no MCP
registration and passed sync check. The repository's managed workflow skill
was refreshed after a reviewed sync preview. The operation exited 4 for
three pre-existing unmanaged instruction files, which remained unchanged.
The repository sync check still reports those three baseline conflicts (1).
Owned skills match their templates.

Serialized official SDK responses on this Windows repository: tools/list
7,419 bytes and 22 names, compared with the baseline 4,398 bytes and 16 names.
On the same repository and run, full scan was 123,624 bytes and its compact
page 2,680 bytes. The pack at budget 3,200 was 13,873 bytes, with a 2,456-byte
manifest page. Readiness summary was 376 bytes and full detail 4,378 bytes.
Full and compact responses intentionally contain different levels of detail.
No billing-token or latency claim follows from these measurements.

The managed state-transition boundary remains part of TASK-0112.
The integrated Windows/Linux/macOS and release-readiness matrix is tracked
in TASK-0114.
