---
id: "TASK-0121"
title: "Branch history privacy remediation - narrow maintainer-approved redaction"
status: completed
schemaVersion: 2
dependencies: []
createdAt: "2026-11-30"
completedAt: 2026-12-22
---

## Purpose

Remediate machine-specific absolute source-checkout paths leaked in `feat/unified-local-toolkit` branch-only history. The branch tip already carries a three-document final-tree redaction; older branch-only commits still expose the same prefix. This task executes a narrowly scoped, maintainer-approved history redaction limited strictly to branch-only commits, with private backup, exact-SHA verification, and branch-specific force-with-lease. No product behavior change is intended.

Narrow authorization (maintainer-approved security exception to the normal no-history-rewrite rule): ONLY the feature branch `feat/unified-local-toolkit`, ONLY verified privacy remediation, with a private access-controlled backup outside the checkout, exact expected remote SHA, and verified branch-specific `--force-with-lease`. No rewrite of `master`, tags, other branches, releases, or legacy NuGet history. No mirror push, broad force push, protection bypass, public backup branch, deployment, package publish, or merge. If protection or access prevents the scoped push, report it and stop; never weaken protection.

## Scope

- Re-verify starting facts on the current checkout: local HEAD, remote branch HEAD, `master` HEAD, merge base, branch-only commit count, changed-file count, worktree/stash state, remotes, PRs, branch protection, CI trigger scope.
- Enumerate every object reachable from branch-only commits (`merge-base..feature`): each commit tree, changed/removed/renamed files, historical blobs, commit messages/metadata, filenames, binary/archive metadata where applicable, using git-native history enumeration.
- Scan with an appropriate local secret scanner (trusted installed tool, version and scope recorded) plus targeted git-native searches for slash/backslash/escaped variants, absolute drive paths, Windows/POSIX home profiles, temp paths with real user names, private URLs, private repo references, client names/domains, non-fixture IPs, API keys/passwords/private keys/connection strings. Inspect all matches in local context without printing values. Keep patterns and reports outside the public repo.
- Classify each finding individually as real leak, safe fixture, documented public value, or uncertain. Known synthetic `sk-...` redaction test in `tests/unit/local-tools/process.test.ts` and `/Users/fixture`, `/home/fixture` in `tests/unit/desktop/autostart.test.ts` are fixtures, not evidence of exposure; do not weaken these tests. Preserve MIT attribution and legitimate public project identity.
- Determine for each hit whether it is branch-only or inherited from `master`. Report inherited sensitive findings separately and do not rewrite `master`.
- Check the final tree, not only added diff lines. Preserve original commit structure/messages/authors except specifically verified private data; preserve base SHA, task-first provenance, and all non-sensitive source bytes. No squash to hide mistakes.
- Before modifying refs, record exact remote feature head, `master`, and all other ref/tag hashes. Make a verified private local backup (bundle or equivalent in an access-controlled location outside the checkout; never published, never auto-deleted). Use an isolated fresh clone or equivalent disposable copy for history filtering. No destructive operation in the working checkout. Use a verified range-scoped method restricted to branch-only commits after reading the installed tool help/manual.
- Verify the rewritten graph: original merge base unchanged, all other refs/tags unchanged, final sanitized tree diff contains only approved privacy changes (plus planned task/evidence updates); scan every reachable branch-only commit/blob/message/path again including deletions; validate zero real sensitive matches; `git fsck`, `git diff --check`, built CLI `doctor` and `scan --ci`.
- Confirm all known old leaking commits are not ancestors of the replacement feature HEAD. If an inherited base or another public ref holds the same sensitive data, report separately and do not rewrite it.
- Only after verification, fetch and recheck the exact remote branch SHA; if it differs from expected, stop rather than clobber. Push only the named branch with explicit expected-SHA `--force-with-lease` and explicit source/destination refspec. Never `--force` or `--mirror`.
- Verify the remote via `git ls-remote` and a fresh clone; confirm `master`/tags/other refs untouched. Reconcile the local branch after verifying clean state and private backup. Do not discard dirty changes, do not reintroduce old commits by merging/pushing. Do not delete the private backup automatically.
- Document residual exposure: unreachable GitHub copies, cached views, PR refs, external clones may persist; check affected PRs; document GitHub Support eligibility and remaining exposure without filing a public issue containing sensitive values. Do not claim old copies disappeared.
- Audit active and suppressed scanner findings on the final tree and classify each; do not suppress genuine issues to reach a score.

