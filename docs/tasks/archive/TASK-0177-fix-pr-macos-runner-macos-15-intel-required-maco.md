---
id: "TASK-0177"
title: "Fix PR macOS runner: macos-15-intel required, macos-15 ARM64 on master push"
status: completed
schemaVersion: 2
dependencies:
  []
createdAt: "2026-12-28"
completedAt: 2026-12-28
---


## Purpose

PR #54's three required macOS checks repeatedly received no runner:
CI run 52273596694 (head `c8cd438a631f6face1609c27fa3b66b5e95f8fc2`,
attempt 4) cancelled jobs 161674819981,
161674820498 and 161674820971 with zero steps after ~15 minutes on
`macos-latest`. The root cause is runner-capacity allocation for the
floating `macos-latest` label, not product code (all other required
checks and Action Dogfood pass on that head). Pin the required macOS
checks to the concrete `macos-15-intel` label so PRs get a runner,
and add real `macos-15` ARM64 jobs on `master` push only. Keep the
required check names byte-identical (`verify macos-latest / node-22`,
`verify macos-latest / node-24`, `package-smoke macos-latest`) so the
branch ruleset keeps matching, while the real runner label is proven
in the job summary and the arch step log.

## Scope

- `.github/workflows/ci.yml` — `verify` and `package-smoke` only:
  - `os` axis becomes
    `[ubuntu-latest, windows-latest, macos-15-intel, macos-15]`
    (`verify` keeps `node: ["22", "24"]`);
  - `event` axis `- ${{ github.event_name }}` plus
    `exclude: [{ os: macos-15, event: pull_request }]` so ARM64 runs
    only on `master` push;
  - job names map `macos-15-intel` → `macos-latest` (required names
    unchanged) and report `macos-15` separately;
  - `runs-on: ${{ matrix.os }}` unchanged in shape;
  - add `Verify native macOS architecture` step after setup-node in
    both jobs (`if: runner.os == 'macOS'`, bash): asserts
    `$RUNNER_ARCH/$(uname -m)/$(node -p process.arch)` equals
    `X64/x86_64/x64` for `macos-15-intel` and `ARM64/arm64/arm64` for
    `macos-15`, and writes label/version/arch to `$GITHUB_STEP_SUMMARY`;
  - YAML comment records that the `macos-latest` required names run
    on the real `macos-15-intel` label.
- `tests/contract/ci-pinning.test.ts` — replace the fixed-string
  matrix test (`covers the required matrix and hardening jobs`, the
  tautological loop with `void os`) with a behavioral test using the
  existing `parse(raw)`: per-job axes, event expression, excludes,
  names and `runs-on` are read from parsed YAML; combinations are
  expanded from the parsed axes for both events, excludes applied;
  expected runner/Node pairs and unique check names asserted against
  independently written expectations (no self-copy comparison).
- `docs/guides/ci.md` — document the real runner labels: required
  `macos-latest`-named checks run on `macos-15-intel`; `macos-15`
  ARM64 runs on `master` push only; arch step proves the label.
- Completion/evidence notes in this task; persistent evidence under
  `../agent-context-kit-evidence/task-0177/` after the push.

## Out of scope

- Ruleset/branch-protection changes, draft removal, merge, `master`
  push, tag, release, publish, workflow dispatch, version bump.
- Force-push, rerunning the old run 52273596694, blind reruns, empty
  commits.
- Changing Ubuntu/Windows coverage, scope classification
  (`needs: [scope]`, FULL/DOCS_ONLY), SHA pinning, permissions,
  frozen install, cache, concurrency, fail-fast, timeouts.
- Claiming live ARM64 proof before the first `master` FULL run
  actually executes the `macos-15` jobs.

## Affected files

- `.github/workflows/ci.yml`
- `tests/contract/ci-pinning.test.ts`
- `docs/guides/ci.md`
- `docs/tasks/active/TASK-0177-*.md` (this task)

## Required tests

- `pnpm vitest run tests/contract/ci-pinning.test.ts tests/unit/ci-scope.test.ts`
- Repo gates: lint, format:check, typecheck, build, version parity,
  `pnpm smoke:cli`, `pnpm run smoke:package`, full `pnpm test`,
  markdown/text-hygiene checks, `config check`, `task doctor`,
  `scan --ci` (per AGENTS.md validation list where applicable).
