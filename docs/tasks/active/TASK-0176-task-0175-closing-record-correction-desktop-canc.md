---
id: "TASK-0176"
title: "TASK-0175 closing-record correction, desktop cancel race, macOS package-smoke classification, final SHA CI verdict"
status: pending
schemaVersion: 2
dependencies: []
createdAt: "2026-12-28"
completedAt: null
---

## Purpose

Correct the TASK-0175 closing record, root-cause the recurring desktop
cancel test failure, classify the macOS package-smoke failures per
attempt, and produce a final-head CI verdict. No other scope.

Background (verified this session): TASK-0175's AC-009 evidence and
completion notes cited TASK-0174 CI runs (`8405456`/`52118685956`,
`bcb96de`/`52124467107`) — invalid proof for TASK-0175 commits. The
TASK-0175 line's actual CI: product change `3cde672`, evaluator tests
`e0ccb4c` under run `52140484065` (failure: macOS/Node22 desktop test +
runner timeouts), task close `ac11c78` under run `52144657885`
(failure incl. a self-inflicted CHANGELOG literal finding), changelog
fix `3c48ec8` under run `52146667374` (attempts 1–3 failure, attempt 4
success — all checks bound to that SHA green at attempt 4, verified
via `gh pr checks` and run conclusion). The TASK-0175 MERGE verdict
rested partly on the wrong-head CI record and is explicitly
superseded by this task's final verdict.

## Scope

1. **Closing-record correction.** This task is the correction record:
   it names the wrong references, invalidates them and the dependent
   MERGE verdict, and records correct per-SHA CI facts. The TASK-0175
   archive and its registry are NOT edited (no deletion, no history
   rewrite). The persistent task-0175 local report is corrected so it
   no longer presents the wrong verdict as current (append correction
   section; original text preserved). No SHA's pass is carried to
   another SHA; evidence types/refs match reality.
2. **Desktop cancel race.** `native-single-popup.test.ts` legacy-bridge
   scenario failed on macOS/Node22 and Windows/Node22 (expected
   `deny`, got `once` at line 275), then passed on rerun. Determine
   order from code: request → pending result → cancel → mock decision.
   Distinguish decision-finalized-before-cancel (legitimate) from
   grant-after-cancel (defect). Verify both orders deterministically;
   replace fixed waits with explicit synchronization. If the product
   contract is broken, narrowest source fix + regression test. No
   expectation loosening, no skips, no sleep-based masking, no
   permission-semantics changes.
3. **macOS package-smoke classification.** For run `52146667374`
   (and predecessor attempts where relevant): per-attempt runner
   assignment, start times, job steps, annotations, logs. Classify
   each failure as runner-not-acquired vs install failure vs real
   package-test failure. Fix product defects at root if real; if
   infrastructure, do not weaken the workflow and do not rerun
   blindly — if GitHub-side runner blockage persists, report BLOCKED
   with exact job IDs and evidence.
4. **Final SHA verdict.** After final push, verify PR head SHA and
   every required check bound to that SHA (shell exit 0 ≠ run
   success). Write the outcome into the persistent local report
   AFTER the push (never pre-recorded, no commit loop to chase it).
   Decision rule: any required job failed/pending/unverifiable →
   BEKLET; all green on same HEAD + cancel behaviour verified →
   BİRLEŞTİRİLEBİLİR. Nested package.json policy and real-agent
   cost experiment stay separate items.

## Out of scope

- Reopening scanner/pack/benchmark/evidence work from TASK-0173–0175
  beyond preserving their tests. No merge/publish/tag/version change.
- Weakening workflows, skipping checks, force-push, dispatch.
- Editing archived TASK-0175 evidence or rewriting history.

## Dependencies

- TASK-0175 (archived) commits `00b7935..3c48ec8`; PR #54 head
  `3c48ec8` at creation (verify before every push).

## Affected files

- `packages/desktop/src/broker.ts` (only if the race is a product
  defect) + desktop tests
- `docs/tasks/active/TASK-0176-*.md` (this task); persistent local
  report correction under the task-0175 evidence directory
- CHANGELOG.md only if product behaviour changes

## Required tests

- Deterministic cancel-order tests (both orders) failing-before/
  passing-after if product code changes.
- Affected suites + full repo gates on final code HEAD; exact-head
  CI after final push.

## Acceptance criteria

- [ ] AC-001: TASK-0176 created via CLI, planned, started, verified
      active; wrong TASK-0175 CI refs (`8405456`/`52118685956`,
      `bcb96de`/`52124467107`) and dependent MERGE verdict explicitly
      invalidated in this record; archive untouched; persistent
      task-0175 report corrected with superseding section.
- [ ] AC-002: Cancel race root-caused from code+deterministic tests:
      decision-before-cancel vs grant-after-cancel distinguished;
      product defect (if any) fixed narrowly with regression tests
      failing before/passing after; test synchronization explicit
      (no fixed-wait masking); expectations never loosened.
- [ ] AC-003: macOS package-smoke failures classified per attempt
      (runner assignment/start/steps/annotations/logs) for run
      `52146667374`; infra vs install vs real failure separated with
      job IDs; product defect fixed at root if real, else BLOCKED
      recorded with evidence and workflow untouched.
- [ ] AC-004: Final PR head SHA verified; every required check's
      conclusion bound to that SHA (run/attempt named); outcome
      written to persistent report after the push; verdict follows
      the rule (BEKLET if any required job failed/pending/
      unverifiable, else BİRLEŞTİRİLEBİLİR only with AC-002 verified).
- [ ] AC-005: Gates green on final code HEAD (or pre-existing/infra
      failures distinguished with evidence); per-AC evidence recorded
      as work finished; Turkish short report delivered (final SHA,
      CI identity, required checks, cancel root cause, correction,
      single verdict); no merge performed.

## Test steps

1. Verify branch/HEAD/PR/status; read TASK-0175 record + persistent
   report; create+plan+start this task; commit plan.
2. Desktop: trace request/result/cancel/decide order in code;
   deterministic interleaving tests (both orders); fix if product
   defect; repeated + in-suite runs.
3. macOS package-smoke: per-attempt GitHub evidence analysis.
4. Correction sections (this task notes + persistent report);
   gates; focused commits + push; final-head CI verification;
   persistent outcome append; evidence per AC; complete+archive.

## Security considerations

Cancel semantics are fail-closed security surface: a grant after
cancel would be a security defect; fixes must preserve
first-terminal-decision-wins and audit behavior. No permission
changes beyond restoring the documented contract.

## Risks

- Deterministic interleaving may be hard to force without hooks;
  fallback: statistical concurrent-runner evidence + code-order proof.
- macOS capacity may keep jobs queued; record BLOCKED honestly
  instead of looping reruns.

## Rollback plan

Per-fix commits revert independently. Correction records are
append-only; TEMP fixtures disposable.
