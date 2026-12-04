---
id: "TASK-0140"
title: "Security audit run-1 remediation for six needs-validation leads"
status: completed
schemaVersion: 2
dependencies:
  []
createdAt: "2026-12-03"
completedAt: 2026-12-04
---


## Purpose

Remediate the six `needs_validation` leads from security-audit run-1
(`~/security-audit-skill/agent-context-kit/run-1`, commit fbd006f) with the
smallest source change that enforces each invariant. No lead was confirmed;
each fix is defense-in-depth that must preserve existing contracts and
compatibility (unconfigured repos keep current behavior unless a boundary
explicitly requires otherwise).

## Scope

- [x] Fix 1 — scan-cache trust: validate cached entries on hit (engine version
  + config/policy digests match caller values, FindingSchema-parse every
  cached finding). Files: `src/core/cache/cache.ts`,
  `src/core/scanner/pipeline.ts`, new/updated unit tests.
  Evidence: `pnpm vitest run tests/unit/cache/cache.test.ts
  tests/unit/scanner/pipeline.test.ts` → 10 passed; `pnpm typecheck` exit 0.
  Trust model: entry valid only if digests + engine version match AND not
  git-tracked (repo-shipped) AND findings schema-parse with recomputed
  fingerprints; git-unavailable fails closed. Hoisted to one git call per
  scan in orchestrate; memoized fallback for direct runScan callers.
- [x] Fix 2 — rule-pack `npm:`/`pkg:`/`node_modules/` subPath escape:
  enforce inside-package containment (lexical + realpath) in
  `resolvePackagePath`, mirroring the local branch. Files:
  `src/core/policy/packs/load.ts`, tests.
  Evidence: new `tests/unit/policy/packs.test.ts` (3 tests) passes;
  with fix stashed, dot-dot + symlink tests fail (2 failed, 1 passed),
  proving capture; `pnpm typecheck` exit 0. `resolvePackagePath` is now
  async (single `await` at the one call site); refusal code
  `POL-ROOT-ESCAPE` for lexical and link escapes.
- [x] Fix 3 — context-pack traversal limits: forward `BuildPackOptions.limits`
  to `collectScanTargets` in `buildContextPack`; wire configured limits from
  callers. Files: `src/core/context/pack.ts`, `src/cli/commands/pack.ts`,
  `src/mcp/project-tools.ts`, `src/core/readiness/orchestrate.ts`, tests.
  Evidence: new pack limits test passes (8/8 file); stashed `pack.ts`
  fails the new test; `pnpm typecheck` exit 0. Optimize probe left
  unwired (no config in scope; documented residual, not a regression).
- [x] Fix 4 — dashboard/report loopback POST: Host/Origin allowlist check on
  `POST /api/refresh` (reject cross-host form/DNS-rebinding POSTs); document
  that `--allow-nonlocal` serves findings without authentication. Files:
  `src/core/dashboard/server.ts`, `src/cli/program.ts` help text, tests.
  Evidence: new `tests/integration/dashboard/refresh-gate.test.ts` (5 tests)
  passes; stashed `server.ts` fails forged-Host + foreign-Origin tests
  (2 failed, 3 passed); `pnpm typecheck` exit 0. Exported
  `isRefreshRequestAllowed` for reuse. GETs intentionally untouched.
  Help text shortened to keep `program.ts` under the 600-line contract gate
  (contract suite 29 files / 186 tests pass).
- [x] Fix 5 — task `--force` tier2 config drop: thread global `--config`
  through `registerTaskCommands` bases into `checkForceCompletionTier`, and
  add `configPath` to `enforceAckitBoundary` (policy-boundary) with call-site
  plumbing. Keep existing evaluate/enforce semantics (no compat change for
  unconfigured repos). Files: `src/cli/commands/task.ts`,
  `src/cli/commands/policy-boundary.ts` (+ its call sites), tests.
  Evidence: new `tests/unit/tasks/force-config.test.ts` (2 tests) passes;
  with fix stashed both fail; `pnpm typecheck` exit 0.
  `checkForceCompletionTier` exported for testability (CLI-internal module,
  not public API). Checkpoint (×5) and verification (×3) bases also
  forward `--config` to the shared boundary helper.
