---
id: "TASK-0140"
title: "Security audit run-1 remediation for six needs-validation leads"
status: pending
schemaVersion: 2
dependencies:
  []
createdAt: "2026-12-03"
completedAt: null
---


## Purpose

Remediate the six `needs_validation` leads from security-audit run-1
(`~/security-audit-skill/agent-context-kit/run-1`, commit fbd006f) with the
smallest source change that enforces each invariant. No lead was confirmed;
each fix is defense-in-depth that must preserve existing contracts and
compatibility (unconfigured repos keep current behavior unless a boundary
explicitly requires otherwise).

## Scope

- [~] Fix 1 — scan-cache trust: validate cached entries on hit (engine version
  + config/policy digests match caller values, FindingSchema-parse every
  cached finding). Files: `src/core/cache/cache.ts`,
  `src/core/scanner/pipeline.ts`, new/updated unit tests.
- [ ] Fix 2 — rule-pack `npm:`/`pkg:`/`node_modules/` subPath escape:
  enforce inside-package containment (lexical + realpath) in
  `resolvePackagePath`, mirroring the local branch. Files:
  `src/core/policy/packs/load.ts`, tests.
- [ ] Fix 3 — context-pack traversal limits: forward `BuildPackOptions.limits`
  to `collectScanTargets` in `buildContextPack`; wire configured limits from
  CLI/MCP callers where trivial. Files: `src/core/context/pack.ts`
  (+ callers `src/cli/commands/pack.ts`, `src/mcp/project-tools.ts` if
  trivial), tests.
- [ ] Fix 4 — dashboard/report loopback POST: Host/Origin allowlist check on
  `POST /api/refresh` (reject cross-host form/DNS-rebinding POSTs); document
  that `--allow-nonlocal` serves findings without authentication. Files:
  `src/core/dashboard/server.ts`, `docs/` note, tests.
- [ ] Fix 5 — task `--force` tier2 config drop: thread global `--config`
  through `registerTaskCommands` bases into `checkForceCompletionTier`, and
  add `configPath` to `enforceAckitBoundary` (policy-boundary) with call-site
  plumbing. Keep existing evaluate/enforce semantics (no compat change for
  unconfigured repos). Files: `src/cli/commands/task.ts`,
  `src/cli/commands/policy-boundary.ts` (+ its call sites), tests.
- [ ] Fix 6 — verdict ID reuse: derive next ID from max numeric ID + 1 (mirror
  `CheckpointStore.nextId`) and write exclusively with bounded retry.
  Files: `src/core/verification/store.ts`, tests.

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

- [ ] Each fix has a focused regression test that fails before and passes
  after (record file + test name + pass counts).
- [ ] `pnpm typecheck`, `pnpm lint`, `pnpm build` green.
- [ ] Full `pnpm test` green (or failures triaged as pre-existing with proof).
- [ ] `node dist/cli/index.js doctor` and `node dist/cli/index.js scan --ci`
  reviewed (no new High/Critical; findings disposition recorded).
- [ ] `git diff --check` clean; commit is a focused Conventional Commit.
- [ ] Completion notes record per-fix evidence and any deviations.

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
- `resolvePackagePath` is sync; adding a realpath check makes it async —
  ripples to callers. Mitigation: check call graph first; keep the lexical
  check sync if async proves invasive, record decision.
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

(placeholder)
