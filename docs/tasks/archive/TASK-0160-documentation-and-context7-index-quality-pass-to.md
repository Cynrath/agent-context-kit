---
id: "TASK-0160"
title: "Documentation and Context7 index quality pass toward 95+ (local only, no publishing)"
status: completed
schemaVersion: 2
dependencies:
  []
createdAt: "2026-12-22"
completedAt: 2026-12-22
---

## Purpose

Improve the current documentation and the Context7 indexing configuration of
this repository toward a 95+ quality target, fixing only verified defects at
their source (canonical doc, guide, example, config, or test), adding durable
offline regression tests, and measuring improvement with a fixed local
100-question evaluation set. Starting point was recorded before any edit:
branch `master`, HEAD `859bbb983816a4c9a0410cd2d35f059ba217d77b`, clean tree,
`package.json` version `0.6.1`, Node v26.15.1 (>=22), pnpm 11.22.0 (matches
`packageManager`). A historical snapshot (Context7 library
`/cynrath/agent-context-kit`, benchmark 77.13/100, completeness weakest, panel
211 vs API 774 snippets) is treated as history, not as a current claim; the
live score is NOT measured in this task and must not be predicted.

## Authority boundary (binding)

Local implementation and verification only. The user reviews results with
ChatGPT first; publishing requires a separate, explicit, per-action
authorization later. Therefore in this task: no push, no PR/draft/issue/comment/
merge/tag/GitHub Release, no npm/NuGet/Marketplace publishing, version bump,
workflow dispatch, remote CI trigger, or publishing-preparation (dry runs of
publish commands included). Isolated local tarball smoke (`smoke:package`) is
allowed. No Context7 panel Save/Switch/Refresh/re-index/benchmark/Fix/Claim or
settings change; no Docs7/Pages/live-site change. No new paid/cloud work. Stay
on `master`; local focused Conventional Commits only (plan first per
AGENTS.md Rule 3), never including pre-existing user changes (tree was clean at
start). No reset/clean/stash/rebase/force/history rewrite.

## Scope

- A: CLI reference parity (`docs/reference/cli.md`) vs `src/cli/program.ts`,
  sub-registrations, real parser/help, defaults, exit codes, error contracts.
- B: Task/intent/workflow/checkpoint/evidence/drift/policy/verification guides;
  success + rejection paths verified in isolated temp Git fixtures.
- C: Install, existing-repo init/sync, instruction files, agent integrations,
  CI usage, monorepo; user-file preservation proven by byte-level tests.
- D: SDK/MCP/provider surfaces and editor extensions; examples matched to real
  exports and tool schemas.
- E: `context7.json`, Docs7 (`docs/docs.json`) config, deployment guide,
  index scope/navigation; include/exclude report with concrete paths.
- F: context-budget/pack/optimize/scan, security, architecture, benchmark and
  remaining concept docs; claims verified against real output.
- G: Permanent offline regression tests (CLI/config parity, allowlisted example
  execution, workflow behavior, index/link model) wired into the existing
  Vitest/pnpm/CI setup without touching publish jobs/permissions/triggers.
- H: Fixed 100-question local evaluation set (10 install, 20 CLI, 10 config,
  10 context optimization, 10 agent integration, 10 tasks, 10 MCP/SDK,
  10 security/troubleshooting, 10 evidence/verification), including the three
  diagnostic questions verbatim; baseline measured on the starting tree and
  re-measured on the final tree with the same tool.
- README family, feature index, shared navigation, instruction sync, package
  scripts and every remaining current doc classified as inspected / fixed /
  generated / historical / out-of-scope-with-reason.

## Out of scope

- Any publishing, release, remote, or Context7/Docs7 panel action (see
  Authority boundary).
- Changing product behavior, security policy, or public API merely to match a
  doc; if docs reveal a product defect, report it with an isolated reproduction
  instead of silently changing production code.
- Rewriting historical records (CHANGELOG history, archived tasks, old ADRs,
  `docs/v0.2.0/**`, `docs/rebuild/**` evidence) or completed task records.
