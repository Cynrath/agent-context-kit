---
id: "TASK-0165"
title: "Docs audit vs current code 0.6.1: reference concepts guides architecture and root md files"
status: completed
schemaVersion: 2
dependencies:
  []
createdAt: "2026-12-26"
completedAt: "2026-12-26"
---


## Purpose

User directive (2026-12-26): not only v0.2 pointers — every current-facing md file except
task records must match the current code (0.6.1). Governance/root docs were aligned in
TASK-0162/TASK-0164 (single-source AGENTS.md); the product docs (`docs/reference/`,
`docs/concepts/`, `docs/guides/`, `docs/architecture/`, root md files) have not had a
systematic code-vs-docs pass since the 0.5.x/0.6.x waves. This task audits those files
against the shipped surfaces and fixes stale claims in current docs only.

Audit method (evidence first, no claim without a code/test reference):
- Drift detectors: full `tests/contract` vitest run (docs-behavior, readme-parity,
  readme-current, cli-parity, config-parity, docs-examples, catalog).
- Surface diffs: CLI help/commands vs `docs/reference/cli.md`; `src/index.ts` exports vs
  `docs/reference/sdk.md`; MCP tool registrations vs `docs/reference/mcp.md`; rule catalog
  ids vs `docs/reference/rules.md`; config schema keys vs `docs/reference/config.md`.
- Stale-claim grep: older version numbers presented as current, old tool counts, removed
  commands/flags, dead paths in the audited dirs.

## Scope

- Agent shim files (user correction 2026-12-26, supersedes TASK-0164 deletions): restore
  `CLAUDE.md` and `GEMINI.md` as managed-block-only pointer shims (canonical inners from
  `src/core/onboarding/init.ts`: claude=`@AGENTS.md`, gemini/copilot=`Read and follow
  AGENTS.md in the repository root before acting.`) and reduce
  `.github/copilot-instructions.md` to its managed block only; re-add `CLAUDE.md` to
  `tests/contract/readme-current.test.ts` repo-file lists.
- Audit and fix current docs: `README.md`, `CONTRIBUTING.md`, `SECURITY.md`,
  `SUPPORT.md`, `docs/reference/*.md`, `docs/concepts/*.md`, `docs/guides/*.md`,
  `docs/architecture/overview.md`, `docs/security/*.md`,
  `docs/benchmarks/public-evidence.md`, package READMEs under `packages/` and
  `extensions/` where they state current behavior.
- Record a per-file verdict in Completion notes: current / fixed (what changed) /
  historical-context-only (left, with reason).
- Fix only documentation claims; product-code defects found during the audit become
  follow-up tasks (TASK-0161 already tracks the known pack-gate defect).

## Out of scope

- `docs/tasks/**` (explicit user exclusion; archive reconciliation is a separate todo).
- Verbatim historical trees: `docs/rebuild/**`, `docs/v0.2.0/**`, `docs/evidence/**`,
  `docs/decisions/**`, `docs/history/**` — classify only, never rewrite.
- `AGENTS.md` (completed under TASK-0164 single-source governance).
- Product code changes, version bump, tag, publish, push (user-authorized only).

## Affected files