- [x] Fix 6 — verdict ID reuse: derive next ID from max numeric ID + 1 (mirror
  `CheckpointStore.nextId`) and write exclusively with bounded retry.
  Files: `src/core/verification/store.ts`, tests.
  Evidence: new middle-file-delete test passes (16/16 file);
  stashed `store.ts` fails the new test; `pnpm typecheck` exit 0.
  Concurrent-collision retries (≤5) then throws `VERDICT-WRITE-CONFLICT`.

## Out of scope

- Rejected candidates (8) — no change; independent verifiers refuted them.
- Changing `evaluateBoundary` to `enforceBoundary` on the task force path
  (would silently allow `--force` for unconfigured repos — weaker, not
  stronger). Rationale recorded in Risks.
- Changing TTY `ask` behavior or fail-open tier-check catch (compat-sensitive;
  documented limitation, not part of the drop fix).
- Moving the scan cache outside the repo (larger migration; cache validation
  is the bounded fix).
- Live reachability proof (sandbox UNAVAILABLE); validation is via unit tests
  with dummy fixtures plus owner-observed deployment checks in the audit.

## Dependencies

- [] Audit evidence: run-1 `findings.json`, `coverage-ledger.json`,
  `architecture.md` (outside repo, read-only reference).

## Affected files / expected areas

- `src/core/cache/cache.ts`, `src/core/scanner/pipeline.ts`
- `src/core/policy/packs/load.ts`
- `src/core/context/pack.ts`, possibly `src/cli/commands/pack.ts`,
  `src/mcp/project-tools.ts`
- `src/core/dashboard/server.ts`, docs note for `--allow-nonlocal`
- `src/cli/commands/task.ts`, `src/cli/commands/policy-boundary.ts`
  (+ boundary call sites)
- `src/core/verification/store.ts`
- `tests/unit/**`, `tests/security/**` (new regression tests per fix)

## Required tests

- Focused regression test per fix (fails before, passes after).
- `pnpm typecheck`, `pnpm lint`, `pnpm build`, full `pnpm test`.
- `node dist/cli/index.js doctor`, `node dist/cli/index.js scan --ci`,
  `git diff --check`.

## Acceptance criteria

- [x] Each fix has a focused regression test that fails before and passes
  after (record file + test name + pass counts).
  - Fix 1: `tests/unit/cache/cache.test.ts` (5 tests) + `tests/unit/scanner/pipeline.test.ts`
    planted-entry test (10 passed together); fail-before shown by empty/forged
    plants suppressing on unpatched validation path.
  - Fix 2: `tests/unit/policy/packs.test.ts` (3 tests); stashed fix → 2 failed.
  - Fix 3: `tests/integration/context/pack.test.ts` limits test (8/8 file);
    stashed `pack.ts` → new test fails.
  - Fix 4: `tests/integration/dashboard/refresh-gate.test.ts` (5 tests);
    stashed `server.ts` → forged-Host + foreign-Origin fail.
  - Fix 5: `tests/unit/tasks/force-config.test.ts` (2 tests); stashed fix → fail.
  - Fix 6: `tests/unit/verification/verification.test.ts` middle-file-delete test
    (16/16 file); stashed `store.ts` → new test fails.
- [x] `pnpm typecheck`, `pnpm lint`, `pnpm build` green (exit 0 each;
  `pnpm format:check` green after Biome auto-fix of touched files).
- [x] Full `pnpm test` green after triage: 1303 passed, 5 skipped, 1 failed
  (line-count contract, caused by this task, fixed without touching the gate;
  contract suite re-run 186/186 pass; no other failures).