- YAML parse via the contract tests; `actionlint` if available
  (absent locally at preflight — record, do not install silently).
- After push: exact-head CI + Action Dogfood via `gh`; required-check
  names compared with the pre-change list; real labels/arch from
  `gh api .../actions/runs/{run_id}/jobs --paginate` + job logs.

## Acceptance criteria

- [x] AC-001: PR event expands to exactly 6 `verify` + 3
      `package-smoke` jobs; `master` push expands to exactly 8
      `verify` + 4 `package-smoke`; full runner/Node pairs and unique
      check names asserted from parsed YAML (behavioral, no fixed
      YAML line, no `void os` loop).
- [x] AC-002: Required names `verify macos-latest / node-22`,
      `verify macos-latest / node-24`, `package-smoke macos-latest`
      preserved verbatim; `macos-15` names distinct; Intel pairs map
      to the real `macos-15-intel` runner, ARM64 only on push to
      real `macos-15`.
- [x] AC-003: Both jobs carry the macOS-only arch step after
      setup-node with the exact expected tuples; Ubuntu/Windows do
      not execute it; Node 22 package-smoke keeps the tarball install
      + installed-CLI smoke; full Node 22/24 tests preserved.
- [x] AC-004: `needs: [scope]`, FULL classification, SHA pinning,
      least permissions, frozen install, cache, concurrency,
      fail-fast and timeouts unchanged; no skips, no fake-green, no
      `continue-on-error`, no timeout increase.
- [x] AC-005: Local gates pass on the final code HEAD (or any failure
      proven pre-existing with evidence); exact new-head CI monitored
      to completion; three Intel required checks green on the real
      `macos-15-intel` label (labels + arch step log), FULL scope,
      tarball step executed; ARM64 live status reported separately
      (code coverage now, live proof only after first master FULL).
- [x] AC-006: Focused commit pushed to
      `fix/ackit-0.6.2-stabilization` only (normal push, remote head
      verified unmoved before push); PR head SHA matches new CI head;
      evidence recorded outside the repo; no merge/release actions.

## Test steps

1. Preflight: branch/HEAD/status/PR head/remote match; no local fix
   present (verified 2026-12-28: clean tree at `c8cd438`).
2. Edit ci.yml (both jobs) + ci-pinning behavioral test + ci.md note.
3. Focused vitest (ci-pinning + ci-scope), then full local gates;
   fix failures at root, rerun affected checks.
4. `git diff`/`--cached` review + `diff --check`; focused commit;
   verify remote head unchanged; normal push.
5. Monitor new CI + Dogfood via `gh` (45–60s polls); verify required
   names, real labels, arch logs, FULL, tarball step.
6. Record evidence in this task + `../agent-context-kit-evidence/task-0177/`;
   complete/archive only with real evidence.

## Security considerations

No permission, secret, network or supply-chain surface changes:
actions stay SHA-pinned, `contents: read` stays, frozen install and
cache keys unchanged. The arch step only reads runner-provided
values and fails closed on unknown labels. No test weakening: the
behavioral test is strictly stronger than the fixed-string check it
replaces.

## Risks

- `macos-15-intel` capacity could still delay jobs; evidence must
  distinguish runner-not-acquired (job ids/labels/steps/annotation)
  from real failures. No blind rerun loop.
- Name-expression bugs could rename required checks and break the
  ruleset match; the behavioral test + post-push required-list
  comparison guard this.
- ARM64 `macos-15` first runs on master may surface real failures;
  they must fail master CI visibly (by design), not be hidden.

## Rollback plan

Revert the focused commit (ci.yml + test + guide note together);
required names and prior behavior return byte-identical. No history
rewrite, no force-push needed.

## Completion notes

Preflight (2026-12-28): clean tree at `c8cd438` == PR #54 head ==
`origin/fix/ackit-0.6.2-stabilization`; no local Intel fix existed.
Required macOS checks on run 52273596694 failed with zero executed
steps (runner never acquired); all other required checks and Action
Dogfood passed on that head. `actionlint` is not installed locally
(noted, not installed silently); YAML validity is proven by the
`yaml` parse inside the contract tests.

