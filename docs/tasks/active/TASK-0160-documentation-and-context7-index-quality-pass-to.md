---
id: "TASK-0160"
title: "Documentation and Context7 index quality pass toward 95+ (local only, no publishing)"
status: pending
schemaVersion: 2
dependencies:
  []
createdAt: "2026-12-22"
completedAt: null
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

- [~] AC-001 Every current doc inventoried and classified; verified defects fixed at source; the three diagnostic questions each answered completely in one canonical section (prereq, cwd, exact commands, expected result, side effects, errors/recovery).
- [ ] AC-002 `context7.json` conflict removed with official semantics proven by tests (docs/benchmarks/public-evidence.md included; root benchmarks fixtures excluded; no unintended folder pulled in); root README effect documented; historical ADRs kept on disk, not indexed blindly.
- [ ] AC-003 CLI/config/API parity tests derive truth from real registrations/schemas (both directions: missing-in-docs and invented-in-docs), not from comparing a generated list to itself.
- [ ] AC-004 Allowlisted markdown examples execute against the local CLI in isolated temp repos (separate HOME/config/cache, local Git identity, timeout, cleanup); non-executable/external blocks counted with reasons.
- [ ] AC-005 Workflow/init/sync/pack/scan-threshold behaviors covered by positive+negative tests (wrong bundle extension and missing evidence really fail; no `--force` bypass; fixture verdicts never presented as real approval).
- [ ] AC-006 Index/link tests: schema validity, include/exclude examples, parent-exclusion priority, basename collisions, broken links/anchors, case sensitivity, duplicate headings, broken code fences; remote link checks NOT required in offline CI.
- [ ] AC-007 100-question evaluation measured before and after with the same tool; target >=96/100 complete local answers with zero missing critical scenarios; failures fixed and re-measured; unevaluated/semantic items reported separately; no question silently dropped; local score never presented as the official Context7 benchmark.
- [ ] AC-008 Full local gate run with recorded results: lint, format:check, typecheck, build, test, smoke:cli, smoke:package, CLI --version/config check/doctor/task doctor/skills validate/instructions/scan --ci, git diff --check (plus gen:schemas diff review if schema surface changed).
- [ ] AC-009 Final review pass: no false security advice, no broken example, no out-of-scope doc churn, no fake-positive test, no publish risk; findings recorded with severity + file/line; high-severity issues fixed and retested.
- [ ] AC-010 Task evidence/checkpoint/completion synchronized per repo rules; local commits only (no push/PR/release); final Turkish review report delivered; work stops for joint user+ChatGPT review.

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

(placeholder — filled with real command outputs and pass counts before any
completion claim; verifier bundle/verdict flow per repo rules if the workflow
gate requires it, never self-approved as independent verification)
