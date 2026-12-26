---
id: "TASK-0162"
title: "Docs hygiene: refresh MAINTENANCE_MODE and demote historical pointers in AGENTS and CLAUDE"
status: completed
schemaVersion: 2
dependencies:
  []
createdAt: "2026-12-26"
completedAt: "2026-12-26"
---


## Purpose

Governance/root docs still describe the v0.2.x era as current: `docs/MAINTENANCE_MODE.md`
is titled "Post-v0.2.2 Maintenance Mode" and forbids new versions, while the product is at
0.6.1 with 0.5.x/0.6.x already shipped. `AGENTS.md` lists the historical `docs/v0.2.0/` and
`docs/rebuild/` trees inside the numbered canonical entry-point list, and both `AGENTS.md`
and `CLAUDE.md` document a task-creation command form (`task "<title>"`) that the built CLI
rejects (`task create "<title>"` is required — verified 2026-12-26, usage-error). Refresh
the current-facing governance docs to match 0.6.1 reality without rewriting historical
evidence.

## Scope

- `docs/MAINTENANCE_MODE.md`: retitle/rewrite version facts to post-0.6.1 current state;
  remove v0.2.2-immutability / "do not create a new version" contradictions (superseded by
  the shipped 0.3.0-0.6.1 line); preserve evidence-first policy, feedback channels,
  benchmark requirements, and triage categories; add pointers to TASK-0161 (pack gate fix),
  TASK-0163 (1.0 exit criteria decision, pending), and the archive reconciliation backlog.
- `AGENTS.md`: move `docs/v0.2.0/` and `docs/rebuild/` out of the numbered canonical
  entry-point sequence into an explicit historical-archives note (preserved verbatim,
  history only, not entry points); fix the task-creation command to `task create "<title>"`.
- `CLAUDE.md`: fix the task-creation command to `task create "<title>"`; verify the
  existing `docs/v0.2.0/**` historical label is accurate as-is (expected: no edit needed).

## Out of scope

- Rewriting verbatim historical trees: `docs/rebuild/**`, `docs/v0.2.0/**`,
  `docs/history/**`, archived tasks and evidence (evidence integrity; pointers only).
- CHANGELOG `[Unreleased]`/0.6.2 entries — land with the TASK-0161 fix, not here.
- Any product code, version bump, tag, publish, or push (user-authorized actions only).
- Auditing all ~268 docs files; only the governance/root slice above.

## Affected files

- docs/MAINTENANCE_MODE.md
- AGENTS.md (canonical entry points, ACKit-first task command)
- CLAUDE.md (task command form; historical label verification)
- docs/tasks/active/TASK-0162-docs-hygiene-refresh-maintenance-mode-and-demote.md (this file)

## Required tests

- `node dist/cli/index.js task doctor` — integrity OK.
- `node dist/cli/index.js doctor` and `node dist/cli/index.js scan --ci` — no new findings
  from edited docs (ackit-scan-and-fix: re-scan after changes).
- Grep verification: no "Post-v0.2.2" title/policy left; no stale `task "<title>"` form in
  AGENTS.md/CLAUDE.md; historical trees still labeled history-only.
- Focused contract tests if present for docs behavior (`tests/contract/docs-behavior*`,
  `readme-parity*`) via vitest; record exact pass/fail counts.

## Acceptance criteria

- [x] MAINTENANCE_MODE describes post-0.6.1 current state, keeps evidence-first gates, and
  points to TASK-0161/TASK-0163/reconciliation instead of v0.2.2 policy.
- [x] AGENTS.md canonical list contains only current entry points (1-4); v0.2.0/rebuild
  appear only as explicitly historical archives.
- [x] AGENTS.md and CLAUDE.md show the working `task create "<title>"` command form.
- [x] Historical trees (`docs/rebuild/**`, `docs/v0.2.0/**`) untouched (git status proof).
- [x] task doctor + doctor + scan --ci run after edits; counts recorded in Completion notes.

## Test steps

1. Edit docs per Scope; `git diff --stat` shows only MAINTENANCE_MODE.md, AGENTS.md,
   CLAUDE.md (if needed), and this task file.
2. Grep checks above; confirm no stale forms remain in the edited files.
3. `node dist/cli/index.js task doctor`, `node dist/cli/index.js doctor`,
   `node dist/cli/index.js scan --ci` in the interactive terminal.
4. Focused vitest docs-contract tests; record counts.

## Risks

- AGENTS.md is governance truth: careless edits could weaken controlled-release or
  task-first rules. Mitigate: pointer/command edits only; no policy weakening; diff review.
- MAINTENANCE_MODE rewrite could invent policy. Mitigate: facts only (0.6.1 shipped,
  TASK refs pending); 1.0 policy remains TASK-0163's decision, not prejudged here.

## Rollback plan

Focused commit revert (docs-only change).

## Completion notes

Validation evidence recorded 2026-12-26 (interactive terminal, repository-built CLI;
status stays `pending` until the reference-retention decision below is settled):

- `git diff --stat`: only `AGENTS.md`, `CLAUDE.md`, `docs/MAINTENANCE_MODE.md` modified
  (+ untracked task files); historical trees `docs/rebuild/**` / `docs/v0.2.0/**` untouched.
- Stale-form grep: no `# Post-v0.2.2` title, no `task "<title>"` form remains in
  AGENTS.md/CLAUDE.md; `task create "<title>"` present (AGENTS.md, CLAUDE.md).
  `git diff --check` exit 0.
- `ackit task doctor` → integrity OK; `ackit doctor` → all checks passed.
- `ackit scan --ci` → exit 0, 996 files scanned, 7 active LOW (pre-existing ACKIT040 +
  ACKIT020 TODO markers), readiness 98/100 (threshold 80 pass).
- Focused contract tests: `vitest run tests/contract/docs-behavior.test.ts
  tests/contract/readme-parity.test.ts` → 2 files, 10/10 passed.

Reference-retention decision (2026-12-26): demote-and-keep adopted — historical trees stay
verbatim with the demoted provenance note in AGENTS.md; wholesale deletion rejected
(evidence integrity + inbound traceability links; Docs7/Context7 already exclude the
trees). A future move under `docs/history/` would be a separate decision task.