Local evidence on the implementation working tree (Windows host —
NOT macOS proof; macOS proof comes only from exact-head CI):

- Focused: `pnpm vitest run tests/contract/ci-pinning.test.ts
  tests/unit/ci-scope.test.ts` — 53 passed.
- `pnpm lint` exit 0 (1 pre-existing warning in
  `packages/local-tools/src/policy/session-grants.ts`, untouched);
  `pnpm format:check` exit 0; `pnpm check:markdown` 0 issues;
  `pnpm check:text-hygiene` clean.
- `pnpm typecheck` exit 0; `pnpm build` exit 0; version parity PASS;
  offline-egress PASS; `pnpm gen:schemas` produced no schema drift.
- `pnpm smoke:cli` PASS; `pnpm run smoke:package` PASS (tarball
  0.6.2-dev.0, installed-CLI smoke); `config check` OK; `doctor`
  exit 0 (known hand-owned AGENTS.md managed-asset refusal,
  TASK-0173); `task doctor` OK; `skills validate` 0 issues;
  `instructions` exit 0; `scan --ci` exit 0 (readiness 98/100).
- Full suite: `pnpm test` — 217 files, 1766 passed / 4 skipped.
- Scope classifier on the changed paths prints `SCOPE=FULL`
  (full-prefix `.github/`), so CI will run the full matrix —
  the change is FULL-selected as required.

AC-005 closure evidence (recorded 2026-12-28): implementation commit
`477394ab35eb9e0b9ed14d85b838ae58a01b0c06`
(`fix(ci): pin required macOS checks to macos-15-intel`) was pushed to
the PR branch only. CI run 52287960213
(<https://github.com/Cynrath/agent-context-kit/actions/runs/52287960213>)
attempt 1 failed on infrastructure only: the Node 22 verify and
package-smoke Intel jobs were cancelled with zero steps after
~15 minutes ("The job was not acquired by Runner of type hosted even
after multiple attempts"), while the sibling Node 24 Intel job passed
on the same head. A single evidence-based failed-jobs rerun on the
same SHA (attempt 2) succeeded; no new push was created for proof.
Attempt 2 plus carried-forward results give 12/12 required checks
green on the exact head, FULL scope, and all three required macOS
checks on the real `macos-15-intel` label with arch log lines
`X64/x86_64/x64` (Node 22 verify, Node 24 verify, package-smoke with
the tarball install + installed-CLI smoke step). Action Dogfood run
52287960045
(<https://github.com/Cynrath/agent-context-kit/actions/runs/52287960045>)
succeeded on the same head. Full local proof on this head: 53 focused
tests passed; full suite 1766 passed / 4 skipped; package smoke PASS.
The one pre-existing lint warning (untouched
`session-grants.ts` useOptionalChain) and the locally absent
`actionlint` remain recorded above, not hidden. Live ARM64 proof is
not claimed here; by design it requires the first `master` push FULL
run (`macos-15` jobs) after merge.

AC-006 closure evidence (implementation stage): the focused commit
was pushed with a normal push to
`fix/ackit-0.6.2-stabilization` only, after verifying the remote head
had not moved; PR #54 `headRefOid` matched the new CI head
`477394ab35eb9e0b9ed14d85b838ae58a01b0c06`. During that implementation
stage no merge, release, tag, publish, or workflow dispatch occurred;
that historical record stands. Persistent evidence lives outside the
repo in `../agent-context-kit-evidence/task-0177/`
(`local-validation.txt`, `ci-verdict.txt`).

Separate closure authorization (2026-12-28, after the implementation
stage): the user explicitly authorized this closure operation only —
complete and archive TASK-0177 with the evidence above, send the
closure changes to the existing PR branch in one focused commit and
one normal push, remove draft, and merge only PR #54 into `master`
via GitHub with the verified head pinned
(`--match-head-commit`), then follow the merged commit's `master`
push CI including the real ARM64 (`macos-15`) jobs to a conclusion.
This authorization does not cover release preparation, version or
CHANGELOG changes, tags, GitHub Releases, publishing, deployment,
workflow dispatch, direct `master` push, rebase, force-push, admin
bypass, ruleset changes, branch deletion, auto-merge, or a new PR.
Merge and master-CI outcomes are not recorded as complete until they
have actually been verified in the external evidence.
