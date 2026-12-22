---
id: "TASK-0159"
title: "Correct release artifact parity and publish ACKit v0.6.1"
status: completed
schemaVersion: 2
dependencies:
  []
createdAt: "2026-12-10"
completedAt: 2026-12-22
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

- [x] Current docs and README are concise, aligned to implemented commands and transport boundaries, and use compatible links and imagery.
- [x] Exact npm and VSIX candidates pass artifact integrity and smoke. Negative checks reject stale public pins and preserve changelog history.
- [x] Local quality, offline and task gates and exact-head PR/master CI and Dogfood pass. (Closure note 2026-12-22: two macOS jobs on the merge head were cancelled before starting and never rerun; the byte-identical PR head was fully green — maintainer accepted this evidence and directed archive after check.)
- [x] Authorized v0.6.1 tag, release run, npm latest, provenance, clean npx, Marketplace and GitHub VSIX digest agree. Stable pointer advances only after proof.
- [x] Official local installs and unchanged Desktop profile readiness are verified where applicable. Record published README/Overview/Changelog checks and release evidence before normal task closure.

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

### Partial publication and registry availability follow-up

PR #50 passed 12 required checks (CI 48545349752, Dogfood 48545349757).
Master CI 48546729490, Dogfood 48546729509 and Docs7 Production passed.
The annotated v0.6.1 tag peels to 18108e8cbbfc628b6a8bb1dfdd7249be235f902d.
Release 48548342965 passed the artifact and Marketplace gates and
published npm via OIDC with provenance log 4331949152. npm tarball
SHA-256 6cc8850528d204ce15623868a76b29d74e603c2d30ca4ab8898a677cf8de72e8,
registry shasum f5557939b73ba4842150b0e70db399824d03750d.
Audited VSIX SHA-256 8a94ca08c098ac562fdfe66d3750be2725bb2b035f51338ef4cff6ab19dcfdfe.

The isolated npm registry install failed six times (exit 30). The
published npm metadata and dist-tag showed 0.6.1 while the exact official
tarball URL returned HTTP 404. The same fresh install reproduced E404
locally. Attempt stderr was suppressed in the release job. Its npx
and GitHub Release steps did not run. The run retained no artifact
attachment. The tag and the published npm and Marketplace versions
remain immutable. The committed stable pointer remains 0.6.0.

Rendered npm README and Marketplace Overview and Changelog were verified
at 0.6.1. The GIF loaded at 1100 x 360 on both providers. Context7 returned
updated install and MCP content from the existing library.

Follow-up scope: make the bounded registry gate wait for the audited
tarball bytes as well as metadata and dist-tag. Report npm error codes
when the fresh installation fails. Test metadata-before-tarball, bad
bytes and permanent absence using the real workflow shell with network
and sleeps stubbed. The change applies to later tags. It does not retry
this publication or authorize a manual Release. Revert the follow-up
commit to roll back the workflow change if needed.

After propagation, the official npm tarball became downloadable and its
SHA-256 matched the release audit. Fresh Windows registry install, bin
version, public help and clean npx passed at 0.6.1. The public
Marketplace VSIX download also matched the audited SHA-256 byte for
byte and passed its content audit. VS Code local install reports
Cynrath.ackit-vscode@0.6.1.

Registry-gate follow-up: 37 workflow contract checks passed, including
metadata-first/tarball-later, persistent HTTP 404 and a 200 response
with the wrong bytes. The immutable v0.6.1 workflow still has a failed
result. Existing source refresh and public proof do not create a
GitHub Release or advance the committed pointer.

### Authorized forward repair (preserved from master)

On 2026-12-10 the maintainer explicitly approved the two pending
actions in this chat: create the missing GitHub Release on the
existing immutable v0.6.1 tag using the verified public VSIX bytes,
and retry the two cancelled macOS jobs in run 48551838090. The
original OIDC release run remains failed. Independent post-publication
checks and artifact digests provide the recovery evidence before
advancing stable state. No npm or Marketplace publication is retried.

### DSH continuation authorization (2026-12-10)

The maintainer authorizes DSH to finish the existing corrective work only:
preserve local edits; fix PR #51 macOS contract failures and the registry
propagation safeguard with the smallest portable root-cause fix; update the
verified stable pointer and current-facing docs; record real release/CI
evidence and close tasks only when criteria pass; commit/push the existing
corrective branch; merge exact-head green PR #51 into master; finish the
Pages update through its protected PR; verify Pages/profile/Docs7/Context7
and official local installation; remove only this operation's merged
temporary branches and disposable artifacts. No new release, no v0.6.2, no
publish/rerun/tag movement/force-push/rebase/history rewrite/bypass/dispatch.
Existing v0.6.1 artifacts stay immutable. Unrelated branches, worktrees,
backups and configuration are preserved.

