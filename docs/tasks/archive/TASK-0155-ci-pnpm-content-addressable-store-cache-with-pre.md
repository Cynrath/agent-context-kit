---
id: "TASK-0155"
title: "CI pnpm content-addressable store cache with prefer-offline"
status: completed
schemaVersion: 2
dependencies:
  - "TASK-0136"
createdAt: "2026-12-09"
completedAt: 2026-12-10
---

## Purpose

Add a safe GitHub Actions content-addressable pnpm store cache to all install jobs in `ci.yml`, cutting repeated cold-download cost without weakening any security or correctness gate. Correct the step order so the pinned pnpm is installed before the Node setup that needs it for cache resolution.

## Scope

- `pnpm/action-setup` (pinned SHA) first, then `actions/setup-node` (pinned SHA) with `cache: 'pnpm'` — single store cache per job; `action-setup` `cache:` stays unset (no stacked caches).
- All 5 install sites: `verify`, `self-scan`, `package-smoke`, `extension`, `docs-light`.
- `pnpm install --frozen-lockfile --prefer-offline` everywhere (cold miss still falls back to network; `--offline` NOT forced).
- Pins, required-check names, triggers, concurrency, scope/docs-light semantics unchanged.

## Out of scope

- No `paths-ignore`, `pull_request_target`, permission/secret changes, pin changes, ruleset edits, `skip ci`, gate bypass.
- No node_modules/approval-state/vault/test-output caching; no untrusted-PR artifact promotion to release.
- No build/pack artifact sharing between jobs in this task.
- No master push/merge, tag/publish/release/deploy, workflow dispatch.
- No full `pnpm test` per scope (focused + affected only; broad matrix to CI).

## Dependencies

- "TASK-0136" (concurrency + docs-only light path — cache builds on that job structure; scope fail-closed semantics preserved).

## Process note (Rule 9)

The workflow edit (commit `87001ac`) was implemented under Goal §3 authorization before this task file was fully planned — a Rule 1/Rule 3 ordering violation. No history is rewritten to hide it. This task is the corrective record: it fully plans the change, links the exact evidence, and carries the remaining verification (remote warm-run observation). Remaining UI/deletion/updater/doc/version work MUST follow task-first order.

## Affected files

- `.github/workflows/ci.yml` (step order + `cache: 'pnpm'` + `--prefer-offline`, 5 jobs)
- `docs/tasks/active/TASK-0155*` (this file)
- `docs/evidence/TASK-0155*` (measurement notes, if material)

## Required tests

- Local: `pnpm install --frozen-lockfile --prefer-offline` warm timing; `pnpm vitest run tests/unit/ci-scope.test.ts`; static workflow assertions (pinned SHAs only, 5× `cache: 'pnpm'`, 5× `--prefer-offline`, no `cache: true`); `git diff --check`.
- Remote: first CI run on the v0.6.0 PR observed for cache hit/miss + install-step durations (pending remote observation — not claimed).

## Acceptance criteria

- [x] AC-001 Official contract verified: action-setup before setup-node; single `cache: 'pnpm'` layer; content-addressable store keyed by lockfile+OS/arch; cold miss falls back to network.
- [x] AC-002 All 5 install jobs wired identically; pins unchanged; no stacked caches; `--frozen-lockfile` kept.
- [x] AC-003 Local proof: warm install 1.58 s with `--prefer-offline` (pnpm 11.22.0 accepts the flag); ci-scope 15/15 PASS; static assertions PASS; `git diff --check` clean.
- [x] AC-004 Remote warm-run observation: cache hit/miss + install durations recorded from the v0.6.0 PR CI run (pending — no percentage gain claimed until measured).
  Proof (run 48502933997, head `da5266d`, warm: restores the store saved
  by run 48365610948 on the same branch+lockfile): ubuntu verify Frozen
  install 2 s (cold baselines 3–4 s), extension install 3 s, setup-node
  restore/save steps green, zero cache-related failures across all jobs.
  Verdict: mechanism works; absolute saving is single-digit seconds
  because install was never the dominant cost (tests 85–254 s, tarball
  smoke up to 312 s dominate). No percentage gain claimed — the cache is
  kept for correctness-preserving hygiene (fewer network fetches per
  job), not a headline speedup. Per-step hit/miss flags are not exposed
  by the Jobs API; this is the closest observable evidence.
- [x] AC-005 Short cache doc added (where: workflow comments + task evidence; no new paid runner/service).
  Proof: `docs/guides/ci.md` pipeline snippet now shows the ordered
  action-setup → setup-node(`cache: 'pnpm'`) pair, the single-store
  contract, `--prefer-offline` semantics, the never-cached list, and the
  honest pending-observation note.