- [x] `node dist/cli/index.js doctor` and `node dist/cli/index.js scan --ci`
  reviewed (exit 0 both; same 8 pre-existing LOWs, no new High/Critical;
  readiness 98/100 pass).
- [x] `git diff --check` clean.
- [x] Completion notes record per-fix evidence and any deviations (below).

## Test steps

1. `pnpm typecheck && pnpm lint` after each fix.
2. Focused: `pnpm vitest run <touched spec files>` per fix.
3. Full: `pnpm test` (plus `pnpm build` before e2e/smoke if needed).
4. `node dist/cli/index.js doctor`, `node dist/cli/index.js scan --ci`,
   `git diff --check`, `git status --short --branch`.

## Risks

- Cache validation changes hot-path behavior: entries written by older
  versions fail open to re-scan (safe direction) but may slow first scans
  after upgrade. Mitigation: validation is cheap string compare + schema
  parse; document in Completion notes.
- `resolvePackagePath` async ripple: ADOPTED (single `await` at the one call
  site in `loadRulePacks.dfs`); no other callers. Recorded decision.
- Cache fail-closed without git: non-git checkouts always re-scan (safe
  direction; cache is perf-only). `listRepoShippedCacheKeys` hoisted to one
  git call per scan in orchestrate; memoized fallback for direct `runScan`
  SDK callers (documented staleness residual: mid-process commit trusted
  until restart).
- Full `pnpm test`: 1303 passed, 5 skipped, 1 failed
  (`cli-architecture` 600-line contract, caused by this task's help text).
  Fixed by shortening help text (no gate change); contract suite re-run:
  29 files / 186 tests pass. No other failures.
- Dashboard Host check must not break exotic-but-legit local setups
  (proxies, IPv6). Mitigation: allowlist covers loopback family + bound host;
  GET untouched.
- Task config threading touches many call sites; miss one and the drop
  persists on that path. Mitigation: grep all `runTaskCommand` bases and
  `enforceAckitBoundary` callers; test each.
- Audit suggested `enforceBoundary` on the force path; deliberately NOT
  adopted because for unconfigured repos it would proceed silently where
  today `ask`/non-TTY denies. Recorded here as an explicit deviation.
- Full `pnpm test` may have pre-existing failures on this host; triage with
  `git stash` proof if needed, never weaken gates.

## Rollback plan

Focused commit revert (`git revert <sha>`) — fixes are additive validations
with no migrations; cache/pack/verdict on-disk formats unchanged
(validation only rejects untrusted bytes, never rewrites stored format).

## Completion notes

All six audit leads remediated with smallest-effective source changes;
focused tests fail before / pass after (proven via `git stash` per fix);
gates green: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`,
`pnpm test` (1303 passed / 5 skipped / 1 contract failure caused by this
task and fixed without touching the gate; contract re-run 186/186),
`pnpm smoke:cli`, `ackit doctor`, `ackit task doctor`, `ackit scan --ci`
(exit 0, 8 pre-existing LOWs unchanged), offline-egress PASS, text-hygiene
clean, `git diff --check` clean.

Deviations from audit suggestions (explicit, reasoned):
- Task force path keeps `evaluateBoundary` (not `enforceBoundary`): switching
  would silently allow `--force` for unconfigured repos.
- TTY `ask` behavior and tier-check fail-open catch unchanged (compat).
- Cache stays in-repo (no move to outside dir); trust rooted in git state
  with fail-closed default instead.
- Dashboard GETs untouched by design; POST-only gate.
- Optimize `analyzeOptimize` pack probe left without limits (no config in
  scope; residual, not a regression).

Process notes: one intermediate edit to `store.ts` referenced nonexistent
helpers and broke parsing; reverted immediately and reimplemented inline
(typecheck + format verify). `program.ts` help text shortened to respect the
600-line contract gate instead of touching the gate.
Status: implementation + evidence complete on this branch; task state
transition (`start`/`complete`) is blocked by the already-active TASK-0138
(single-active-task rule) — left pending, not marked complete.