- README.md, CONTRIBUTING.md, SECURITY.md, SUPPORT.md (root current docs)
- docs/reference/*.md, docs/concepts/*.md, docs/guides/*.md (behavior contracts)
- docs/architecture/overview.md, docs/security/*.md, docs/benchmarks/public-evidence.md
- packages/*/README.md, extensions/vscode/README.md (where present)
- tests/contract/* only if a docs fix requires parity-test updates
- docs/tasks/active/TASK-0165-docs-audit-vs-current-code-0-6-1-reference-conce.md (this file)

## Required tests

- Full contract suite: `pnpm exec vitest run tests/contract` — record file/test counts
  and every failure disposition (fixed docs vs follow-up task).
- `node dist/cli/index.js task doctor`, `node dist/cli/index.js doctor`,
  `node dist/cli/index.js scan --ci` — exit 0 / no new findings.
- Grep: no older-version-as-current claims remain in audited dirs (historical contexts
  excepted and listed).

## Acceptance criteria

- [x] Per-file verdict table recorded in Completion notes for every in-scope md file.
- [x] Contract suite executed; counts + failure dispositions recorded.
- [x] CLI/SDK/MCP/rules/config surface diffs checked against code with evidence refs.
- [x] Stale claims fixed in current docs; `docs/tasks/**` and historical trees untouched
  (git status proof).
- [x] task doctor + doctor + scan --ci pass after fixes.

## Test steps

1. Inventory in-scope md files; classify current vs historical-context.
2. Run `tests/contract` suite; triage every failure to a file:line docs claim.
3. Surface diffs (CLI/SDK/MCP/rules/config) via help/exports/catalog; list mismatches.
4. Apply docs fixes; re-run contract suite + grep checks.
5. ACKit validation trio; record all counts in Completion notes.

## Risks

- Parity tests may encode the stale text; updating tests to match fixed docs is allowed
  only where the test asserted documentation, never to weaken a behavior gate.
- Over-editing historical context into false "current" claims — mitigate with the
  per-file verdict table and verbatim-tree exclusion.

## Rollback plan

Focused commit revert (docs/test-list changes only).

## Completion notes

Completed 2026-12-26. Scope note: the source line moved to `0.6.2-dev.0`
(TASK-0170) during this pass; `publishedStable` stays `0.6.1`. Historical
trees (`docs/v0.2.0/**`, `docs/rebuild/**`, `docs/evidence/**`,
`docs/history/**`, old ADRs, CHANGELOG history) were classified and left
verbatim; `docs/tasks/**` was modified only for task records themselves.

Evidence: contract suite 36 files / 240 tests pass (docs-behavior,
readme-parity, readme-current, cli-parity, config-parity, docs-examples,
docs-evaluation 99/100, context7-index, api-surface, mcp-conformance,
version-parity 39 tests); `pnpm check:markdown` 73 files 0 issues;
`pnpm check:text-hygiene` clean (2551 files); task doctor + doctor +
`scan --ci` exit 0 (1010 files, 7 pre-existing LOW, readiness 98).
Surface diffs: CLI help/commands vs `docs/reference/cli.md`, `src/index.ts`
exports vs `docs/reference/sdk.md` (one false patch claim found and fixed:
`buildInstructionGraph` has no `userExcludeGlobs`), MCP registrations vs
`docs/reference/mcp.md`, rule catalog vs `docs/reference/rules.md`, config
schema keys vs `docs/reference/config.md` — all covered by the suites above.

Per-file verdicts (73 current-facing files):

- Fixed — governance/pointers: `AGENTS.md` (single policy, start-here routing,
  dev-version truth via `release-state.json`), `CLAUDE.md`/`GEMINI.md`/
  `.github/copilot-instructions.md` (managed-block-only pointers, restored
  after TASK-0164 deletions), `docs/MAINTENANCE_MODE.md` (merged TASK-0162
  rewrite with patch: dev vs published-stable split, evidence-first policy).
- Fixed — stale claims found by this audit beyond the prototype patch:
  `CONTRIBUTING.md` (`task "<title>"` -> `task create`, removed
  `docs/rebuild/VNEXT_REQUIREMENTS.md` canonical pointer and the retired
  `rebuild/ackit-vnext` "pushes are open" claim), `docs/reference/schemas.md`
  ("vNext task frontmatter" label), `docs/reference/sdk.md` (graph
  `userExcludeGlobs` claim removed; `analyzeOptimize` option documented).
- Fixed — behavior docs: `docs/architecture/overview.md`,
  `docs/concepts/agent-skills.md` (per-file checksums, legacy-lock semantics),
  `docs/guides/agent-integration.md`, `docs/guides/demo-trust-flow.md`,
  `docs/guides/getting-started.md`, `docs/reference/config.md`
  (`scan.exclude` scope incl. independent-section boundary),
  `docs/reference/policy.md`, `docs/reference/provider-surfaces.md`,
  `docs/reference/rules.md` (credential/JSON-gate section),
  `docs/security/SECURITY_MODEL.md`, `docs/security/THREAT_MODEL.md`,
  `extensions/vscode/README.md` (dev version wording).
- Fixed — skills (templates + installed mirrors, byte-identical):
  `.agents/skills/ackit-workflow/SKILL.md` + references (`task-lifecycle.md`
  GUI section, new `markdown.md`), `.agents/skills/ackit-scan-and-fix/SKILL.md`,
  and their `templates/skills/**` counterparts.
- Current, no change needed (checked by check:markdown + contract suites +
  stale-version grep `0.6.1|v0.2.|0.5.|task "<title>"`): `README.md`,
  `SECURITY.md`, `SUPPORT.md`, `CODE_OF_CONDUCT.md`,
  `.github/pull_request_template.md`, `benchmarks/README.md`,
  `docs/benchmarks/public-evidence.md`,
  `docs/concepts/checkpoints.md`, `context-budget.md`,
  `evidence-verification.md`, `instruction-graph.md`, `intent.md`,
  `workflows.md`, `docs/guides/ci.md`, `context7-docs7.md` (historical-tree
  exclusions are factual), `feature-index.md`, `monorepo.md`,
  `spec-kit-bridge.md`, `workflow-adoption.md`, `workflow-example.md`,
  `docs/reference/cli.md`, `drift.md`, `exit-codes.md`, `mcp.md`,
  `docs/security/corrective-inventory.md`, `managed-tool-mapping.md`,
  `examples/*/README.md` (7), `packages/desktop/README.md`,
  `packages/local-tools/README.md`, skill references `ranking.md`,
  `merge-order.md`, `severity-playbook.md` (both mirrors).
