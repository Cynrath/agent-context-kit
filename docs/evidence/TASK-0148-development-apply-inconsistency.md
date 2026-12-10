# Updater development-Apply inconsistency (panel UI vs dispatch)

Date: 2026-12-09 (day precision only). Branch: `feat/v0.6.0-finalization`.
HEAD at check: `4c24a11`. Task context: TASK-0148 (active); guard owned by
TASK-0133 (pending). No status changed on TASK-0133; no code changed.

## Observed inconsistency

- UI layer (`packages/desktop/assets/panel/panel.js:1811-1821`):
  `$("pu-apply").disabled` includes `pu.channel === "development"` — Apply
  is unconditionally disabled on the development channel, regardless of
  candidate/CI state.
- Dispatch layer (`product-panel.ts:197-257`): `product-apply` /
  `product-apply-restart` DO serve the development channel via
  `stageDevelopmentCandidate` (fresh check + branch/commit identity match +
  exact-SHA CI gate, refuse on any NO-GO).
- TASK-0133 Round-08 notes claim the development apply guard was "removed
  by mechanism" and the final live checklist
  (`docs/evidence/TASK-0133-boot-20261209-final.md`, item 2) describes
  pressing Apply — but from the panel, that press is impossible on the
  development channel. The dispatch path is unreachable via UI.
- The existing unit suites (`product-update-panel` 9/9) test the dispatch
  seam, where development apply works — so the suite cannot see the UI
  block. Round-4's 45/45 PASS stands for the dispatch contract, not for
  end-to-end panel apply on development.

## Why nothing was changed

The guard is TASK-0133 scope (pending, user-gated live acceptance
outstanding). Unilaterally deleting the UI disable would force-enable a
safety control owned by another task; keeping a stale claim would mislead.
Per evidence rules, the inconsistency is recorded, not silently resolved.

## Resolution options (for TASK-0133 owner, not executed here)

- (a) Remove the panel.js development disable now that dispatch
  re-verifies exact SHA + CI at apply time, with panel-level tests and the
  live checklist; or
- (b) Keep the UI disable and correct the AC-005/checklist wording so no
  claim implies panel apply works on development.
- Either way, the `productCheckReason` / status-line reason display
  (TASK-0148 Round-10 evidence) stays: passive Apply must keep tracing to
  real state.

## Addendum (2026-12-10, TASK-0133 Round-09)

Resolved via option (a): the UI hard-disable was removed from
`syncProductControls` (`panel.js`), making dispatch re-verification the
single authority (`tests/unit/desktop/product-apply-guard.test.ts` 2/2,
mutation-checked against the old line). The status-line development
explanation is kept. No force-enable path was added: Apply still requires
a verified candidate or staged slot.
