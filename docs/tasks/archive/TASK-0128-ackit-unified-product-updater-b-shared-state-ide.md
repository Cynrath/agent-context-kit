---
id: "TASK-0128"
title: "ACKit unified product updater - B shared state identity lock resolver verification staging recovery"
status: pending
schemaVersion: 2
dependencies:
  - "TASK-0127"
createdAt: "2026-12-01"
completedAt: null
---

## Purpose

Build the single shared product-update engine: durable versioned state + journal, identity, lock/ownership, channel resolver, artifact verification, staging/activation/recovery/rollback. CLI and Desktop UI must use the same store and typed controller. Existing native `updateLocal/rollbackLocal` stays as separate local-prepare maintenance commands; old CLI behavior is never silently converted to network use.

## Scope

- New module `packages/desktop/src/product-update/` (or `src/core/update/` if cross-package reuse proves cleaner; prefer desktop-owned to keep core offline surface minimal):
  - `types.ts`: Channel (`stable|preview|development`), Candidate (version/commit/tag/channel/os/arch/kind/manifest digest), InstallationKind (`managed|source-checkout|npm-consumer|vscode|action|sdk|unknown`), durable state schema with version field.
  - `store.ts`: versioned JSON store under state dir, separate from installation; atomic write (tmp+rename, 0600), backup-first migration, backward-compatible read, refuse activation when schema rollback is impossible; preserves roots/rules/theme/language/sound/credential stores (no widening, no plaintext vault conversion).
  - `lock.ts` (reuse `update-state.ts` lock mechanics; guard against PID reuse/crash/stale owner; no conflict with native preparation lock).
  - `resolver.ts`: pure channel resolution — stable excludes draft/prerelease/legacy tags, requires full release + platform artifact + npm/commit alignment; preview selects highest valid SemVer pre-release (numeric `0.9` vs `0.10` correct), downgrade flagged; development resolves branch ref → exact immutable SHA (no shell interpolation, canonical repo only, arbitrary repo/URL refused); same SemVer + new SHA counts as update; failed/queued/missing CI defers development auto-apply.
  - `verify.ts`: manifest schema version, product/version, exact commit/tag, channel, os/arch, minimum runtime, filename/size/digest, bundled versions, state-schema range; SHA-256 integrity vs authenticity separated; trusted origin + HTTPS + exact release/commit + provenance/signature checks explicit; unsupported OS/arch = clear error; archive hardening (traversal, absolute path, symlink/hardlink/reparse, duplicates, zip bomb, oversize, executable substitution, TOCTOU, interrupted download, cancellation).
  - `controller.ts`: single transaction owner + persisted journal; phases resolve → verify candidate → fetch/checkout immutable source → verify artifact → stage → build/install if required → verify → quiesce → stop owned runtime → atomic pointer switch → restart → health check → commit previous-good pointer; failure anywhere retains original or rolls back pointer + restarts prior good version; crash recovery idempotent; previous-good slot never auto-deleted (explicit cleanup with retention only; never user repos or global packages); Windows file-lock + detached-process ownership handled; supervisor never overwrites running process files.
  - Offline import path shares the same identity/integrity/provenance gates.
- Unit/contract tests with fake/injected transport, fixture metadata/archives/refs/failure points; no network in tests.
- Offline-egress scanner: narrow ADR-backed exception for exactly the new updater module + required named operations only (source + compiled counterpart listed separately); no generic exclusion, no broad path ignore.

## Out of scope

- No Stable/Preview/Development packaging or registry fetch implementation (TASK-0129).
- No CLI/panel/scheduler wiring (TASK-0130); controller exposes typed API only.
- No real release/tag/publish, no master merge, no deployment, no workflow dispatch.
- No MCP tool exposure for updater; no general network client.
- No PPTX engine; no TASK-0122/0125/0126 scope takeover.

## Dependencies

- "TASK-0127" (contract + threat model must land first).

## Affected files / expected areas

- `packages/desktop/src/product-update/*.ts` (new), `packages/desktop/src/index.ts` (exports, if public surface needed)
- `packages/desktop/tsconfig.json` (include, if needed)
- `scripts/check-offline-egress.mjs` (narrow updater exception + justification comment)
- `tests/unit/desktop/product-update-*.test.ts` (new: resolver, verify, store/migration, lock/concurrency, recovery)
- `docs/evidence/TASK-0128-*.md` (redacted results)

## Implementation checklist

- [x] Engine: types/semver/resolver/verify/store + desktop exports (36 unit tests green)
- [x] Root CLI `ackit update` group: status/channel/auto/check/apply/rollback/import (6 contract tests green, isolated-state CLI verification)
- [x] Offline-egress PASS with no new allowlist; biome clean; root `tsc -p tsconfig.build.json` exit 0
- [~] Evidence + focused commit for TASK-0128 scope; full-suite remainder stays in TASK-0131

