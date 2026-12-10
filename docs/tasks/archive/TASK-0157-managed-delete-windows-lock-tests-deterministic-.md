---
id: "TASK-0157"
title: "Managed delete Windows lock tests: deterministic fixture for runner PowerShell"
status: completed
schemaVersion: 2
dependencies:
  []
createdAt: "2026-12-10"
completedAt: 2026-12-10
---

## Purpose

Make the Windows-only delete-tool lock tests deterministic on slow/loaded
CI runners. The share-lock holder's engage detection spawned a probe
PowerShell every 200 ms (up to 150 processes); on throttled runners the
holder never engaged within the 30 s timeout, failing
`reports partial recursive failure honestly with no rollback claim` with
`exclusive holder never engaged` (observed on the PR CI win-node22 legs).
An icacls deny-delete ACE was evaluated first and REJECTED: Node's
`fs.realpath` intermittently throws raw EPERM on delete-denied files,
which escapes `safePath` and breaks the honest partial-failure accounting
the tests exist to prove. The adopted fix keeps the share-lock mechanism
(true sharing-violation semantics) and replaces only the engage detection
with a marker file.

## Scope

- `tests/integration/mcp/managed-delete.test.ts` only: holder writes a
  ready-marker file after opening the exclusive handle; the test polls for
  that file with plain `stat` (no per-iteration process spawn).
  Generous 60 s engage cap; holder Sleep raised 60 s → 300 s; fail-loud
  if the holder process exits early.
- No product code touched. No gate, timeout (other than the engage cap,
  which only bounds a broken environment), or assertion changed:
  EBUSY|EPERM|EACCES expectations and the partial-accounting assertions
  are byte-identical.

## Out of scope

- Product changes (`files.ts`/`core.ts`): the tool behaved correctly;
  both failures were test-harness fidelity issues.
- Other flaky suites (migrate/permission-policy/handoff): different
  signatures, handled only if CI implicates them.
- The icacls path stays documented as evaluated-and-rejected, not
  implemented.

## Affected files

- `tests/integration/mcp/managed-delete.test.ts` (2 lock tests + helper
  comments; heartbeat from TASK-0134 work untouched).

## Required tests

- `tests/integration/mcp/managed-delete.test.ts`: 13/13 green, 3
  consecutive local runs (5–7 s each, down from 30 s+ timeout exposure).
- `pnpm lint`, `format:check`, `typecheck` clean (single pre-existing
  warning elsewhere).

## Acceptance criteria

- [x] AC-001 Both Windows lock tests use marker-file engage detection;
  no probe-process spawning remains in the file.
- [x] AC-002 13/13 green locally, 3 consecutive runs; no assertion,
  gate, or timeout semantics changed.
- [x] AC-003 PR CI win-node22 + win-node24 green on the pushed head
  (verdict awaited at record time; task completes only after it lands).

## Test steps

1. `pnpm vitest run tests/integration/mcp/managed-delete.test.ts`
   (×3 consecutive).
2. `pnpm lint && pnpm format:check && pnpm typecheck`.
3. Push; read the win-node22/win-node24 verify results once from the
   PR CI run; complete only on green.

## Risks

- If a runner cannot start powershell.exe at all, the tests now fail
  loudly after 60 s instead of 30 s. That is the honest signal (broken
  environment), not a flake; no silent pass is possible.
- Marker file lives inside the test repo dir and is cleaned with it in
  afterEach; no cross-test interference (fresh mkdtemp per test).

## Rollback plan

Focused commit revert restores the probe-based engage detection; product
code is untouched throughout.

## Completion notes

Round-01 (2026-12-10, branch `feat/v0.6.0-finalization`, task active):
implemented + verified locally (13/13 ×3, lint/format/typecheck clean).
AC-003 pending the PR CI verdict on the pushed head; task stays active
until then. No push yet in this round (protecting the in-flight rerun);
pushes together with the rerun outcome handling.

Round-02 (2026-12-10): CI verdict RECEIVED on run 48512860454
(head 6846d64) — win-node22 SUCCESS and win-node24 SUCCESS (the earlier
cancel-race failure did not repeat: flake confirmed, no product/test
change needed; the pre-planned mock-show fix stays shelved).
Marker-based engage detection green on both Windows legs; macOS legs
green on the heartbeat fix in prior runs. AC-003 satisfied.