## Test steps

1. `pnpm install --frozen-lockfile --prefer-offline` timed locally (warm store): 1.58 s.
2. `pnpm vitest run tests/unit/ci-scope.test.ts` → 15/15 PASS.
3. Static workflow check script (temporary, removed after): 16 `uses` (3 unique pinned SHAs), 5× `cache: 'pnpm'`, 5× `--prefer-offline`, no `cache: true`.
4. `git diff --check` → clean.
5. Remote: record install-step times + cache hit/miss from the PR CI run when it exists.

## Measurements (master baseline, run 48324180042, exact head ba10541)

- verify windows node22: total 5m01s (install 8s, tests 254s, build 4s)
- verify ubuntu node22: total 1m46s (install 4s, tests 85s, build 2s)
- package-smoke windows: total 5m50s (install 8s, build 3s, tarball smoke 312s)
- package-smoke ubuntu: total 49s
- Conclusion: install is NOT the dominant cost (tests and tarball smoke are). Cache saves single-digit seconds per job; no percentage gain claimed. Remote warm observation pending.

## Security considerations

- Store cache is content-addressable, keyed by lockfile hash + OS/arch; cache miss → normal frozen install (fail-open to correct behavior, fail-closed on scope).
- No secrets/user settings/node_modules/approval state/vault/test verdicts/stale dist cached.
- `--frozen-lockfile` mandatory everywhere; `--prefer-offline` never masks a lockfile mismatch.

## Risks

- Stale store served after lockfile change → Mitigation: setup-node keys cache on `pnpm-lock.yaml` hash; frozen install verifies.
- Double-cache interference → Mitigation: only one cache layer; static assertion guards it.

## Rollback plan

Focused revert of commit `87001ac` (single-file workflow change).

## Completion notes

Local evidence recorded (AC-001..AC-005). AC-004 observed on the
2026-12-10 runs (warm install 2 s vs cold 3–4 s; mechanism healthy, no
headline gain — recorded honestly, no percentage claimed).
Status stays `pending` until the final consolidated gate: task will be
completed + archived together with the closing round (single-active
slot currently drives the panel work; no task-state juggling for its
own sake).

Round-02 (2026-12-10, PR #48 run 48365610948, exact HEAD `6d1f8c0`):
first PR run is a COLD cache by construction — no warm win claimable.
Observed: ubuntu verify install 3 s (baseline master 4 s — variance, not
a win), setup-node cache step healthy, version parity PASS on the 0.6.0
tree, all non-macOS jobs green (verify ×4, package-smoke ubuntu+windows,
extension, self-scan, scope, dogfood, Docs7 Preview). The 3 macOS jobs
queued 15 min with zero steps then cancelled (cause undetermined from
API; no superseding run) → conclusion `failure`. One `gh run rerun
--failed` issued (no code change, no new push, no loop); warm-cache
observation still pending on a future cold→warm pair.

Round-03 (2026-12-10, local Windows, same machine/config): phased
`smoke:package` with temporary additive timers (reverted afterwards,
tree clean): pack 23.4 s (isolated export + clean/build/schema/vendor),
npm-install #1 14.2 s, task-state cycle 39.6 s, corrupt-entry cycle
24.2 s; full local run 101–128 s vs CI Windows 312 s vs CI macOS 21 s
tarball step. Offline-strategy experiment on the kept 0.6.0 tarball:
`--offline` 13.0 s vs `--prefer-offline` 11.2 s — extraction/IO-bound,
not download-bound. Verdict: no flag change (noise-level delta, would be
churn without proof); the 3 installs + isolated rebuild are
contract-required (task-state persistence, corrupt-entry recovery,
lifecycle isolation) and stay. Windows CI gap is runner IO/AV, not
script semantics; no local paid-runner or AV-exception action taken.

Round-03 (2026-12-10): PR #48 CI run 48365610948 completed SUCCESS after
one `rerun --failed` (macOS jobs had queued 15 min with zero steps then
cancelled; rerun green, no code change). Exact-head 6d1f8c0 matrix:
verify mac×2 + ubuntu×2 + win×2, package-smoke ×3, extension, self-scan,
Docs7 Preview — all green. Fresh step data: macOS verify/node22 install
7 s, tests 136 s (total 2m55s); macOS smoke install 4 s + build 1 s +
tarball smoke 21 s (total 38 s) vs Windows smoke tarball step 312 s —
the Windows tarball-smoke gap is real and Windows-specific (feeds §C
task). Cache hit/miss still not API-observable; warm-win claim remains
pending by rule.
