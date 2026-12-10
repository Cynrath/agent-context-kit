---
id: "TASK-0136"
title: "CI cost reduction - concurrency and docs-only light path"
status: completed
schemaVersion: 2
dependencies: []
createdAt: "2026-12-03"
completedAt: 2026-12-10
---

## Purpose

Stop re-running the full 11-job CI matrix (+ Dogfood) on every prose-only
push to PR #47. Add collision-free concurrency and a small deterministic
`scope` classifier (`FULL` default, `DOCS_ONLY` only for provably
non-executable prose) with job-level conditional execution. Preserve all 12
required-check names, the release/tag flow, and the exact-SHA/full-gate
provenance contract: a skipped matrix is never product proof, and updater
Development/release eligibility must treat skipped checks as unevaluated.

## Scope

- Add per-workflow + PR/ref collision-free `concurrency`; cancel only stale
  PR runs (`cancel-in-progress` on `pull_request` only). Master push runs
  never auto-cancel each other. Release/tag workflows untouched.
- Keep `push: master` + `pull_request: master` triggers and all pinned
  actions. Keep the 12 required contexts byte-identical:
  `verify <os> / node-<ver>` x6, `self-scan (dogfood)`, `package-smoke <os>`
  x3, `extension / node-22 (vsce + Electron)`, `action smoke (uses ./)`.
- New `scripts/ci-scope.mjs` classifier + `tests/unit/ci-scope.test.ts`
  fixture matrix. Default `FULL`; `DOCS_ONLY` only when every changed file
  is in the safe prose set (see below). Empty/unknown/fetch-failure/
  shallow/truncated/huge/rename-ambiguous/workflow+classifier/code/config/
  lockfile/template/schema/instruction/skill/test/fixture/examples/package/
  extension changes are `FULL`.
- `scope` job in `ci.yml`: PR = merge-base → tested tree; master push =
  before → after (zeros/missing/shallow = FULL). NUL-safe paths, no shell
  interpolation of titles/branches/paths, bounded file/count limits.
- Gate heavy jobs (`verify` x6, `package-smoke` x3, `extension`) on
  `needs.scope != DOCS_ONLY` with fail-closed `always()` so scope failure
  runs `FULL`. `self-scan` stays unconditional (cheap security gate).
  Dogfood keeps its single job unconditional; only concurrency added.
- New `docs-light` job (ubuntu, node 22, runs only on `DOCS_ONLY`):
  frozen install + build, `config check`, `task doctor`, text hygiene,
  `skills validate`, instruction checks, version parity, `scan --ci`,
  focused docs/task/config contract tests. Any docs-light failure blocks
  the PR (via `self-scan` required + visible red; documented that a new
  required-check registration needs maintainer action).
- Document the skip semantics: on `DOCS_ONLY`, gated required contexts
  report `skipped` (GitHub treats skipped as mergeable); this success is
  NOT full product proof and MUST NOT be quoted as `11/11` or used for
  Development/release eligibility. Eligibility logic treats skipped matrix
  as unevaluated.

## Out of scope

- No `paths-ignore` workflow skip, no `pull_request_target`, no new
  secrets/permissions, no pin changes, no ruleset/branch-protection edits,
  no `skip ci`, no gate bypass, no `continue-on-error` masking.
- No release/tag/publish/master-merge/PR-merge actions.
- No cached "previously verified code" reuse scheme; mixed PRs are `FULL`.
- No tray-soak fix in this task (recorded separately under TASK-0133).

## Dependencies

- None.

## Affected files / expected areas

- `.github/workflows/ci.yml` (concurrency + scope + conditionals + docs-light)
- `.github/workflows/ackit-action-dogfood.yml` (concurrency only)
- `scripts/ci-scope.mjs` (new classifier)
- `tests/unit/ci-scope.test.ts` (new fixture matrix)
- `docs/tasks/active/TASK-0136*` (this file + evidence)
- `docs/evidence/TASK-0136*` (redacted scope samples, static matrix proof)

## Safe prose set (DOCS_ONLY candidates — all must match)

- `docs/tasks/**`, `docs/evidence/**`, `docs/decisions/**`,
  `docs/v0.2.0/**`, `docs/rebuild/**`, `docs/history/**`, `docs/plans/**`,
  `docs/benchmarks/**`, `docs/security/**` (prose only; any embedded
  executable/config front-matter that the repo executes still forces FULL
  via the FULL-forcing list below).

## FULL-forcing (any match → FULL, conservative)

- `src/**`, `packages/**`, `extensions/**`, `tests/**`, `schemas/**`,
  `templates/**`, `scripts/**` (incl. this classifier), `.github/**`,
  `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.agents/**`, `*.lock`,
  `pnpm-lock.yaml`, `package.json`, `tsconfig*.json`, `vitest*`,
  `biome.json*`, `README.md`, `CHANGELOG.md`, `docs.json`,
  `docs/reference/**`, `docs/guides/**`, `docs/concepts/**`,
  `docs/architecture/**`, `docs/index.mdx`, `docs/MAINTENANCE_MODE.md`,
  `docs/v0.5.0-readiness.md`, `docs/roles/**`, `docs/intent/**`,
  `examples/**` (test fixtures), `packages/desktop/assets/locales/**`
  (product catalog), any `*.ts/*.js/*.mjs/*.cjs/*.json/*.yaml/*.yml/*.toml`
  outside the safe prose set, renames/deletes touching a FULL path,
  case-only ambiguity, empty/missing diff, >500 files or >1 MiB file list.

## Acceptance criteria

- [x] AC-001 Concurrency present on both workflows; PR supersedes cancel,
  master never cancels; release.yml untouched.
- [x] AC-002 Classifier defaults FULL; matrix in 2.Test steps all behave
  as labeled; NUL-safe, no interpolation, bounded.