- Retroactively editing historical evidence; keyword stuffing or duplicating
  the same text across pages to game snippets.

## Dependencies

- None blocking. Official Context7 schema/docs read 2026-12-22 (already
  verified: `excludeFolders` wins over `folders`; simple folder names match at
  any depth; with `folders` set, root README files are always included).

## Affected files / expected areas

- Docs: `README.md`, `docs/guides/**`, `docs/reference/**`, `docs/concepts/**`,
  `docs/architecture/**`, `docs/security/**`, `docs/benchmarks/**` (current
  pages only), `docs/index.mdx` if it is a current entry page.
- Config: `context7.json`, `docs/docs.json`, possibly `ackit.yml` examples.
- Tests/fixtures: new files under `tests/contract/` (doc/index/example parity)
  plus shared temp-repo helpers; evaluation dataset kept OUTSIDE indexed docs
  (e.g. `tests/eval/` or `scripts/`-adjacent test data, decided by convention).
- CI: `.github/workflows/ci.yml` only if the new tests are not already covered
  by the existing `verify` job (no publish/release/permission/trigger edits).
- This task file (evidence + completion notes).

## Acceptance criteria

- [x] AC-001 Every current doc inventoried and classified; verified defects fixed at source; the three diagnostic questions each answered completely in one canonical section (prereq, cwd, exact commands, expected result, side effects, errors/recovery).
- [x] AC-002 `context7.json` conflict removed with official semantics proven by tests (docs/benchmarks/public-evidence.md included; root benchmarks fixtures excluded; no unintended folder pulled in); root README effect documented; historical ADRs kept on disk, not indexed blindly.
- [x] AC-003 CLI/config/API parity tests derive truth from real registrations/schemas (both directions: missing-in-docs and invented-in-docs), not from comparing a generated list to itself.
- [x] AC-004 Allowlisted markdown examples execute against the local CLI in isolated temp repos (separate HOME/config/cache, local Git identity, timeout, cleanup); non-executable/external blocks counted with reasons.
- [x] AC-005 Workflow/init/sync/pack/scan-threshold behaviors covered by positive+negative tests (wrong bundle extension and missing evidence really fail; no `--force` bypass; fixture verdicts never presented as real approval).
- [x] AC-006 Index/link tests: schema validity, include/exclude examples, parent-exclusion priority, basename collisions, broken links/anchors, case sensitivity, duplicate headings, broken code fences; remote link checks NOT required in offline CI.
- [x] AC-007 100-question evaluation measured before and after with the same tool; target >=96/100 complete local answers with zero missing critical scenarios; failures fixed and re-measured; unevaluated/semantic items reported separately; no question silently dropped; local score never presented as the official Context7 benchmark.
- [x] AC-008 Full local gate run with recorded results: lint, format:check, typecheck, build, test, smoke:cli, smoke:package, CLI --version/config check/doctor/task doctor/skills validate/instructions/scan --ci, git diff --check (plus gen:schemas diff review if schema surface changed).
- [x] AC-009 Final review pass: no false security advice, no broken example, no out-of-scope doc churn, no fake-positive test, no publish risk; findings recorded with severity + file/line; high-severity issues fixed and retested.
- [x] AC-010 Task evidence/checkpoint/completion synchronized per repo rules; local commits only (no push/PR/release); final Turkish review report delivered; work stops for joint user+ChatGPT review. (Follow-up 2026-12-22: user authorized branch push + PR + conditional merge for this work; TASK-0159 was verified finished and archived by maintainer instruction, unblocking this closure.)

## Test steps

1. Baseline: record git state; run `node dist/cli/index.js --version|doctor|task doctor|scan --ci` (done at start: all pass, scan readiness 98/100, 7 LOW findings pre-existing).
2. Build the 100-question dataset + evaluator BEFORE doc edits; measure baseline on starting tree (starting tree was clean, so baseline == HEAD tree).
3. Audit areas A-F against real CLI/source in isolated temp fixtures; fix canonical sources only.
4. Add regression tests (G) with a demonstrated fail-on-old-state / pass-on-fixed-state for each critical defect group.
5. Re-run evaluation (H) on final tree; fix remaining failures while fixable; report separately what could not be auto-verified.
6. Run the full final gate (AC-008) fresh after last edit; review complete diff from starting SHA.

