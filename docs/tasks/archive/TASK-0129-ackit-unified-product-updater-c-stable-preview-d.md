---
id: "TASK-0129"
title: "ACKit unified product updater - C stable preview development packaging offline-import adapters"
status: pending
schemaVersion: 2
dependencies:
  - "TASK-0128"
createdAt: "2026-12-01"
completedAt: null
---

## Purpose

Implement Stable/Preview/Development distribution and packaging, offline import, and platform/installation adapters on top of the TASK-0128 engine. No real release/tag/publish is performed; release-only features report "no suitable artifact" for current `v0.5.5` until a new release exists.

## Scope

- Distribution fetchers honoring the TASK-0127 contract:
  - Stable: `vX.Y.Z` GitHub Release (not draft/prerelease) + canonical npm version + commit identity + supported platform artifact; tag existence alone never implies completion; release missing/artifact missing/surface mismatch → explanatory NO-GO, no source-build fallback.
  - Preview: explicit opt-in, published SemVer pre-release + artifact; correct ordering; stable→preview/preview→stable downgrade needs explicit consent; empty preview channel reported, never silently switched; design respects `release.yml` stable-only gate (separate controlled preview path, stable dist-tag untouched).
  - Development: explicit opt-in branch (current use `feat/unified-local-toolkit`) → exact SHA; isolated staging clone of exact SHA; frozen lockfile, pinned trusted tools, no arbitrary shell/global install/publish scripts; package lifecycle allowlist/minimum policy documented; lockfile verification, subprocess timeout, minimal env (no credentials/vault/approval/tunnel env); local checkout + untracked fixture unchanged.
- Manifest production for build/verify (schema versioned) + packaged-consumer smoke in dry-run/CI fixture (no real release).
- Installation adapters:
  - Managed slot runtime: version/commit immutable slots + small launcher + atomic active pointer + retained previous slot; root CLI/Desktop/MCP/helper/assets prepared together.
  - Source checkout: updater never overwrites/resets/stashes/rebase/cleans the dev tree; owned clone/staging adapter used; entry migration explicit + reversible; health test proves new slot is live.
  - npm/pnpm consumer: detection + safe explicit guidance (package-manager update or explicit migrate to managed runtime); never overwrites foreign global/project packages; never writes foreign lockfiles.
  - VS Code: Marketplace/native mechanism only. Action: pinned tag/SHA, no consumer commits. SDK: package manager. Core public exports/consumer compat preserved.
- Offline import: `import <local-artifact-or-manifest>` with full identity/integrity/provenance gates (same as remote); archive hardening per TASK-0128.
- Network scope: canonical GitHub repo/API/release assets + trusted registry verification only; redirect/host allowlist, TLS validation, bounded timeout/size, no ambient credential forwarding, no custom registry/origin; signed-URL tokens never logged; no publish before download completes.

## Out of scope

- No real tag/release/npm/Marketplace publish, no workflow dispatch, no `v0.5.5` artifact mutation, no legacy .NET/NuGet changes.
- No CLI/panel/scheduler UX (TASK-0130); fetchers expose typed functions consumed there.
- No MCP updater tools; no free-URL loading.

## Dependencies

- "TASK-0128" (engine + verification must exist first).

## Affected files / expected areas

- `packages/desktop/src/product-update/distribution/*.ts` (new: stable/preview/development fetchers, manifest, offline-import, adapters)
- `packages/desktop/src/product-update/*.ts` (controller integration)
- `scripts/*` (only if dry-run packaging fixture is needed; no release-workflow mutation for real publish)
- `tests/unit/desktop/product-update-distribution-*.test.ts`, `tests/integration/*` (fake-transport isolated tests)
- `docs/evidence/TASK-0129-*.md`

## Implementation checklist

- [x] Distribution: real GitHub transport (allowlisted, bounded, credential-free) + fake-transport tests; live `check` verified once manually (preview/stable NO-GO, honest)
- [x] Manifest produce/parse, strict USTAR archive, managed slots (stage/verify/activate/rollback/prune), exact-SHA git seam, isolated frozen build, adapters
- [x] CLI `check/apply/rollback/import` rewired to the shared controller (`--offline` for air-gap/tests; `--restart` only with no live resident)
- [x] `ackit update install` bootstrap (allowlisted payload, exact commit, refuse-when-managed) verified live from the real checkout
- [~] Evidence + focused commit; full-suite remainder in TASK-0131

## Acceptance criteria

- [ ] AC-001 Stable NO-GO paths tested: missing release, draft/prerelease mistaken for stable, missing platform artifact, npm/commit mismatch — each yields explanatory NO-GO, never fallback build.
- [ ] AC-002 Preview ordering + downgrade consent + empty-channel reporting tested; stable dist-tag untouched.
- [ ] AC-003 Development: exact-SHA isolation, frozen install, lockfile verification, no credential env leakage, untracked checkout unchanged (all tested with fixtures).
- [ ] AC-004 Offline import passes same gates as remote; traversal/link/oversize/digest failures fail closed.
- [ ] AC-005 Installation adapters: managed slot smoke (isolated tarball, no legacy checkout dependency), source-checkout non-mutation, npm-consumer detection/guidance, VS Code/Action/SDK contracts preserved.
- [ ] AC-006 Network surface bounded + tested via fake transport; no ambient credentials; redirect/host allowlist respected.

## Test steps

1. Fake-transport distribution matrix (stable ok/missing/draft, preview ordering/downgrade/empty, development SHA/CI states).
2. Offline-import matrix with malicious archives (traversal/absolute/symlink/duplicate/zip-bomb/oversize/executable swap).
3. Isolated managed-slot smoke from packed tarball (temp dir, no legacy checkout).
4. `pnpm vitest run <distribution suites>` + egress gate.

## Security considerations

- Canonical origin pinning; Host allowlist for GitHub assets + registry; TLS validation; bounded size/timeout.
- Subprocess env minimization for development builds; lifecycle-script allowlist enforced.
- No destructive cleanup of user repos or global packages; retention-scoped owned-slot cleanup only (explicit).

## Risks

- Preview path accidentally mutating stable dist-tag → separate plan + tests pin stable tag handling.
- Development build exfiltrating credentials → env allowlist + no-network-except-allowlist tests.

## Rollback plan

Focused `git revert` of TASK-0129 commits (newest-first); remove owned staging/slot fixtures only; engine (TASK-0128) remains functional.

## Completion notes

Round-02 distribution slice (status: pending — final full-suite evidence in
TASK-0131): `sources/manifest/archive/slots/git/build/adapters` +
controller `check/stageRelease/stageDevelopment/applyStaged/rollback`;
12 distribution + 8 slots + 6 controller tests green; CLI contract 7/7;
live `check` (stable + preview, isolated state, one bounded call each):
`no-stable-artifact` / `no-preview-artifact` — current releases ship no
platform tarballs, so NO-GO is the correct answer. No tag/release/publish.
Evidence: `docs/evidence/TASK-0129-distribution.md`.

## Archive closure (2026-12-22)

Maintainer-directed archive after check: this task was unfinished at archive time (see criteria above). Archived uncompleted to empty docs/tasks/active/ per maintainer instruction; record preserved verbatim. Reopen by moving back to active/ when resuming.

