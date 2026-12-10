---
id: "TASK-0154"
title: "v0.6.0 finalization - version prep release-gated publication readiness"
status: completed
schemaVersion: 2
dependencies: []
createdAt: "2026-12-09"
completedAt: 2026-12-09
---

## Purpose

Prepare v0.6.0 source-checkout readiness (version parity, docs/changelog, release-gated publication prep) without performing any release action. Source version becomes 0.6.0 only after code scope freezes; npm/Marketplace/GitHub absence verified read-only; tag/marketplace/npm/GH release remain user-authorized and are NOT performed here.

## Scope

- Version-parity script + release contract review.
- Read-only absence checks: npm, Marketplace, GitHub for 0.6.0; network/permission failure is not proof of absence.
- Bump root + VS Code package version, inner workspace manifests as required, README, CHANGELOG, docs version metadata, lockfile, parity scope; historical docs/tags/legacy untouched.
- Correct features, Node 22 CLI / 24 GUI, platform limits, install, permission categories, deletion, updater, migration, usage notes.
- TASK-0139 contract + landing/Docs7 config: in-repo publication prep only; no external repo/site writes.
- Existing release workflow Marketplace exact-audited-VSIX visibility gate before npm OIDC/provenance preserved.
- Release artifacts only via authorized release process; no tag/marketplace/npm/GH release here.

## Out of scope

- No master push/merge, npm publish, tag creation/movement, GitHub Release, Marketplace publish, deployment, workflow dispatch.
- No history rewrite, remote history cleanup, bundle content commits (TASK-0121 rules).
- No paid certificate/service purchase.
- No full `pnpm test` per scope (focused + affected only; broad matrix to CI).

## Dependencies

- [] Feature/tasks evidence reconciled (0136/0150/0151 CI, 0141/0147/0149/0152 UI policy, 0127-0133/0148 updater, 0134/0137 docs, 0139 pages, 0153 deletion).

## Affected files / expected areas

- `package.json`, `extensions/vscode/package.json`, inner manifests as required
- `pnpm-lock.yaml` (if version bumps affect it)
- `README.md`, `CHANGELOG.md`, `docs/**` version metadata
- `scripts/*` version-parity + release-contract checks
- `docs/evidence/TASK-0154*`

## Required tests

- Version-parity script PASS; offline-egress, text hygiene, `git diff --check`.
- Real extension build/test/VSIX audit where affected.
- Read-only registry absence queries recorded (no publish).

## Acceptance criteria

- [x] AC-001 0.6.0 absence verified read-only on npm/Marketplace/GitHub; failures not counted as absence.
  Proof (2026-12-09): npm `versions` latest `0.5.5`, no `0.6.0`; `gh release
  list` latest `v0.5.5`, no `v0.6.0`; Marketplace extensionquery
  (`Cynrath.ackit-vscode`, flags 719) latest `0.5.5` dated 17.11.2026.
  First Marketplace call failed HTTP 400 (bad shape) — counted as failure,
  retried with correct flags; absence concluded only from the successful
  query.
- [x] AC-002 Parity script PASS; root/VSIX/inner manifests, README, CHANGELOG, docs metadata consistent; historical untouched.
  Proof: 4 manifests bumped 0.5.5 → 0.6.0 (root, vscode, desktop,
  local-tools; lockfile has no project version, untouched); root
  CHANGELOG `## [Unreleased]` → `## [0.6.0]` + deletion-tools Added entry
  (prior Unreleased body preserved verbatim); VS Code CHANGELOG new top
  `## [0.6.0]` (coupling-only, truthful); VS Code README Version header +
  source-build copy → 0.6.0. Install pins/docs stable claims stay 0.5.5
  per contract (parity would fail otherwise). `check-version-parity.mjs`
  PASS (source 0.6.0, stable 0.5.5, 14 files clean, extension coupled).
  Rebuilt dist reports `0.6.0`; `smoke:cli` PASS.
- [x] AC-003 Release-gated publication prep only; no external writes; no tag/publish/release performed.
  Proof: git log shows local-only commits on `feat/v0.6.0-finalization`;
  no tag/publish/release commands run; npm/GH/Marketplace touched
  read-only for absence queries.
- [x] AC-004 Docs state real features/limits/install/permissions correctly.
  Proof: TASK-0156 audit (tool counts, install blocks, links, version
  truth, no Office-parity/fake-GUI claims) completed + archived;
  CHANGELOG `## [0.6.0]` + VS Code CHANGELOG `## [0.6.0]` + VS Code README
  version lines match the bumped manifests; parity PASS.

## Test steps

1. Read-only absence queries; record URLs/results.
2. Version edits + parity script + affected gates.
3. `node dist/cli/index.js doctor`, `task doctor`, `scan --ci`.
4. `git diff --check`, secret/path scan, artifact scope check.

## Security considerations

- No secrets in evidence; no Kaspersky private email/paths/keys.
- No provenance bypass; Marketplace VSIX gate preserved.

## Risks

- Premature version bump before scope freeze → Mitigation: bump only after feature evidence reconciled.
- Mistaking query failure for absence → Mitigation: explicit failure handling.

## Rollback plan

Focused commit revert of version-prep commit.

## Completion notes

- Consolidated local gates on the closing tree (HEAD `32f37c6` + version
  prep): `pnpm install --frozen-lockfile --prefer-offline` exit 0;
  `lint` exit 0 (1 pre-existing warning untouched); `format:check` exit 0;
  `typecheck` exit 0; `build` exit 0; `gen:schemas` drift clean; full
  `pnpm test` 202 files / 1465 passed / 4 skipped / 0 failed;
  `smoke:cli` PASS; `smoke:package` PASS
  (`cynrath-agent-context-kit-0.6.0.tgz`); kept candidate tarball + SHA-256
  recorded in the push/PR handoff outside repo files (paths stay out of
  tracked docs); extension build/test:unit/lint/typecheck green, VSIX packaged +
  integrity PASS (ephemeral, not committed); `config check`, `doctor`,
  `task doctor`, `skills validate`, `instructions` PASS; `scan --ci`
  readiness 98 / Security 100; version parity PASS (source 0.6.0,
  stable 0.5.5); offline-egress PASS; text hygiene clean;
  `git diff --check` clean.
- Electron integration run (VS Code download + headed session) left to
  the PR CI ubuntu leg (pending remote observation, not faked locally).
- No tag/marketplace/npm/GH release performed; release authority stays
  with the user.
