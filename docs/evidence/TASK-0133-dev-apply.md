# TASK-0133 Development apply evidence (local, redacted)

Date: 2026-12-03. HEAD: working tree on `feat/unified-local-toolkit`
(parent `463c0ce`). Windows x64, Node 26, pnpm 11. No remote run claimed;
no production update performed; no user state mutated (isolated temp
state only).

## Change

- `packages/desktop/src/product-update/product-panel.ts`:
  `stageDevelopmentCandidate()` re-resolves the exact branch SHA + CI gate
  at apply time, verifies branch/commit identity, stages via the existing
  materialized `stageDevelopment`, and shares pending-activation +
  supervisor handoff + rollback with releases. Both `product-apply` and
  `product-apply-restart` use it; the old refusal strings are gone.
- Scheduler auto-staging still skips development (manual apply only).

## Tests

- `tests/unit/desktop/product-update-panel.test.ts`: 9/9 (2 new:
  green-check stages the exact SHA and returns the slot; red-check
  refuses with `Development apply refused` and never calls staging).
- `tests/integration/desktop/product-update-boot.test.ts`: 2/2 —
  real-process A→B→A boot + rollback and failed-B refusal on isolated
  state (owned temp dirs, detached fixtures, no checkout `node_modules`
  reliance in the boot path beyond the fixture payload).
- `pnpm typecheck` (desktop + root, strict): clean. Biome on touched
  files: clean.

## Remaining (not claimed)

- Final consolidated gate + exact-head remote CI read (once, after push).
- Single live user acceptance tour (TASK-0126 checklist item 7):
  panel shows honest NO-GO while no platform artifact is published; no
  live update/rollback attempted here.
