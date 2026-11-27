---
id: "TASK-0112"
title: "Integrate offline Desktop and permission-gated local tools"
status: pending
schemaVersion: 2
dependencies:
  - "TASK-0111"
decisionRefs:
  - "docs/decisions/ADR-0036-local-mcp-workspace-and-permission-boundary.md"
createdAt: "2026-11-27"
completedAt: null
---

## Purpose

Bring the reviewed local tool and approval capabilities into ACKit as optional, provider-neutral components.

## Scope

- Import reachable local handlers, tests and native platform helpers with license attribution and a single workspace lockfile.
- Keep permission precedence, exact argv, document digests, safe atomic writes, lock and approval freshness, protected runtime paths, process cleanup, Windows tray/modal/shortcut/DPAPI and cross-platform tray behavior.
- Use isolated approval and state fixtures to investigate DOCX overwrite, transient decision publication and owned fixture cleanup. Verify migration and local update/rollback without moving live state.

## Out of scope

- Tunnels, hosted provider identifiers or credentials, silent updates, unused upstream widgets and network paths, original repo and live operator mutations.

## Affected files

- `packages/local-tools/**`
- `packages/desktop/**`
- `src/mcp/**`
- `pnpm-workspace.yaml`
- `pnpm-lock.yaml`
- `tests/security/**`
- `tests/integration/**`
- `docs/security/**`
- `examples/**`

## Implementation checklist

- [ ] Execute and verify the scoped work.

## Acceptance criteria

- [ ] Reproduce retained 26-tool Windows coverage and supported-platform coverage via real managed stdio and native preparation. Record all test counts and live controls verified.
- [ ] Permission-gated Windows smoke creates, reads and edits valid XLSX, DOCX, PDF and UTF-8 examples. Race/deny/expiry and overwrite paths preserve originals.
- [ ] No credentials, personal paths, unsafe runtime dependencies or obsolete branding are shipped. Retain license notices and demonstrate local runtime egress guard.

## Test steps

1. Run the component preparation commands defined in the package manifests; run included native, tool parity and filesystem tests on Node/OS matrix.
2. Run visible Windows native approval, shortcut and tray tests in a disposable state directory and leave the live operator alone.
3. Run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `node scripts/check-offline-egress.mjs`, and isolated document metadata/content checks.

## Risks and security

Source tunnel owns intertwined lifecycle and state; inspect every retained process or IPC dependency. Native tests require an actual platform and may expose existing failures.

## Rollback plan

Uninstall only the optional component's owned resources and settings after scope verification. Restore verified local update state. Original deployment stays as a separate fallback.

## Completion notes

(placeholder)