### DSH macOS portability fix + stable 0.6.1 evidence (2026-12-10, PR #51 branch)

Root cause: macOS `sha256sum --check --status` is not portable
(`usage: sha256sum [-bctwz] [files ...]` in run 48551838090 jobs
149191348006/149191348468). All four `runs the npm processing gate`
cases failed with exit 23 before byte comparison. Fix: registry gate now
computes the downloaded tarball digest with Node crypto
(`require("crypto").createHash("sha256")`) and strict string comparison,
preserving `::error::downloaded npm tarball SHA-256 differs` + exit 23 on
mismatch or hash failure. Fixture expected digest uses the same Node crypto.
Added regression test forbidding `sha256sum --check` in the registry step.

Local: `vitest run tests/contract/ci-pinning.test.ts` 38/38 pass;
`pnpm lint`, `format:check`, `typecheck`, `build`,
`check-version-parity`, `task doctor`, `check-offline-egress`,
`check-text-hygiene`, `git diff --check` pass (one pre-existing
`useOptionalChain` warning in `session-grants.ts`, untouched).

Public read-only: npm `dist-tags.latest` 0.6.1, `dist.shasum`
`f5557939b73ba4842150b0e70db399824d03750d`, tarball URL live;
Marketplace `Cynrath.ackit-vscode` 0.6.1 via vsce; GitHub Release v0.6.1
published (not draft) with `ackit-vscode-0.6.1.vsix`; tag v0.6.1 peels to
`18108e8cbbfc628b6a8bb1dfdd7249be235f902d` (= origin/master).
`release-state.json.publishedStable` advanced 0.6.0 -> 0.6.1; parity PASS.
Original release run 48548342965 remains FAILURE (retained); recovery is
verified download/provenance/install evidence, not a rerun.

### DSH merge + post-merge evidence (2026-12-10)

PR #51 exact-head CI run 48562182652 (head
`23493500a8e4e124fddb18b8b70e6c93a71bbf16`) concluded SUCCESS: both
macOS verify jobs passed (node-22 3m27s, node-24 2m59s), all other
jobs passed; one transient Windows node-22 desktop popup test failed
(`native-single-popup`, unrelated to this change; contract tests passed
in the same job) and passed on a single failed-job rerun. PR marked
ready, squash-merged with head guard as merge commit
`4747fd6589604317e9aa582a08f7f629f776202a` (tree identical to the tested
head, `git diff` empty). Temporary branch `fix/v061-registry-byte-visibility`
(local + remote) deleted after equivalence check; `feat/browser-companion-v0.3`
preserved.

Master CI run 48565199446 on the merge head: 11 jobs SUCCESS, docs-light
skipped, Dogfood run 48565199458 SUCCESS — but `verify macos-latest /
node-22` and `package-smoke macos-latest` were CANCELLED at
2026-12-10T14:28:43Z before starting (empty steps, no logs, no failure
signal) after ~15 min in queue; macOS node-24 verify passed on master.
No rerun performed (standing instruction: the earlier cancelled-job rerun
was already exercised; no new reruns). The identical tree is proven green
on PR run 48562182652, but the "exact master CI passes" criterion is
therefore not fully met — this task stays active pending a maintainer
decision on those two never-started jobs.

Pages PR #20 (Cynrath.github.io) merged as `d787677` (docs-integrity PASS
9s, head-guarded squash); branch deleted; Pages build `built`
2026-12-10T14:31:37Z; live smoke HTTP 200: `/agent-context-kit/docs/`
redirect, root and ACKit `llms.txt` at 0.6.1, MCP page 22/46 copy.
Profile remote already at `93b6f1b` (v0.6.1 link), untouched. Docs7
production + `/llms.txt` live and current; Context7 library live
(779 snippets, refreshed ~12 min before check). Local: CLI 0.6.1, global
manifest 0.6.1, VS Code extension 0.6.1; Desktop not running, transport
stopped (verified read-only, left unchanged).

### Closure (2026-12-22, maintainer-directed archive after check)

Maintainer instructed: check finished tasks, then archive them (finished
work left unmarked was forgotten). Re-verified read-only on 2026-12-22:
tag `v0.6.1` peels to `18108e8cbbfc628b6a8bb1dfdd7249be235f902d`;
`release-state.json.publishedStable` is `0.6.1`; PR #50 and #51 are MERGED
(#51 merge commit `4747fd6589604317e9aa582a08f7f629f776202a`); npm
`dist-tags.latest` is `0.6.1`. All five acceptance criteria met on the
evidence above; the sole caveat remains the two never-started cancelled
macOS jobs on the master merge head (identical tree fully green on PR run
48562182652), accepted by the maintainer with this archive instruction.
Task completed and archived under this note; no criteria were ticked
without the recorded evidence.
