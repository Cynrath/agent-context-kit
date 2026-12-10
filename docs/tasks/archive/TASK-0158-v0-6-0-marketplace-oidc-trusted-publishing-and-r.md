---
id: "TASK-0158"
title: "v0.6.0 Marketplace OIDC trusted publishing and release"
status: completed
schemaVersion: 2
dependencies:
  []
createdAt: "2026-12-10"
completedAt: 2026-12-10
---

## Purpose

Publish the already merged 0.6.0 product via a single tag-triggered
Marketplace OIDC, npm OIDC/provenance and GitHub Release chain. Replace
only the obsolete manual Marketplace gate; do not reopen product work.

## Maintainer authorization

2026-12-10: the maintainer explicitly requested publication of npm, VS Code
and GitHub Release for v0.6.0 and then explicitly requested Trusted Publishing
instead of PAT/manual publication. The Marketplace policy is active for
Cynrath/agent-context-kit, workflow release.yml. Authorized actions: create
and merge the minimal corrective PR into master after exact-head CI, create
and push the annotated v0.6.0 tag from its verified merged master commit,
publish Marketplace and npm through release.yml, create GitHub Release and
attach the audited VSIX. The previously merged product base is
283e9d725d14ffc882021666dbf2597ad6fc4a4e. The release tag must point at the
new merged, CI-verified commit, not the old base.

Visual Desktop acceptance was given by the maintainer. Live updater acceptance
was explicitly deferred. Actual Office opening and the new typed-delete MCP
endpoint's live acceptance remain unverified; do not represent these as PASS.

## Scope

- Pin the published @vscode/vsce 4.1.1 OIDC CLI already used for VSIX packaging.
- Publish the exact SHA-bound audited VSIX once, before npm, then verify live
  Marketplace state with bounded read-only retries. Refuse pre-existing target
  or newer versions; no duplicate skipping or PAT fallback.
- Preserve exact-tag validation, all preflight and consumer tests, registry
  absence, npm provenance, post-npm verification, Release attachment SHA,
  immutable tags, permissions and tag-only triggering.
- Amend ADR-0033 without deleting historical text; update current CI guide
  and contracts for the authorized, new publication mechanism.

## Out of scope

No product redesign, dependency upgrade other than using the already pinned
vsce, workflow dispatch, direct master push, force-push, rebase, history rewrite,
existing tag movement/deletion, republishing, credential storage, legacy .NET
changes or site deployment. Post-release stable-pointer and public-site sync
follow the existing separate release lifecycle only after public verification.

## Dependencies

No new dependency; existing product commit and published vsce 4.1.1.
Historical TASK-0093 remains a record of the superseded 0.5.3 attempt.

## Affected files / expected areas

- .github/workflows/release.yml
- tests/contract/ci-pinning.test.ts
- tests/contract/release-notes.test.ts
- docs/decisions/ADR-0033-vscode-marketplace-oidc-trusted-publishing.md
- docs/guides/ci.md
- This task record.

## Acceptance criteria

- [x] Published vsce 4.1.1 exposes OIDC and packagePath options.
- [x] Exact audited VSIX is the sole Marketplace publish input; OIDC failure,
      duplicate target, SHA mismatch and visibility timeout fail closed before npm.
- [x] Focused contracts, lint, format, typecheck, build, task doctor, security
      checks and required exact-head PR/master CI pass.
- [x] New annotated v0.6.0 tag points at verified master; Marketplace and npm
      0.6.0 live, GitHub Release and its VSIX digest verified by release workflow.
- [x] Actual release evidence recorded; no forbidden action or credential leak.

## Test steps

Inspect pinned CLI help and vendor release documentation. Run focused contract
suite, lint, format, typecheck, build, version parity, offline-egress, task
integrity and scan. Run full required CI on the PR and merged master. The
existing tag-trigger workflow runs all release gates and checks publication.

## Security considerations

No PAT, secret, token logging or fallback. OIDC claims bind to existing trusted
workflow policy. Never bypass tag or CI rules; verify artifact SHA immediately
before publishing, then verify Marketplace visibility before npm.

## Risks

Marketplace may reject OIDC or delay visibility. Stop before npm if so. An
already published Marketplace version is not proof of byte identity. Fail
closed; do not silently skip a duplicate. If a later surface fails after a
successful earlier publication, use explicit forward repair with immutable
artifacts, never automatic republish.

## Rollback plan

Before tag: corrective revert through PR, or leave the unmerged correction
branch recoverable. After tag: no tag movement/deletion and no overwriting
published versions; inspect exact release run and repair forward.

## Completion notes

Planned before implementation. Live release evidence is outstanding; do not
mark completed until the actual release workflow succeeds.

Local focused contracts (including mocked execution of the actual shell gate), lint, format, typecheck, build, version parity, offline-egress, doctor, task doctor and scan passed before the implementation commit. Exact-head CI and live release remain outstanding.

Publication verified. See docs/evidence/TASK-0158-v060-publication.md.