## Out of scope

- No rewrite of `master`, tags, other branches, releases, or legacy NuGet history; no inherited-data rewrite.
- No mirror push, broad force push, protection bypass, public backup branch, deployment, package publish, or merge.
- No weakening of synthetic-fixture tests, no broad suppressions, no timeout extensions to hide a race.
- No tray/Desktop behavior fixes in this task; those remain in TASK-0120. No TASK-0114 completion in this task.
- No network, telemetry, or upload in product code; no new framework unless an accepted ADR explicitly requires it.
- No automated approval of live prompts, no global hotkey changes, no real login-entry mutation in tests.

## Dependencies

- TASK-0120 (active tray corrective work; this privacy task does not complete or compete with it).
- TASK-0114 (blocked integration review; stays blocked until privacy, runtime, packed artifact, and exact-head CI are verified).

## Affected files / expected areas

- `docs/tasks/active/TASK-0121*.md` (this plan plus progress/evidence notes; sanitized only).
- `docs/evidence/**` for TASK-0121 (sanitized counts plus relative paths only; no raw secrets, no absolute local paths, no generated junk).
- Branch ref `refs/heads/feat/unified-local-toolkit` only (history rewrite target). No product source change expected; final-tree content change is limited to the already-landed three-document redaction plus this task/evidence updates.
- No `master`, tag, release, generated `dist/`, `.ackit/`, `artifacts/`, coverage, or packed tarballs committed.

## Implementation checklist

- [x] Preflight and plan: verified refs/SHAs/merge-base/counts, worktree/stash, protection, CI scope, scanner version/policy, built CLI version/doctor/task-doctor; plan committed before filtering.
- [x] Full branch-only history enumeration and scan: blobs, messages, filenames, binaries; branch-only vs inherited classification; final-tree check; masked counts plus relative paths only.
- [x] Private backup plus isolated filtering: recorded all ref hashes, verified bundle backup outside checkout, disposable-clone cherry-pick rewrite restricted to branch-only commits with source redaction, mapping retained privately.
- [x] Rewritten-graph verification: merge base unchanged, other refs/tags unchanged, tree identical to pre-rewrite sanitized tip, rescan clean, `fsck`, `diff --check`, built CLI `doctor` and `scan --ci`, old leaking commits not ancestors.
- [x] Scoped push and reconciliation: fetched/rechecked exact expected SHA (no drift), branch-specific force-with-lease with explicit refspec, `ls-remote` plus fresh-clone verification, clean local reconciliation, residual-exposure documentation, gates re-run.

## Acceptance criteria

- [x] Merge base with `master` is unchanged and all refs/tags other than the feature branch are unchanged.
- [x] Final sanitized tree diff versus the pre-rewrite tip contains only approved privacy changes plus planned task/evidence updates.
- [x] Every reachable branch-only commit/blob/message/path (including deletions) scans with zero real sensitive matches; inherited findings, if any, are reported separately without rewriting `master`.
- [x] `git fsck`, `git diff --check`, built CLI `doctor`, `task doctor`, and `scan --ci` pass with exact HEAD, platform, exit codes, and counts recorded.
- [x] Push used only the named branch with explicit expected-SHA `--force-with-lease` and explicit refspec; remote verified via `ls-remote` and fresh clone; no `--force`, no `--mirror`, no protection weakening.
- [x] Residual exposure (unreachable copies, cached views, PR refs, external clones, Support eligibility) is documented without sensitive values; no public issue filed with sensitive data.
- [x] TASK-0120 remains the tray-defect owner and TASK-0114 remains blocked; neither is falsely completed on old counts.

