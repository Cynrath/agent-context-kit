---
id: "TASK-0151"
title: "Node 22 webview reporter GUI-gate removal (CI verify fix)"
status: pending
schemaVersion: 2
dependencies:
  []
createdAt: "2026-12-09"
completedAt: null
---


## Purpose

Fix the exact-head CI failure on `verify {macos,ubuntu}-latest / node-22`
(run 48291143186): `describeWebviewEnvironment()` in
`packages/desktop/src/webview-approval.ts:633` called
`checkNodeGuiSupported()`, which throws on Node < 24 — but the reporter
opens no window, so first-run diagnosis crashed on Node 22. Remove the gate
from the reporter only; the Node 24 floor stays on the real window paths.

## Scope

- `packages/desktop/src/webview-approval.ts`: drop `checkNodeGuiSupported()`
  from `describeWebviewEnvironment()` (+ doc comment stating the contract).
  Call sites at `showForBroker` and `runWebviewDemo` untouched.
- `tests/unit/desktop/webview-approval.test.ts`: regression test proving the
  reporter works while the GUI gate still rejects Node 22.

## Out of scope

- No change to the Node 24 GUI floor, `guiCapable()`, or any window path.
- No TASK-0141 AC closure (still blocked on interactive user acceptance).
- No CI workflow edits.

## Affected files

- `packages/desktop/src/webview-approval.ts`
- `tests/unit/desktop/webview-approval.test.ts`

## Required tests

- `pnpm vitest run tests/unit/desktop/webview-approval.test.ts`
- Node 22 proof via exact-head CI `verify` matrix (local host runs Node 26).

## Acceptance criteria

- [ ] AC-001 `describeWebviewEnvironment()` resolves on Node 22 (no GUI gate
      in the reporter); real window paths still gated on Node 24+.
- [ ] AC-002 Regression test green locally; Node 22 `verify` jobs green on
      exact-head CI.
- [x] AC-003 No other `checkNodeGuiSupported` call sites changed; lint/
      format/typecheck clean.
      Proof: grep shows only the definition + `showForBroker` + `runWebviewDemo`
      (both real-window paths); `pnpm lint` exit 0 (1 pre-existing warning
      in untouched `session-grants.ts`), `format:check` exit 0, `typecheck`
      exit 0, desktop `build` exit 0 on the final tree.

## Test steps

1. Reproduce by code reading (gate throws for major < 24; reporter called it
   unconditionally) + failing CI jobs `verify macos/ubuntu node-22`.
2. Apply fix, rebuild desktop, run focused suite.
3. Push; verify exact-head CI `verify ... node-22` jobs.

## Risks

- Over-removal (real window loses its gate) — mitigated by keeping both
  remaining call sites and the existing gate unit test untouched.
- Local host has no Node 22 — Node 22 proof delegated to CI matrix
  (stated, not faked).

## Rollback plan

Focused `git revert` of the TASK-0151 commit.

## Process note (Rule 9)

Task-first ordering was violated: the direct user order arrived with code
context in one message and the one-line fix + regression test were written
before this task file existed. No history is rewritten to hide it. The fix
is minimal, reviewed below, and all evidence is real command output.

## Completion notes

- Fix: removed the single `checkNodeGuiSupported();` line from
  `describeWebviewEnvironment()`; added contract comment. Remaining call
  sites: line ~857 (`showForBroker` window path) and ~1194
  (`runWebviewDemo`) — both real-window paths, intentionally kept.
- Regression test `reports the environment without GUI support (Node 22
  reporter contract)`: asserts the gate still throws for `"22.14.0"` while
  the reporter resolves and reports `process.versions.node`.
- Evidence: `pnpm vitest run tests/unit/desktop/webview-approval.test.ts`
  21/21 PASS (was 20; +1 new) on Node 26.14.0; `tsc -p
  packages/desktop` clean. Node 22 verdict: exact-head CI matrix.
- Related: TASK-0141 (blocked) owns the GUI surface; this task changes no
  GUI behavior.

## Archive closure (2026-12-22)

Maintainer-directed archive after check: this task was unfinished at archive time (see criteria above). Archived uncompleted to empty docs/tasks/active/ per maintainer instruction; record preserved verbatim. Reopen by moving back to active/ when resuming.

