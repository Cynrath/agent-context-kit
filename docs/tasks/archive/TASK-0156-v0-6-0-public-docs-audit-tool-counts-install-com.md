---
id: "TASK-0156"
title: "v0.6.0 public docs audit - tool counts install commands links version consistency"
status: completed
schemaVersion: 2
dependencies: []
createdAt: "2026-12-09"
completedAt: 2026-12-09
---

## Purpose

Audit every current public doc surface for the v0.6.0 candidate and fix
stale claims without touching history: single-npm-package unified product
narrative, correct install commands, verified tool counts, valid links,
consistent feature descriptions and version truth. Historical docs
(`docs/v0.2.0/**`, `docs/rebuild/**`, CHANGELOG history, archived tasks)
stay verbatim. Profile/Pages updates are prepared for post-release only —
no external writes in this task.

## Scope

- Verified inventory baseline (this branch): 46 tools in the managed
  non-tunnel profile (test-asserted), + tunnel-only legacy aliases
  (11 fileops + run_command + read_process_output + interact_with_process
  + conditional process aliases); 6 resources; 4 prompts. README's
  "22 + 21 = 43" cell is stale.
- Surfaces: root README + CHANGELOG (current sections only), Desktop +
  local-tools READMEs, VS Code README/CHANGELOG, `docs/reference/{cli,
  mcp, sdk, policy, provider-surfaces}.md`, install/usage guides
  (`docs/guides/*`), security/permission docs (`docs/security/*`,
  `docs/concepts/*`), examples, Docs7 nav/config, version truth
  (`package.json` authoritative; source still 0.5.5 until TASK-0154
  freeze), GitHub release-notes wording readiness.
- Fixes: stale tool counts, old install commands, invalid links,
  contradictory feature descriptions (e.g. deletion now exists via
  `ackit_fs_delete`; development-Apply rules), single-package narrative.
- Profile/Pages: prepare (not publish) post-release updates.

## Out of scope

- Historical docs/tags/legacy versions (never rewritten).
- Version bump itself (TASK-0154 at freeze).
- Product code changes (docs + evidence only, unless a doc fix needs a
  locator constant).
- External writes: profile/Pages/Docs7 repos, npm, Marketplace, releases,
  tags, master push/merge, deployments, workflow dispatch.
- Full `pnpm test` per scope (focused text/contract checks + affected
  suites only; broad matrix to CI).

## Dependencies

- None (reads TASK-0153/0152/0148/0150/0151 evidence as source of truth).

## Affected files / expected areas

- `README.md`, `CHANGELOG.md` (current sections)
- `packages/desktop/README.md`, `packages/local-tools/README.md`
- `extensions/vscode/README.md`, `extensions/vscode/CHANGELOG.md`
- `docs/reference/*`, `docs/guides/*`, `docs/security/*`,
  `docs/concepts/*`, `docs/architecture/*` (current only)
- `docs/evidence/TASK-0156*`, `docs/tasks/active/TASK-0156*`
- Profile/Pages prep files (new, clearly marked post-release)

## Required tests

- `node scripts/check-text-hygiene.mjs --repo` (+ body-file rule for any
  later PR text).
- Link check: existing repo link verification path (no invented tooling).
- `node dist/cli/index.js doctor`, `task doctor`.
- Re-run suites whose documented counts changed (managed profile
  inventory already 46/46 green).

## Acceptance criteria

- [x] AC-001 Tool counts corrected everywhere current (46 managed-profile
  entries + tunnel-only legacy aliases; 6 resources; 4 prompts), with the
  counting rule stated (entries incl. conditional aliases, not unique
  base names).
  Proof: live `tools/list` 46 on this branch (direct 22 + managed-outer 24:
  workflow/task 3, documents 9, fileops 6, process 6); tunnel adds 11 fileops
  legacy + run_command/read_process_output/interact_with_process +
  conditional process aliases + ackit_version (same-handler aliases, no new
  capability). Fixed root README MCP cell ("22 + 21 = 43" → 46 + aliases);
  `docs/reference/mcp.md` ("21-tool" → "24-tool", "45 total" → "46" +
  connected-alias paragraph). Resources 6/6, prompts 4/4 verified unchanged.
- [x] AC-002 Install commands verified against the single-package contract
  (npm global + one-shot pinned + source checkout); stale variants fixed
  or removed.
  Proof: root README + getting-started install blocks match the contract
  (global, pinned `@0.5.5`, source frozen-lockfile); local-tools/Desktop
  READMEs contain no install commands to fix; `@latest` CTAs intentionally
  kept (TASK-0092-owned wording; extension README revert recorded).
