---
id: "TASK-0156"
title: "v0.6.0 public docs audit - tool counts install commands links version consistency"
status: active
schemaVersion: 2
dependencies: []
createdAt: "2026-12-09"
completedAt: null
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

- [~] AC-001 Tool counts corrected everywhere current (46 managed-profile
  entries + tunnel-only legacy aliases; 6 resources; 4 prompts), with the
  counting rule stated (entries incl. conditional aliases, not unique
  base names).
- [ ] AC-002 Install commands verified against the single-package contract
  (npm global + one-shot pinned + source checkout); stale variants fixed
  or removed.
- [ ] AC-003 No invalid internal links/duplicated anchors in touched
  current docs; Docs7 nav consistent with the file tree.
- [ ] AC-004 Feature descriptions match shipped behavior (deletion tools,
  development-Apply rules, permission policy, updater channels); no
  Office-parity or fake-GUI claims.
- [ ] AC-005 Version truth consistent (0.5.5 source everywhere until
  freeze; no 0.6.0 claims in shipped surfaces; historical untouched).
- [ ] AC-006 Profile/Pages post-release prep staged, clearly marked, not
  published.
- [ ] AC-007 Gates: text hygiene + doctor/task-doctor clean; `git diff
  --check` clean; no generated junk committed.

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

## Risks

- Over-editing historical sections → Mitigation: touch current-only;
  historical verbatim.
- Version-bump confusion → Mitigation: 0.5.5 stays until TASK-0154.

## Rollback plan

Focused commit revert (docs-only).

## Completion notes

(placeholder — filled with per-AC proof at close)