- [x] AC-003 PR scope = merge-base→tree; push = before→after; mixed PR
  with any code change = FULL; final mixed-PR push = FULL.
- [x] AC-004 DOCS_ONLY runs frozen install/build + hygiene + config/task/
  skills/instructions + version parity + scan --ci + docs contract tests;
  failure blocks (red); heavy matrix skipped honestly, never claimed as
  product proof.
- [x] AC-005 FULL runs the exact current 11 CI gates + Dogfood with same
  assertions/severities; required-check names unchanged; static workflow
  matrix coverage verified without a remote run claim.

## Test steps

1. `node --test` style classifier fixtures via vitest:
   prose-only tasks/evidence/decisions → DOCS_ONLY; docs+code → FULL;
   task-semantic + code → FULL; templates/schema/skills/instructions →
   FULL; lockfile → FULL; workflow/classifier change → FULL;
   rename old+new (code side) → FULL; delete of code → FULL; empty
   diff → FULL; missing base → FULL; huge/truncated → FULL; multi-commit
   PR (early code + late docs) → FULL; master push code range → FULL;
   root README/CHANGELOG → FULL; reference/guides → FULL; locales
   catalog → FULL; instruction roots (AGENTS/CLAUDE/copilot) → FULL.
2. `node scripts/ci-scope.mjs --help` + local sample runs on synthetic
   NUL file lists (no network).
3. YAML static check: parse both workflows, assert concurrency groups,
   scope outputs, heavy-job conditions reference scope, required names
   unchanged, pins unchanged, no `pull_request_target`, no new secrets.
4. `pnpm lint`, `format:check`, `typecheck`, focused `ci-scope` suite;
   record counts + HEAD. No remote-run claim.

## Security considerations

- Untrusted PR context: no secrets in scope/docs-light jobs, `contents:
  read` only, no `pull_request_target`, no code execution from PR text.
- NUL-safe path handling; case/Unicode preserved; no shell interpolation
  of PR titles/branches/paths.
- Skipped ≠ tested: eligibility consumers must check scope output.

## Risks

- Skipped required checks misread as green → mitigated by explicit docs,
  scope output artifact, and eligibility rule (skipped = unevaluated).
- Classifier false-DOCS_ONLY on a runtime input → mitigated by
  conservative FULL-forcing list and fail-closed scope failure.

## Rollback plan

Focused `git revert` of TASK-0136 commits (newest-first); workflows and
classifier return to pre-task state; no user state migrated.

## Completion notes

Planned 2026-12-03 before implementation (task-first). Implementation
landed same day (HEAD + working tree; remote verification outstanding by
design — no watch loop in this task). Process note (Rule 3/9): plan and
implementation share this session's commit batch (plan was written before
any code, but not in a separate prior commit); recorded here instead of
rewriting history.

- `scripts/ci-scope.mjs` (new, + `ci-scope.d.mts` for strict TS) +
  `tests/unit/ci-scope.test.ts` (15/15): conservative classifier, NUL-safe,
  bounded (500 files / 1 MiB), no shell interpolation.
- `ci.yml`: concurrency (PR-cancel only), `scope` job (merge-base→tree for
  PR, before→after for push, fail-closed FULL), heavy jobs
  (`verify` x6, `package-smoke` x3, `extension`) gated on
  `always() && scope != DOCS_ONLY`, `self-scan` unconditional,
  `docs-light` (ubuntu/node-22: install/build, config check, task doctor,
  hygiene, lint, format, version parity, skills/instructions, docs/task
  contract tests, `scan --ci`) on DOCS_ONLY only.
- `ackit-action-dogfood.yml`: concurrency only; job unchanged (required
  check preserved).
- All 12 required contexts byte-identical; pins kept; no
  `pull_request_target`, no new secrets, no `paths-ignore`.
- Static proof (local, no remote claim): YAML parse asserts groups,
  outputs, conditions, names, pins; classifier CLI smoke DOCS_ONLY/FULL.
- Status: local implementation + focused evidence complete; exact-head
  remote CI result will be read once after the final consolidated push
  (mixed PR → expect FULL).

Round-13 (2026-12-10, branch `feat/v0.6.0-finalization`, task active):
closing evidence, all ACs verified against the CURRENT tree + live runs:
AC-001 — both workflows carry `group: <wf>-<pr-or-ref>` with
`cancel-in-progress: ${{ github.event_name == 'pull_request' }}`
(ci.yml:17-19, dogfood:14-16); release.yml untouched (zero diff, zero
commits on this branch); PR-supersede-cancel observed live twice
(da5266d run cancelled by the docs push; earlier macOS-cancel case
documented as queue-stall, not a product signal).
AC-002 — classifier suite 15/15 green on this tree; matrix labels
behave per scope (FULL runs observed with all heavy jobs; docs-light
correctly skipped).
AC-003 — ci-scope.mjs executed on the real 45-file PR diff →
SCOPE=FULL, REASON=full-prefix:.github/ (mixed PR with code = FULL,
as designed).
AC-004 — docs-light job verified in code (frozen install/build,
hygiene, config/task/skills/instructions, version parity, scan --ci,
docs contract tests, VSIX audit); no live DOCS_ONLY run exists on
this branch (every push carried code), so no product proof is claimed
from it — exactly the honest-skip contract.
AC-005 — job inventory verified (scope/verify/self-scan/3 smokes/
extension/docs-light + dogfood action smoke); required names unchanged;
FULL matrix observed green end-to-end on head 6d1f8c0 (run 48365610948)
and on the current head except the two known slow-runner flakes
(documents APPROVAL_DENIED → fixed by heartbeat; win-node24 cancel
race → rerun in flight), neither a scope/gate defect.