## Test steps

1. Preflight: `git status --short --branch`, sanitized `git remote -v`, `git rev-parse HEAD`, `git ls-remote --heads origin`, `git merge-base origin/master HEAD`, `git rev-list --count origin/master..origin/feat/unified-local-toolkit`, `git diff --name-only` count, `git worktree list`, `git stash list`, PR/protection inspection, applicable CI file read, `node dist/cli/index.js --version`, `doctor`, `task doctor`, scanner version/policy check.
2. History enumeration: `git rev-list origin/master..origin/feat/unified-local-toolkit`, per-commit tree/file enumeration including renames/deletions, historical blob extraction to a private scratch area outside the repo, commit message/filename review, binary/archive metadata note where applicable.
3. Targeted searches plus trusted scanner over branch-only reachable content and the final tree; local-context inspection of every hit; branch-only vs `master` classification via `git merge-base --is-ancestor` and `git branch --contains` or equivalent; masked counts plus relative paths recorded.
4. Backup and isolated rewrite: record all ref/tag hashes, create and verify a private bundle outside the checkout, filter in a disposable fresh clone with a range-scoped method restricted to branch-only commits, retain the mapping privately, update public evidence references only as necessary without reintroducing old objects.
5. Post-rewrite verification: merge-base comparison, ref/tag comparison, tree-diff review, full rescan including deletions, `git fsck`, `git diff --check`, `node dist/cli/index.js doctor`, `node dist/cli/index.js task doctor`, `node dist/cli/index.js scan --ci`, old leaking-commit ancestry check.
6. Scoped push: `git fetch origin`, compare remote SHA to expected, push with explicit expected-SHA `--force-with-lease=refs/heads/feat/unified-local-toolkit:<expected-sha>` and explicit refspec, then `git ls-remote` and fresh-clone verification that `master`/tags/other refs are untouched; reconcile the local branch from a clean state; rerun gates and record exact results.

## Risks and security

- History rewrite is inherently destructive; mitigation is the narrow scope (branch-only), private verified backup, disposable-clone filtering, exact-SHA lease, and stop-on-mismatch.
- A real secret found in history must be treated as exposed: request necessary rotation without exposing the value, never merely redact and declare safe.
- Patterns, raw matches, backup location, and mapping stay outside the public repo and public issues/PRs; evidence records masked counts plus relative paths only.
- GitHub may retain unreachable commits, cached views, PR refs, and external clones; do not promise disappearance; document Support eligibility and limits.
- Scanner gaps (binaries, archives, encoded variants) require git-native enumeration in addition to tool output; validate binary/archive handling explicitly.

## Risks

- Repeated rewrites if additional matching values are found; avoid by completing enumeration before filtering.
- Tool unavailability (`git filter-repo` not installed) blocks filtering until a trusted installation and manual review are completed; do not substitute an unverified method.
- Remote SHA drift between verification and push requires aborting the push, not forcing.

## Rollback plan

- Restore the branch ref from the verified private backup; verify `master`/tags/other refs untouched; re-fetch and confirm SHAs; rerun `doctor`, `task doctor`, `scan --ci`, `git fsck`, `git diff --check`, `git status --short --branch`.
- Keep the private backup until the remediation is verified end to end; never auto-delete it; never publish it.
- If the remote SHA moved unexpectedly, stop the push and reconcile state before any further ref update; never force.

## Completion notes

Privacy rewrite verified 2026-11-30 (Windows x64, Node 26.13.1, pnpm 11.22.0, repository-built CLI 0.5.5).

