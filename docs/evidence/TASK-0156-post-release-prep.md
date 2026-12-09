# POST-RELEASE prep note (do NOT act on before release authorization)

Date staged: 2026-12-09. Branch: `feat/v0.6.0-finalization`.
Status: DRAFT — no external writes performed; TASK-0139 owns Pages/profile
machinery.

## On `0.6.0` release authorization only

- `CHANGELOG.md`: add `## [0.6.0]` section (release workflow extracts
  notes deterministically via `scripts/extract-changelog-section.mjs`;
  section must exist and be non-empty).
- `extensions/vscode/CHANGELOG.md`: add `## [0.6.0]` at top (release
  workflow requires packaged `extension/changelog.md` latest to equal
  `## [0.6.0]`).
- `package.json` + `extensions/vscode/package.json` (+ inner manifests
  per parity script): `0.5.5` → `0.6.0`; run version-parity script.
- README + guides install snippets referencing `@0.5.5` /
  `0.5.5.tgz` file names → `0.6.0` (root README, getting-started,
  `docs/reference/mcp.md` broker tarball names).
- VS Code Marketplace visibility gate stays before npm OIDC/provenance
  (existing release workflow order; no change).
- Profile (`Cynrath` GitHub profile) + Pages (`Cynrath.github.io`):
  sync via TASK-0139 machinery only (`scripts/sync-ackit-docs.mjs`
  single-source); never hand-edit generated pages; posts live only
  after the Docs7 production URL verifies.
- Release notes source = CHANGELOG `0.6.0` section (single source);
  no separate notes file to drift.

## Explicitly NOT in this task

Tag creation/movement, `master` push/merge, npm publish, GitHub Release,
Marketplace publish, profile/Pages writes, deployments, workflow
dispatch — all need separate explicit user authorization.