## Security considerations

Offline-first: new tests must be network-free, deterministic, and runnable on a
clean checkout. No real secrets in fixtures; use obviously fake values only
where a scrubbing path must be exercised. Tests must not write into the repo
under test (isolated temp repos, separate HOME/config/cache). No telemetry, AI
service, or new runtime dependency without justification. User-file safety
(AGENTS.md/managed blocks) proven by byte comparison, not assertion text.

## Risks

- Context7 dashboard may use stored settings instead of repo `context7.json`
  (config source unknown until user checks read-only); local selection model
  may differ from the official parser in unproven corners — tests must label
  model assumptions, and report must state what was not verified live.
- 676 tracked md/mdx files: scope creep into historical trees (tasks/rebuild/
  v0.2.0) — mitigated by the classification rule and Context7 exclusions.
- Long test suite runtime on Windows paths; keep new tests fast and isolated.
- Case-insensitive filesystems (Windows) vs Context7/Linux anchor and path
  semantics — link tests must check case explicitly.

## Rollback plan

All changes are local and unpushed. Rollback = focused `git revert` of the
local commits produced by this task (or discard of the uncommitted diff) back
to starting HEAD `859bbb9`; no remote state exists to repair. Historical files
are never deleted, so no content recovery is needed.

## Completion notes

Local-only work; NOT published, NOT pushed. Starting point:
`859bbb983816a4c9a0410cd2d35f059ba217d77b` on `master` (clean tree).
Plan committed first as `73a7b88` (local only). Implementation follows in
focused local commits (docs/config, tests/scripts, this task file); verify
with `git log --oneline 859bbb9..HEAD` — `master` is ahead of `origin/master`
by local commits only.

**Evaluation (area H, same frozen BM25 tool + same 100 questions):**
baseline on starting tree **54/100** (install 3/10, cli 0/20, config 5/10,
context 6/10, agent-integration 10/10, tasks 6/10, mcp-sdk 10/10,
security 8/10, evidence 6/10; critical INS-01/CTX-01/EVD-01 all failing;
374 corpus sections) → final **100/100** (all categories full; 200 corpus
sections; zero critical misses). This is a LOCAL retrieval measure, not the
official Context7 benchmark; no live score is claimed. Dataset expectations
for CFG-08/CFG-09 were corrected to the canonical policy.md sections and
applied identically to both measurements (baseline recomputed on the
starting tree with the final tool/questions).

**New permanent tests (all offline, temp-fixture isolated):**
`tests/contract/context7-index.test.ts` (10), `cli-parity.test.ts` (6),
`config-parity.test.ts` (6), `docs-behavior.test.ts` (6),
`docs-examples.test.ts` (1; executed=42 lines, skips counted with reasons),
`docs-evaluation.test.ts` (4). Dist-spawning suites added to `test:heavy`
and excluded from `test:unit` in `package.json`; CI `verify` already runs
`pnpm test` after build, so no workflow file change was needed (publish
jobs/permissions/triggers untouched).

**Gate results (2026-12-22, this checkout):** `pnpm lint` exit 0 (1
pre-existing warning in packages/local-tools), `format:check` exit 0,
`typecheck` exit 0, `gen:schemas` exit 0 with NO diff, `build` exit 0,
`smoke:cli` PASS, `smoke:package` PASS (875 entries, tarball SHA in log),
`--version` 0.6.1, `config check` OK, `doctor`/`task doctor`/
`skills validate`/`instructions`/`scan --ci` all exit 0 (scan readiness
98/100, threshold pass), `check-text-hygiene --repo` clean (2838 files).
Full `pnpm test`: run 1 = 1518 passed / 5 failed / 4 skipped — 1 real
failure in pre-existing `docs-gate.test.ts` (cli.md lacked literal
`ackit status [id]`; fixed, rerun green), 4 ENOTEMPTY temp-cleanup flakes
in untouched desktop/local-tools files (standalone rerun: green). Run 2 =
1521 passed / 2 failed / 4 skipped — two different load flakes in untouched
files (`ci-pinning`, `verification`), both standalone-rerun green (56/56).
Starting-tree scan baseline had the same 7 LOW findings; no new findings.