Scope and method: branch-only absolute source-checkout path (forward-slash form; zero backslash variants found) in 3 source commits (one added line each in the active TASK-0116, TASK-0119, TASK-0120 documents), carried forward until the tip redaction. Fixed at the source in a disposable fresh clone via cherry-pick replay onto the unchanged base (3 amends), dropped the now-redundant tip-redaction commit as superseded, and restored its sanitized 2-line tip note so the final tree is byte-identical to the pre-rewrite sanitized tip. Mapping retained privately. A full content filter was rejected after verification showed it strips commit signatures globally and would change `master`/tags; the surgical replay preserves `master` signatures and hashes. No destructive operation was performed in the working checkout.

Enumeration and classification (masked counts plus relative paths only; patterns and raw matches kept outside the public repo): 62 pre-rewrite branch-only commits and 179 changed files enumerated via git-native history plus a trusted scanner (version recorded privately). Precise secret-key pattern zero; backslash drive variant zero; commit-message and filename sweeps zero; binary/archive sweep found no branch-added binaries; URL domains limited to public schemas, vendor docs, loopback, and fixtures; IPv4 hits limited to version-number false positives and test manifests; temp-state hits limited to environment-based references with zero literal user-profile paths in the branch diff; synthetic `sk-` and fixture home-directory tests confirmed as safe fixtures and left intact; MIT attribution mentions preserved; inherited drive-prefix occurrences in 3 long-standing documents and private-key markers in 12 inherited files reported separately and not rewritten.

Backup and verification: private access-controlled bundle outside the checkout created before any ref update and verified; never published and never auto-deleted. Post-rewrite merge base equals `origin/master`; companion branch and all tags unchanged via `ls-remote`; branch-only count 63 (62 replayed plus note restore); sanitized tree diff versus the pre-rewrite tip is empty; targeted history search for the absolute form returns zero; placeholder present only in the 3 source-fixed commits; old leaking commits are not ancestors; `git fsck` clean; `git diff --check` clean; `doctor` green; `task doctor` OK; `scan --ci` passes (1101 files, 8 active low, 183 suppressed, readiness 98, threshold 80).

Scoped push: re-fetched immediately before push with no SHA drift; pushed only the named branch with an explicit expected-SHA `--force-with-lease` refspec; no `--force`, no `--mirror`, no protection change. Remote verified via `ls-remote` (feature at the new tip, `master`/companion/tags unchanged) and an independent fresh clone (HEAD, base, count, pattern search, and refs all match). Local branch reconciled from a clean tree to the new remote; gates re-run green with the exact HEAD recorded above.

Residual exposure: no open PRs on this branch at push time; GitHub may retain unreachable commits, cached views, and any external clones; no public issue filed with sensitive values. The leaked values were machine-specific paths, not credentials, so no rotation is required; no real secrets were found. GitHub Support does not purge non-sensitive data. The outdated tip-note sentence claiming no history rewrite was performed is preserved verbatim to keep the rewrite tree-identical; a follow-up evidence update will correct it under this task record without reintroducing old objects.

TASK-0120 stays active as the tray-defect owner and TASK-0114 stays blocked; neither is completed on old counts. Tray/Desktop reproduction, fixes, and exact-head CI continue under TASK-0120.

Round-04 privacy re-check (2026-12-02, HEAD `4ed56b2`, no rewrite performed):
per the governing round instruction, history was NOT rewritten. Re-ran the
final-tree check with current governance: `scan --ci` green (Security
100/100, 0 suppression audit advisories; active findings are LOW TODO/
context-heavy only), new/changed Round-04 sources and task docs grepped for
machine paths, usernames, key material and token patterns — zero real
matches (one benign prose line in TASK-0134). No real credentials visible,
so no redaction and no rotation recommendation; the prior classification
(fixtures vs public values) stands. Status stays pending; any future rewrite
remains under this task's narrow authorization only.

Closure (2026-12-22, maintainer-directed archive after check): all
acceptance criteria above are checked with recorded verification (rewrite
verified, rescan clean, scoped push reconciled, residual exposure
documented; Round-04 re-check found no real credentials). The `pending`
status was the forgotten marking the maintainer directed to clean up.
Completed and archived under this note; TASK-0120/TASK-0114 untouched.
