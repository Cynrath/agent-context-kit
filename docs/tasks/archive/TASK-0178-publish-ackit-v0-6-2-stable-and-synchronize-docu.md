---
id: "TASK-0178"
title: "Publish ACKit v0.6.2 stable and synchronize documentation"
status: completed
schemaVersion: 2
dependencies: []
decisionRefs:
  - "docs/decisions/ADR-0023-multi-artifact-version-and-release-strategy.md"
  - "docs/decisions/ADR-0029-maintenance-aware-release-state-model.md"
createdAt: "2026-12-28"
completedAt: 2026-12-29
---

## Purpose

Publish ACKit `0.6.2` as the new stable release on npm, VS Code Marketplace
and GitHub Releases from the verified master commit, with release-ready
documentation inside the packaged artifacts, and synchronize the published
stable pointer and current-facing documentation only after all three
channels are independently verified live.

Baseline (verified 2026-12-28, preflight): `origin/master` is
`2b5a2611f968348ef6bb01dbdea65f42a3e5677c` (PR #54 squash); master CI run
`52302271201` and Action Dogfood run `52302271157` passed at that SHA. No
`v0.6.2` tag (local or remote), no `v0.6.2` GitHub release, no open PRs, no
in-progress runs. npm `latest` is `0.6.1` and `0.6.2` returns E404;
Marketplace `Cynrath.ackit-vscode` latest is `0.6.1`. Source manifests are
`0.6.2-dev.0` (TASK-0170); `release-state.json` records `publishedStable:
0.6.1` with `maintenanceSeries: ["0.4.x"]`.

## Authorization

Explicit user authorization for this task only (2026-12-28 release goal):
task-scoped preparation and post-publication synchronization branches in
`Cynrath/agent-context-kit`, focused commits, normal push, PR creation, and
merging the protected PRs to `master` at the verified exact head with
`gh pr merge --match-head-commit` (squash per current linear-history rules).
Exactly one new annotated `v0.6.2` tag on the verified green master SHA,
pushed as `git push origin refs/tags/v0.6.2:refs/tags/v0.6.2`, so the
existing tag-triggered `.github/workflows/release.yml` publishes
`Cynrath.ackit-vscode@0.6.2`, `@cynrath/agent-context-kit@0.6.2` (public,
`latest`, provenance) and the GitHub Release with the audited VSIX.
After publication, update `publishedStable` and current-facing ACKit
documentation in a separate protected follow-up PR. Prior task
authorizations do not carry over.

Always prohibited: direct `master` push, rebase, force-push, history
rewrite, tag movement/deletion, branch deletion, admin bypass, workflow
dispatch, manual deploy, manual or token-based alternative publication,
unpublish, paid actions, permission/secret changes, publishing any other
version, changing global installations, and starting `0.7.0` development.

## Scope

- [x] 1. Prepare `0.6.2` on `release/ackit-0.6.2`: root and VS Code manifests
  exactly `0.6.2`; both CHANGELOGs converted from `0.6.2-dev.0` (unreleased)
  to `## [0.6.2]` describing only evidenced 0.6.1..0.6.2 changes; VS Code
  README Version and `source checkouts build` lines set to `0.6.2` without
  "unpublished development build" wording. Sweep current-facing docs,
  examples, pins, badges and indexes for `0.6.2-dev.0` / stale stable claims;
  keep version-agnostic installs, automatic badges, historical records,
  minimum-version floors and independent product numbers unchanged.
  `publishedStable` stays `0.6.1` until publication is verified.
- [x] 2. Prove the real artifacts before any tag: frozen install, lint,
  format:check, check:markdown, check:text-hygiene, typecheck, build,
  schema drift, full `pnpm test`, CLI smoke, Action/extension tests,
  version parity, offline egress, config check, doctor, task doctor,
  skills validate, scan --ci; clean-room `pnpm pack` tarball audited with
  `check-npm-artifact.mjs` and `smoke:package`; locally packaged
  `ackit-vscode-0.6.2.vsix` audited with `check-vsix.mjs`; changelog
  extraction produces the exact 0.6.2 section; built CLI reports `0.6.2`.
- [x] 3. Land preparation via protected PR (FULL checks at exact head,
  squash merge), confirm master push CI/Dogfood green at the merge SHA
  (FULL, 8 verify + 4 package-smoke, Intel/ARM64 Node 22/24 evidence),
  re-verify master has not moved and versions/tag are free, then create
  and push the single annotated `v0.6.2` tag.
- [x] 4. Follow the tag-triggered Release run (push event, `v0.6.2`, exact
  SHA) in the expected order Marketplace OIDC -> npm OIDC/provenance ->
  GitHub Release + audited VSIX. Independently verify each channel live:
  Marketplace official query + isolated-profile install, npm registry
  metadata/dist-tag/integrity/shasum/provenance + clean install and both
  `@0.6.2` and `@latest` npx checks, GitHub Release state/body + re-downloaded
  VSIX SHA-256 equal to the workflow-audited digest.
- [x] 5. Only after all three channels verify: follow-up PR sets
  `publishedStable` to `0.6.2` (keep `maintenanceSeries`), synchronizes
  current stable claims, examples and release links, completes this task
  with real evidence, and archives it. Verify Docs7, GitHub Pages, profile
  README ACKit section and Context7 index propagation read-only; edit only
  stale ACKit docs through the normal protected PR flow when they are
  repository-owned. No new site/library, settings change or manual deploy.

Evidence lives outside the repo under
`agent-context-kit-evidence/task-0178/` (sibling of the checkout).

## Out of scope

- Any other product, service, version or repository; NuGet/.NET line
  (immutable, untouched); Desktop/global installations; new ADR, CI rule
  or parity relaxation for this release; `0.7.0` development line; fixes
  beyond evidenced 0.6.2 changelog claims.

## Dependencies

- PR #54 squash `2b5a261` on `master` (verified green CI + Dogfood).
- TASK-0170 (`0.6.2-dev.0` source alignment), TASK-0159 (`0.6.1`
  publication and artifact-parity corrections), TASK-0139 (Docs7/Pages/
  profile/Context7 verification model), TASK-0177 (completed stabilization).

## Affected files

- `package.json`, `extensions/vscode/package.json` (version only)
- `CHANGELOG.md`, `extensions/vscode/CHANGELOG.md`,
  `extensions/vscode/README.md`
- Current-facing docs/examples/indexes found by the version sweep
  (`README.md`, `docs/**`, `context7.json`, `docs/docs.json`,
  `docs/index.mdx` and site indexes as applicable)
- `release-state.json` (post-publication PR only), this task file

## Required tests

As in Scope item 2, using only the pinned Node/pnpm setup from
`package.json` (`pnpm@11.22.0`) and the repository-built CLI
(`node dist/cli/index.js`). No global ACKit binary.

## Acceptance criteria

- [x] Both manifests are exactly `0.6.2`; both CHANGELOG tops are
  `## [0.6.2]` with evidenced content only; packaged README/CHANGELOG in
  the real tarball and VSIX carry `0.6.2` and no unreleased wording.
- [x] Full local gates pass (counts recorded): frozen install, lint,
  format:check, markdown, text-hygiene, typecheck, build + schema drift,
  full tests, CLI/package/Action/extension checks, parity, offline,
  config check, doctor, task doctor, skills validate, scan --ci.
- [x] Preparation PR merged at exact head; master push CI + Dogfood green
  at the merge SHA with archived evidence; tag created once on that SHA.
- [x] Release run succeeded in Marketplace -> npm -> GitHub order;
  Marketplace live version and isolated install verified.
- [x] npm: exact `0.6.2` live, `latest=0.6.2`, integrity/shasum/provenance
  present, downloaded tarball digest equals workflow-audited digest,
  clean installs pass, `@0.6.2` and `@latest` both print `0.6.2`.
- [x] GitHub: `v0.6.2` release published (not draft/prerelease), body
  matches the real 0.6.2 changelog section, re-downloaded
  `ackit-vscode-0.6.2.vsix` SHA-256 equals the workflow-audited digest.
- [x] Follow-up PR sets `publishedStable=0.6.2` with `maintenanceSeries`
  preserved; no user-facing surface still calls 0.6.2 unreleased; Docs7,
  Pages, profile README and Context7 states verified and reported;
  remaining version-sweep matches classified as valid history/floors.
- [x] Partial-publication rules honored: no workflow re-run over a live
  version, no tag movement, no overwrite; stable pointer advances only
  after all three channels verify.

## Test steps

1. Preflight (done 2026-12-28): git status/diffs/remotes, fetch,
   `origin/master`, local/remote tag, `gh repo view`, open PRs, release
   list incl. drafts, release workflow runs, npm dist-tags/versions,
   Marketplace version history via `vsce show`.
2. Read AGENTS.md/CLAUDE.md, nested instructions, ADR-0023/ADR-0029,
   `release.yml`, `ci.yml`, TASK-0159/0170/0139 evidence.
3. Frozen install + build; create this task; commit plan before code.
4. Edit versions/changelogs/docs; run the version sweep
   (`0.6.2-dev.0`, `0.6.1`, latest/stable/current claims, fixed pins).
5. Run all gates in Required tests; pack and audit tarball + VSIX in a
   clean temp directory; test changelog extraction.
6. PR -> exact-head FULL checks -> squash merge -> master CI/Dogfood;
   re-verify immobility; annotated tag push (single ref).
7. Poll Release run at short intervals; verify the three channels
   independently (Section 5 checks); on partial failure apply the
   forward-repair rules without re-publishing live versions.
8. Follow-up PR: pointer + docs sync + task completion/archive; verify
   external indexes read-only; record final git/tag state.

## Security considerations

OIDC Trusted Publishing only (no tokens/PATs in repo or workflow env);
offline-first product gates (`check-offline-egress.mjs`) must pass;
no secrets or absolute local paths in artifacts/evidence; packaged
content audited before publication because it is immutable afterwards.
Workflow permissions and secrets are not changed.

## Risks

- Packaged README/CHANGELOG cannot be fixed after tagging; all content
  fixes land before the tag.
- Registry/Marketplace propagation delays (the v0.6.1 run failed on a
  metadata-before-tarball window; the workflow now waits for audited
  bytes) can produce a partial release; forward repair only, never
  re-publish or move the tag.
- Master may advance before tagging; stop and re-verify instead of
  tagging an unverified SHA.
- Zero-step runner allocation failures on macOS jobs: record annotation
  and job id; targeted rerun (max twice) only for pre-release normal CI
  on the same SHA, never for the Release workflow.

## Rollback plan

Before tagging: revert the focused preparation commit(s). After the tag:
published artifacts and the tag are immutable — never move/delete the
tag, unpublish, or overwrite. A partial release keeps successful channels
and proceeds by the smallest evidenced forward repair under new explicit
authorization; the stable pointer advances only when all three channels
verify.

## Completion notes

Preflight (2026-12-28): clean tree on `release/ackit-0.6.2` from
`origin/master` `2b5a261`; no `v0.6.2` tag/release/PR; npm and Marketplace
latest `0.6.1`; no in-progress runs; master CI `52302271201` and Dogfood
`52302271157` green at `2b5a261`. Plan committed first (`4574cc0`).

Preparation evidence (local, evidence dir `task-0178/`): manifests exactly
`0.6.2`; built CLI `--version` prints `0.6.2`; version parity PASS (source
`0.6.2`, stable `0.6.1`); changelog extraction yields the exact `0.6.2`
section; markdown 73 files 0 issues; text-hygiene clean; offline egress
PASS; lint exit 0 (1 pre-existing warning), format:check PASS, typecheck
PASS, schema drift clean, CLI smoke PASS; full `pnpm test` 217 files /
1766 passed / 4 skipped; config check OK, task doctor OK, skills validate
4/0, `scan --ci` exit 0 (readiness 98/100), doctor exit 0 with the known
hand-owned `AGENTS.md` managed-assets refusal (CI uses the config +
task-doctor equivalents by TASK-0173 decision); Action external-consumer
smoke PASS; extension typecheck/lint/build PASS, unit tests 8 passing;
real tarball `cynrath-agent-context-kit-0.6.2.tgz` audited
(`check-npm-artifact` PASS, 879 entries) and `smoke:package` PASS; local
VSIX `ackit-vscode-0.6.2.vsix` audited (`check-vsix` PASS, 32 entries,
local SHA-256 recorded in evidence; CI-audited digest governs at release).
`release-state.json` unchanged pre-publication. Publication and
post-release synchronization evidence follows at closure.

Publication (2026-12-29): PR #55 FULL CI passed at exact head `b9874f0`
after one targeted rerun of three zero-step `macos-15-intel` jobs
(annotation: hosted runner not acquired; jobs `161793453734`,
`161793453725`, `161793453703` in run `52314503496`, evidence
`pr55-ci-mac-cancel-rerun.md`). Squash-merged to master
`c1f39182d73b3a3b2cd6e0d2ff93907fc5bbf202`. Master push CI `52470143653`
and Dogfood `52470143647` SUCCESS at that SHA (8 verify incl. Intel +
ARM64 arch steps, 4 package-smoke). Single annotated tag `v0.6.2`
(tag object `b24a8b4b461d2c7f7e54626e2e9506f38e0801e6`, peels to
`c1f39182`) pushed as one ref. Release run `52471743725` SUCCESS in
Marketplace OIDC -> npm OIDC/provenance -> GitHub Release order.

Independent live verification: Marketplace latest `0.6.2`
(publisher `Cynrath`) + isolated `--extensions-dir`/`--user-data-dir`
install reports `cynrath.ackit-vscode@0.6.2`; npm `latest=0.6.2`,
SLSA provenance attestation present, registry tarball SHA-256
`545968e26d0571b4db27a05a66c7874deaf295c1408283fe66574f1c315dd2bd`
equals the workflow-audited digest (shasum
`dd0e8f2a6dc361bf1dbe70c1d6638012230f8de1`), clean-prefix install and
empty-directory fresh-cache `npx @0.6.2` / `@latest` both print
`0.6.2` (repo-cwd npx resolves the local `node_modules` bin first,
hence the empty-directory requirement); GitHub `v0.6.2` published
(not draft/prerelease, resolves as latest), body carries the real
`0.6.2` changelog section, re-downloaded `ackit-vscode-0.6.2.vsix`
SHA-256 `2e774fb2010ea009b29f30edbd9db32e7c06eed16d4454563c9e6e1634fe1e2a`
equals the workflow-audited digest and passes `check-vsix` locally.
Local Windows Electron extension run failed before tests with a
temp-module `MODULE_NOT_FOUND` (no extension code changed in this
release; PR/master CI Electron jobs on Linux passed).

Post-release sync (this follow-up): `publishedStable` `0.6.1` ->
`0.6.2`, `maintenanceSeries` preserved; no `0.7.0` development line
started. Current-facing installs remain version-neutral, so no other
stable-claim edits were needed. One dead source link fixed:
extension README Guides pointed at a nonexistent Pages `/vscode/`
path (404; the shipped 0.6.2 VSIX is immutable and keeps it) — source
now points at the canonical Docs7 home. External states verified
read-only 2026-12-29: Docs7 production + `/llms.txt` HTTP 200;
GitHub Pages shell HTTP 200 (canonical Docs7 iframe); Context7
`/cynrath/agent-context-kit` finalized on `master`, updated
`2026-12-29T07:09:24Z`. Profile README (`Cynrath/Cynrath`) still
claimed `Latest stable: v0.6.1` — updated via its own PR flow.
Remaining sweep matches are valid history, test fixtures, minimum
floors (`VS Code ^1.90.0`, Node `>=22`) and independent package
versions (`0.6.0` workspace packages).
