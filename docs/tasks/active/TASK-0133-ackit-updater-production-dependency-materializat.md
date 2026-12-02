---
id: "TASK-0133"
title: "ACKit updater production dependency materialization and real boot rollback acceptance"
status: pending
schemaVersion: 2
dependencies:
  - "TASK-0130"
createdAt: "2026-12-02"
completedAt: null
---

## Purpose

Make managed product slots independently bootable and prove it: materialize
the exact production dependency closure (transitive, version-pinned, no dev
packages, no symlinks, no absolute-path junctions) into staged slot payloads,
then prove A→B boot and B→A rollback with real resident processes on isolated
state — outside the checkout, with no access to the checkout's
`node_modules`. Until this task is complete, the Development apply guard in
`product-panel.ts` / `syncProductControls` stays in place (it is removed only
by real packaging + handoff/rollback regressions, never by review alone).

## Scope

- Design + implement the production dependency materializer for slot staging:
  explicit inputs (staged tree + lockfile), exact argv, bounded output,
  no network beyond the already-authorized frozen install, no shell, supply-
  chain policy (versions pinned by the repo lockfile; integrity recorded in
  the slot payload digest; provenance notes in the ADR addendum if needed).
- Wire the materializer into `stageDevelopment` (and `installManaged` where
  applicable) so staged slots contain: root CLI/MCP tree, Desktop broker
  tree, local-tools workspace tree, native helper prerequisites, and the
  materialized production `node_modules` — and nothing else (no `.git`, no
  dev dependencies, no state/credentials/tests/checkout residue).
- Real-process acceptance on isolated Windows state: stage A (current),
  boot B as a detached resident from the slot payload only (checkout
  `node_modules` renamed out of reach or provably unresolvable), prove
  health via the panel predicate, commit the pointer, then roll B→A with a
  real failed-B fixture (corrupt entry / missing dep) and prove the previous-
  good resident serves again. No mocks in the boot path; no access to the
  live user state, tunnel, or approvals.
- Update the Development guard removal: only when the above regressions pass
  on Windows (other platforms via exact-head CI runs) may the
  `product-panel.ts` / `syncProductControls` Development apply guard be
  removed.
- Docs/evidence: ADR-0039 addendum if the materializer changes the
  distribution contract; redacted evidence with exact HEAD, platform, and run
  references.

## Out of scope

- No push/merge to master, tag/release/publish, workflow dispatch, force-push,
  rebase, history rewrite, or old-repo deletion (separate explicit
  authorization required).
- No parallel updater rewrite; reuse the shared engine (controller/store/
  slots/handoff).
- No CI-gate bypass: a non-green exact-SHA Development candidate still refuses
  staging; this task fixes real failures instead.
- No live user-state mutation in tests (isolated fixtures only); no real
  tunnel disconnect/reconnect games.

## Dependencies

- "TASK-0130" (supervision/handoff mechanism this materializer plugs into).

## Affected files / expected areas

- `packages/desktop/src/product-update/` (new materializer module + staging
  wiring; `install.ts` allowlist stays first-party-only until the
  materializer lands)
- `packages/desktop/src/lifecycle.ts` (only if handoff needs entry-shape
  changes; supervisor logic itself is done)
- `tests/unit/desktop/product-update-*` (materializer unit matrix: version
  pinning, symlink/junction refusal, traversal/oversize bounds, digest
  identity, idempotency)
- `tests/integration/desktop/*` (real boot/rollback acceptance on isolated
  state; new file, no user state)
- `docs/decisions/ADR-0039-unified-product-updater.md` (addendum only if the
  contract changes)
- `docs/evidence/TASK-0133*` (redacted evidence, counts, HEAD, platform)
- `docs/tasks/active/TASK-0133*` (this file: evidence + GO/NO-GO)

## Acceptance criteria

- [ ] AC-001 Materializer produces a symlink-free production closure pinned
      by the lockfile; version drift, traversal, absolute links, oversize,
      and dev-package leakage all fail closed with tests.
- [ ] AC-002 Staged development slot boots a real detached resident with the
      checkout `node_modules` unavailable; panel predicate proves health;
      pointer commits only after health (existing mechanism, now with a
      bootable payload).
- [ ] AC-003 Failed-B fixture (corrupt entry / missing dep) boots nothing;
      supervisor stops the failed child (owned pid only) and the previous-
      good resident serves again with the pointer restored.
- [ ] AC-004 Full gates green on the final HEAD (`lint`, `format:check`,
      `typecheck`, `build`, `test`, smokes, `doctor`, `task doctor`,
      `scan --ci`, `diff --check`); exact-head CI state reported honestly.
- [ ] AC-005 Development apply guard removed only with AC-001–AC-004
      evidence linked; live user acceptance checklist (single, short)
      provided, not repeated.

## Test steps

1. Materializer unit matrix with fixture trees (no network): pinning,
   link/traversal/oversize refusal, digest identity, idempotent re-run.
2. Real boot/rollback acceptance on isolated Windows state as described in
   Scope; record durations, exit codes, exact HEAD + platform.
3. Full gates per AGENTS.md on the final HEAD; file redacted evidence;
   `task doctor` clean.

## Security considerations

- No secrets or machine-absolute paths in tracked evidence/commits.
- Exact argv, no shell; bounded outputs/deadlines; no inherited tunnel or
  approval secrets into staged environments.
- Supply-chain: lockfile-pinned versions only; payload digest recorded and
  re-verified (drift detection); never execute a candidate that fails
  verification.
- Rollback boots only the owned previous-good slot; arbitrary pids/paths
  are never signaled or launched.

## Risks

- pnpm/npm layout differences across OS/arch (junctions on Windows) →
  materializer must refuse non-regular entries and be proven on Windows
  plus exact-head CI for other platforms.
- Long real-process tests flaking under load → bounded waits, owned state,
  single consolidated run + affected-only reruns.
- Premature guard removal under time pressure → AC-005 blocks it without
  linked evidence.

## Rollback plan

Focused `git revert` of TASK-0133 commits (newest-first). No user state is
migrated by this task; the Development guard stays until acceptance, so
reverting restores the current safe behavior.

## Completion notes

Placeholder — work not started. Mechanism prerequisites landed 2026-12-02
(slots commit-after-health reorder, `.git` exclusion, first-party payload
completeness, supervisor handoff with auto-rollback, real-process
restartIntoSlot proof); see TASK-0128/TASK-0130/TASK-0131 Round-04 notes.
