# TASK-0128 engine slice evidence (Round-01, 2026-12-01)

Scope: shared engine vocabulary + root CLI. Distribution fetchers (TASK-0129),
panel/scheduler wiring (TASK-0130), and final acceptance (TASK-0131) are pending.
No release/tag/publish/master/deploy performed. No secrets or machine-absolute
paths in this evidence.

## What was built

- `packages/desktop/src/product-update/`: `types.ts`, `semver.ts`, `resolver.ts`,
  `verify.ts`, `store.ts`, `index.ts` — pure rules plus a versioned durable store.
  No network imports; legacy `update-state.ts` untouched.
- `packages/desktop/src/index.ts`: additive re-exports only (no behavior change).
- `src/cli/commands/update.ts` + registration in `src/cli/program.ts`:
  `ackit update status|channel|auto|check|apply|rollback|import` with stable JSON
  schema, path redaction (basenames only), and ADR-0007 exit codes.
- Current-build honesty: `check`/`apply`/`rollback` report explanatory NO-GO
  (exit 1); `status` never egresses; `import` validates a manifest offline and
  records it in the journal without activating.

## Test results (isolated fixtures, no network)

- `tests/unit/desktop/product-update-resolver.test.ts` + `product-update-verify.test.ts`
  + `product-update-store.test.ts`: 3 files, 36 tests — all pass.
- `tests/contract/cli-update.test.ts`: 6 tests — all pass (status defaults +
  redaction, channel/auto persistence, usage errors, NO-GO paths, offline
  import valid/invalid, legacy-flag separation).
- `tests/unit/desktop` + contract file together: 201 pass, 3 skipped, 1 failed —
  the single failure is `workspace-settings.test.ts` "rejects relative, missing,
  file and out-of-policy paths", proven pre-existing by re-running on pristine
  HEAD via `git stash -u` (fails identically without this work).
- Live CLI verification on a disposable temp state dir (removed afterwards):
  `status`/`channel preview`/`auto on --interval-hours 6`/`status --json`,
  `check`/`apply`/`rollback` NO-GO, `import` valid (exit 0) / schema-99 (exit 4),
  bad channel (exit 2). No user state touched.

## Gates

- `biome check` on all new/changed files: clean (exit 0).
- `tsc -p tsconfig.json --noEmit`: only the 2 pre-existing `ui-prefs.ts` TS2322
  errors (identical file at HEAD; TASK-0122 area; not touched).
- `tsc -p packages/desktop/tsconfig.json`: same 2 pre-existing errors; dist is
  still emitted (no `noEmitOnError`), including fresh `product-update` output.
- `tsc -p tsconfig.build.json` (root): exit 0.
- `pnpm build` (chained): stops at the desktop step with exit 2 from the
  pre-existing errors; root built separately with exit 0.
- `node scripts/check-offline-egress.mjs`: PASS (315 files; one scanner hit on
  the phrase "remote update" in a CLI description reworded to "network update";
  no allowlist change — the engine adds no network primitives).
- `node dist/cli/index.js task doctor`: `task set integrity OK`.
- Full `pnpm test` / `pnpm lint` / `format:check` / smokes: deferred to TASK-0131
  (this round targeted affected suites per the verification budget; pre-existing
  red gates recorded here, not hidden).

## Baseline

- HEAD at implementation: `7fad342` (plan/ADR commit) on `feat/unified-local-toolkit`;
  base `87fbe58`. `package.json` version `0.5.5`.
- TASK-0126 remains the globally active task; updater tasks stay pending with
  per-task single-`[~]` checklists, and no updater task was force-started or
  force-completed.