**Key verified fixes:** context7.json benchmarks basename conflict removed
(official: excludeFolders wins, bare names match any depth), decisions moved
out of the Context7 index (kept on disk), root README auto-inclusion
documented; cli.md rebuilt from real `--help` tree (pack --profile/
--manifest/defaults, scan --compare, doctor row, instructions/optimize/
readiness options); severityThreshold default `low` proven by fixture
(LOW fails default `scan --ci`, passes under repo `medium`) and documented
separately from readiness gates; workflow-example bundle/record path
mismatch reproduced (exit 2, "has no v2 bundle digest" / "not found") and
fixed to `.ackit/reviews/*.json`; workflow-adoption verdict path + missing
plan-file step fixed; architecture "reserved/not implemented" stale section
corrected; SDK root-type table + 12 missing exported types added; MCP
`ackit_project_doctor` tunnel alias documented.

**Blocked tail (AC-010):** `ackit task start TASK-0160` exits 2 —
"another task is already active (TASK-0159 …)". TASK-0159 is pre-existing
and not owned by this task; it was not modified. This task therefore stays
`pending` (evidence registry: AC-001..AC-009 verified, AC-010 unverified;
`evidence validate` exit 1 on AC-010 only) until TASK-0159 concludes. No
independent verdict was self-issued; fixture verdicts in tests are never
presented as real approval. Stop point reached: joint user + ChatGPT review
before any publishing decision.

**Follow-up authorization (2026-12-22, user-authorized on branch
`docs/context7-quality`):** the user explicitly authorized creating the
local branch from `d6db105`, pushing only that branch, opening/updating the
`master`-targeted PR, merging that PR only when required review/CI (and
task-closure) conditions are met, then deleting only this work's local and
remote branch and fast-forwarding local `master`. Explicitly NOT authorized
and not done: direct `master` push, force-push/rebase/reset-hard/clean,
version change, tag, npm/NuGet/Marketplace publish, GitHub Release,
workflow dispatch, Context7/Docs7 panel changes. Verified before push:
`origin/master` still `859bbb9`, the four local commits are linear on it,
no pre-existing PR/branch for this work; ruleset `protect-master` requires
linear history (squash-only) plus 12 status checks and has no approval
rule; `release.yml` triggers only on `v*.*.*` tags, so a merge cannot
publish. TASK-0159 was still `active` at branch creation, so TASK-0160
remains `pending` with AC-010 `[!]`; per the authorization's own condition
the PR is opened and CI-verified but NOT merged until TASK-0160 can be
started/completed/archived after TASK-0159 concludes.

**Closure (2026-12-22):** maintainer directed check-then-archive of
finished tasks. TASK-0159 evidence re-verified read-only (tag `v0.6.1` →
`18108e8`, `publishedStable` 0.6.1, PR #50/#51 MERGED, npm latest 0.6.1;
caveat: two never-started cancelled macOS jobs on the merge head, identical
tree green on PR — accepted by maintainer) and archived; TASK-0121 (all
criteria checked with recorded verification) likewise completed and
archived. TASK-0152/TASK-0133/TASK-0147/TASK-0149 deliberately left
unarchived: their own records state outstanding exact-head CI / real-panel
/ real-GUI / user-gated acceptance. With TASK-0159 archived, this task
started, AC-010 verified (`evidence validate` exit 0, all criteria
verified), and is completed + archived under this note. Branch
`docs/context7-quality` pushed and PR opened under the authorization
above; merge only when exact-head CI and remaining conditions pass
(ruleset requires linear history — squash). No version/tag/publish/
release/panel action taken or implied.