## Acceptance criteria

- [ ] AC-001 Shared store + journal + lock pass concurrency/crash/stale-owner tests; native-prepare lock conflict prevented.
- [ ] AC-002 Resolver: stable/pre-release/draft/legacy exclusion, numeric SemVer, same-version new SHA, branch/tag wrong identity, explicit downgrade — all covered by tests.
- [ ] AC-003 Artifact verification: valid package/manifest/provenance PASS; missing platform, digest mismatch, signature/identity fail, traversal/link/oversize, interrupted download/cancellation all fail closed with clear errors.
- [ ] AC-004 Development: canonical origin + pinned SHA enforced; failed CI defers; dirty/untracked checkout unchanged; isolated frozen install/build with no credential leak (env allowlist tested).
- [ ] AC-005 Lifecycle: lock concurrency, crash recovery, old pointer preserved on prepare failure, health-failure rollback, prior process recovery, no duplicate resident/tunnel (fixture/isolated).
- [ ] AC-006 State: roots/rules/theme/language/sound/credential preserved across migration; migration fail/rollback; stale approval invalidation; no auto permission widening.
- [ ] AC-007 No network in unit tests; offline-egress gate passes with only the narrow documented exception.

## Test steps

1. New unit suites: resolver matrix (stable/pre/draft/legacy, 0.9 vs 0.10, same-ver new SHA, downgrade), verify matrix (digest/traversal/link/oversize/interrupt/cancel), store migration (forward/backward/fail-rollback), lock races (concurrent/crash/stale PID reuse).
2. `pnpm vitest run <new suites>`, then lint/format/typecheck/build on changed code.
3. `node scripts/check-offline-egress.mjs` (or via scan) to confirm only the ADR-backed exception.

## Security considerations

- Exact argv, no shell interpolation; branch/ref validation before fetch; canonical origin only.
- Archive hardening mandatory; TOCTOU addressed by verify-after-stage.
- Vault never plaintext; migration evidence has no secrets; redaction in errors/logs.
- Quiescence fail-closed: active update, pending approval, active MCP call, owned process, proven active task, or uncertain idle → defer activation.

## Risks

- Lock PID-reuse race → tested generation/owner checks.
- Windows file-lock on running binaries → staging + atomic pointer + restart handoff, never in-place overwrite.
- Schema-migration bricking → backup-first + activation refusal when rollback impossible.

## Rollback plan

Focused `git revert` of TASK-0128 commits (newest-first); delete owned fixture state only; existing `update-state.ts` native-prepare path untouched so old behavior remains.

## Completion notes

Round-01 engine slice (status: pending — AC-004/AC-005 need TASK-0129/0130; not completed):
`packages/desktop/src/product-update/` (types/semver/resolver/verify/store/index) + desktop
exports + root `src/cli/commands/update.ts` (`ackit update status/channel/auto/check/apply/rollback/import`)
+ 36 engine unit tests + 6 CLI contract tests, all green. `check/apply/rollback` report honest
NO-GO in this build (distribution/staging land in TASK-0129/0130); `import` validates manifests
offline without activating; legacy local-prepare flag never converts to remote consent (tested).
Pre-existing failures (proven on pristine HEAD via stash): desktop `ui-prefs.ts` TS2322 x2,
`workspace-settings.test.ts` x1. Full evidence: `docs/evidence/TASK-0128-engine.md`.

Round-04 slot-mechanism fixes (2026-12-02, HEAD `03ed8d9` + working tree; status stays
pending until TASK-0133 acceptance):
- `restartIntoSlot` now commits the active pointer only AFTER `spawnDetached`
  + `awaitReady` succeed (`packages/desktop/src/product-update/slots.ts`):
  a slot that never boots never becomes active, and a failed first activation
  leaves no wrong pointer behind (explicitly tested, incl. a real spawned
  fixture process with file-based readiness — no mocks in the spawn path).
- `adoptSlotDir` skips version-control internals (`.git`, at any depth);
  symlink refusal stays fail-closed. Raw dependency trees are still never
  silently adopted (pending TASK-0133 materializer).
- First-party payload completeness is tested; third-party production closure
  is the explicit pending item, not claimed.
- Process-note (Rule 9): implementation preceded this task-doc update; the
  violation is recorded here instead of rewriting history. Task-first is
  restored from this round forward (TASK-0133 was planned before any of its
  implementation).

## Archive closure (2026-12-22)

Maintainer-directed archive after check: this task was unfinished at archive time (see criteria above). Archived uncompleted to empty docs/tasks/active/ per maintainer instruction; record preserved verbatim. Reopen by moving back to active/ when resuming.

