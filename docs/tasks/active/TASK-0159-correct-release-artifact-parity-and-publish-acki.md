---
id: "TASK-0159"
title: "Correct release artifact parity and publish ACKit v0.6.1"
status: active
schemaVersion: 2
dependencies:
  []
createdAt: "2026-12-10"
completedAt: null
---


## Purpose

Publish the corrective patch with audited npm and VS Code snapshots. Replace the crowded README with a practical entry point and reconcile current public documentation with shipped commands.

## Scope

- Reuse open PR #50 and preserve its verified v0.6.0 synchronization. Keep the stable pointer at 0.6.0 until all publication proofs pass.
- Couple release manifests and changelog summaries. Use version-neutral installs and source-relative version semantics in current docs. Check both distribution snapshots against the candidate version, including exact example pins.
- Fix and require isolated npx verification. Audit and smoke the same tarball and VSIX used by the tag workflow. Allow bounded Marketplace propagation.
- After publication, synchronize stable state, local official CLI and extension, and hand the Pages, profile, Docs7 and Context7 verification to TASK-0139.

## Authorization

The maintainer's 2026-12-10 release request authorizes task-scoped commits and pushes, exact-head green protected PR merges, one new annotated v0.6.1 tag from verified master, normal tag-triggered OIDC publication, verified stable-pointer advancement, normal public-surface synchronization, official local installs, and deletion of this operation's temporary branches after merge verification.

## Out of scope

Dependency upgrades, tool permissions, old immutable releases, manual deployments or publication, workflow dispatch, unrelated branches, and live Office, updater or typed-delete acceptance.

## Dependencies

- No predecessor. TASK-0139 depends on the verified stable pointer and publication evidence.

## Affected files

README and its banner, current user guides and references, distribution manifests and changelogs, artifact and consumer checks, release workflow and contract tests, release-state and task evidence.

## Required tests

Release/version/pack and security contracts, real tarball and VSIX, representative documentation commands, frozen install, lint, format, typecheck, schema drift, build, full tests and CLI/package smoke, task doctor and scan. Require current-head PR and merged master CI/Dogfood, then release and live distribution checks.

## Acceptance criteria

- [ ] Current docs and README are concise, aligned to implemented commands and transport boundaries, and use compatible links and imagery.
- [ ] Exact npm and VSIX candidates pass artifact integrity and smoke. Negative checks reject stale public pins and preserve changelog history.
- [ ] Local quality, offline and task gates and exact-head PR/master CI and Dogfood pass.
- [ ] Authorized v0.6.1 tag, release run, npm latest, provenance, clean npx, Marketplace and GitHub VSIX digest agree. Stable pointer advances only after proof.
- [ ] Official local installs and unchanged Desktop profile readiness are verified where applicable. Record published README/Overview/Changelog checks and release evidence before normal task closure.

## Test steps

1. Exercise the current and stale README/Changelog fixtures and documented CLI help/smoke. Build and inspect npm and VSIX artifacts.
2. Run repository gates and verify PR/master checks by exact commit. Confirm release target absent before tagging.
3. Verify public package, Marketplace, Release and asset bytes. Synchronize stable state and verify local installs.

## Security considerations

Preserve offline analysis, optional broker and tunnel boundaries, OIDC permissions, existing checks and profile state. No credentials in artifacts or evidence.

## Risks

Packaged documentation is immutable after distribution. Registry propagation and CI can block progress. Require byte-bound validation before publication and preserve evidence on any partial release.

## Rollback plan

Before tagging, revert the scoped corrective commit if verification fails. After publication, preserve immutable artifacts and require authorization for any further corrective release. Revert public documentation changes independently if needed.

## Completion notes

Baseline: PR #50 is open at 9bd834f, master and the v0.6.0 tag resolve to d1d3a8b, and npm latest is 0.6.0. Release run 48532333082 succeeded with a passing isolated install and six failed secondary npx attempts. A clean Windows temp cwd and dedicated npm cache returned 0.6.0 using public npx.

The rendered v0.6.0 npm README contained current-facing 0.5.5
examples. Marketplace Overview already displayed 0.6.0, distinguishing
that snapshot from the npm copy. Windows and Linux with npm 11.21.3
returned 0.6.0 in fresh consumer directories; Windows explicit npm exec
also passed. The hosted runner's prior failure was not reproduced
locally. Release npx now runs in a clean cwd with a separate cache and
fails the release workflow on a wrong or missing version.

The candidate adds digest-bound distribution checks and negative tests
for stale install, Action, VSIX and changelog claims. The README keeps
download, stars, CI, release and license badges with a 21-frame GIF and
current runnable examples. The local VSIX passed the package audit and
eight extension unit tests.

Local full run: 1481 passed, 4 skipped, 5 failed. Three documentation
assertions were reconciled with the version-neutral contract and now
pass in the focused rerun. The transient Windows updater fixture cleanup
error passed on isolated rerun (8/8). The unchanged Windows hotkey
test hit Win32 1409 (already registered); the existing desktop and
transport were left running. Exact-head CI must still pass.