- [x] AC-003 No invalid internal links/duplicated anchors in touched
  current docs; Docs7 nav consistent with the file tree.
  Proof: Docs7 `docs.json` nav 34/34 pages resolve to files; relative-link
  scan of README, getting-started, reference/{mcp,cli},
  Desktop/local-tools/VS Code READMEs: 0 broken.
- [x] AC-004 Feature descriptions match shipped behavior (deletion tools,
  development-Apply rules, permission policy, updater channels); no
  Office-parity or fake-GUI claims.
  Proof: negative sweep for Office-parity/fake-GUI language in current docs
  — only test-fixture/evidence usages, no product claims; Desktop README
  correctly states no compiled helpers; deletion documented in
  reference/mcp + managed-tool-mapping (MCP-only, no CLI command to add).
- [x] AC-005 Version truth consistent (0.5.5 source everywhere until
  freeze; no 0.6.0 claims in shipped surfaces; historical untouched).
  Proof: current-section refs all 0.5.5 (README trust chain/action pin,
  VS Code README+metadata, getting-started tour, reference/mcp tarball
  names); CHANGELOG history verbatim.
- [x] AC-006 Profile/Pages post-release prep staged, clearly marked, not
  published.
  Proof: `docs/evidence/TASK-0156-post-release-prep.md` (DRAFT; TASK-0139
  owns Pages machinery; zero external writes).
- [x] AC-007 Gates: text hygiene + doctor/task-doctor clean; `git diff
  --check` clean; no generated junk committed.
  Proof: hygiene clean (2821 files), diff-check clean, doctor + task
  doctor PASS on the closing tree; `git status` shows only intended
  docs/task files, no dist/node_modules/coverage/tarball outputs.

## Test steps

1. Inventory current claims (grep counts/versions/install/links).
2. Fix per AC with minimal diffs; cite the verifying source per fix.
3. Run Required tests; record counts/HEAD.
4. `git status` clean-check for junk before commit.

## Security considerations

- No secrets/absolute local paths in docs or evidence (Kaspersky KL-3167199
  correspondence stays out; tunnel IDs/keys never in examples).
- No weakening of security claims; approval/offline guarantees restated
  exactly.

Round-03 (2026-12-09, close-out):
- AC-004 extended: Desktop README updater section verified honest
  (channels, quiescence gates, no dev-apply promise); reference/policy.md
  correctly scoped to Policy v2; examples/ free of version/count pins.
- AC-007 gates on the final tree (recorded below); then task complete.

## Risks

- Over-editing historical sections → Mitigation: touch current-only;
  historical verbatim.
- Version-bump confusion → Mitigation: 0.5.5 stays until TASK-0154.

## Rollback plan

Focused commit revert (docs-only).

## Completion notes

Round-01 (2026-12-09, branch `feat/v0.6.0-finalization`):
- Authoritative live inventory established: 46 managed-profile tools
  (direct 22 + managed-outer 24), tunnel-only legacy aliases
  (11 fileops incl. new `delete_path`, run_command/read_process_output/
  interact_with_process, conditional process aliases, `ackit_version`);
  6 resources, 4 prompts — all verified live via `tools/list`.
- Fixes: root README MCP cell (43 → 46 + aliases note), `docs/reference/
  mcp.md` ("21-tool" → "24-tool", "45 total" → "46", + connected-alias
  paragraph), local-tools README core path (`src/mcp/managed` →
  `src/mcp/managed.ts`). Extension README `@latest` edit evaluated and
  reverted (TASK-0092-owned CTA wording; consistency wins).
- Verified-no-change: install blocks (root README, getting-started,
  Desktop/local-tools READMEs), version truth (0.5.5 everywhere current,
  history verbatim), Docs7 nav 34/34, relative links 0 broken (7 key
  files), no Office-parity/fake-GUI claims, Desktop README alias list
  accurate (`ackit_version` exists, tunnel-only).
- Gates: hygiene clean, `git diff --check` clean, doctor + task doctor
  PASS. Post-release prep staged (`docs/evidence/TASK-0156-post-release-
  prep.md`, DRAFT, no external writes).
- Remaining: AC-007 final gate at task close; broader doc surfaces
  (concepts/architecture/security prose) continue in later rounds.

Round-02 (2026-12-09):
- Extended AC-001 to `docs/guides/feature-index.md` (same stale
  "22 + 43" cell → 46 + aliases, matching reference/mcp.md).
  Concepts/architecture/security/guides swept for stale counts: clean
  (concepts "latest" hits are checkpoint-verdict sense, unrelated).
- Version-bump deferral decided with proof: `release-state.json`
  `publishedStable` is `0.5.5` and the parity script requires public
  surfaces to name it — so no 0.6.0 claims until TASK-0154 freeze.
  No test pins `0.5.5` (grep over tests clean), so the freeze-time bump
  stays mechanical (4 manifests + README/CHANGELOG/docs + parity run).
