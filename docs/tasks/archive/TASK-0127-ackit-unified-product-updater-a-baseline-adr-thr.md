---
id: "TASK-0127"
title: "ACKit unified product updater - A baseline ADR threat-model distribution contract"
status: pending
schemaVersion: 2
dependencies: []
createdAt: "2026-12-01"
completedAt: null
---

## Purpose

Establish the authoritative baseline for the unified ACKit product updater: exact HEAD/state measurement, distribution-channel contract (Stable/Preview/Development), installation-kind separation, and ADR/threat-model update. This task authorizes updater **development only**. It does NOT authorize real publish/release/tag/master/deploy/publishing, workflow dispatch, force-push, rebase, history rewrite, or old-MCP retirement. Existing open criteria in TASK-0122/0125/0126 are preserved, not hidden; prior live MCP evidence is historical, not auto-PASS for the new HEAD.

## Scope

- Re-verify HEAD (`87fbe58` observed 1 Dec 2026; re-check at implementation), branch `feat/unified-local-toolkit`, `git status --short --branch`, `git diff`, `git log -8`, remote identity (redacted), `package.json` version truth (source checkout `0.5.5`; published stable from registry/Release, never hard-coded).
- Document that `packages/desktop/src/lifecycle.ts` `updateLocal()/rollbackLocal()` is native preparation/stamp only, not a product update; keep it as separate maintenance commands.
- Author ADR-0039 (or ADR-0036/0038 amendment): single shared update engine used by CLI + Desktop UI via same store + typed controller; Stable (`vX.Y.Z` full release, canonical npm version + commit identity + supported platform artifact; missing artifact/release mismatch = explicit NO-GO, no source-build fallback), Preview (opt-in SemVer pre-release `alpha/beta/rc`, correct SemVer ordering incl. `0.9` vs `0.10`, downgrade needs explicit consent, no silent channel switch, no stable dist-tag mutation), Development (opt-in branch + exact immutable SHA, `version+SHA+channel+platform/arch+kind`, no live-checkout `git pull`, no arbitrary repo/URL, risk surfaced, auto-apply only with exact-SHA CI success, no auto rollback/downgrade).
- Installation-kind contract: managed slot runtime (immutable slots + launcher + atomic pointer + retained previous), source checkout (never overwritten by updater; separate owned clone/staging), npm/pnpm consumer (detect, guide to package manager or explicit migrate; never auto-write foreign lockfiles; `npx`/SDK/CI never self-update), VS Code (Marketplace native), GitHub Action (pinned tag/SHA, no consumer commits), SDK (package manager).
- Network scope: offline-first core unchanged (REQ-GOV-001/002/009); only explicit updater operations may use the narrow documented allowlist (canonical GitHub repo/API/release assets + trusted registry verification). No general network client, no MCP-exposed updater, no free-URL loading; sound-import exception is not extended to updater.

## Out of scope

- No implementation code (covered by TASK-0128/0129/0130); no tests beyond baseline measurement.
- No push/merge to master, tag creation/movement, npm/Marketplace publish, GitHub Release, workflow dispatch, deployment, force-push, rebase, reset, clean, history rewrite.
- No PPTX engine work; PPTX support is not assumed complete.
- No modification of published `v0.5.5` artifacts or legacy .NET/NuGet tags.
- No deletion/stash/stage of `examples/mcp-live-created.txt` or other user changes; no stopping of running ACKit/tunnel for inspection; no starting/deleting old `chatgpt-local-mcp` operator.
- No global disables, `ts-ignore`, gate weakening, or fabricated evidence.

## Dependencies

- None (baseline). TASK-0128/0129/0130/0131 depend on this task in order.

## Affected files / expected areas

- `docs/decisions/ADR-0039-unified-product-updater.md` (new; or ADR-0036/0038 addendum if narrower)
- `docs/tasks/active/TASK-0127*` (this file), `docs/tasks/active/TASK-0128*`, `TASK-0129*`, `TASK-0130*`, `TASK-0131*` (chain plan)
- `docs/reference/update-channels.md` (new distribution contract doc, if needed)
- `docs/evidence/TASK-0127-baseline.md` (sanitized baseline: HEAD, status, versions, no absolute user paths/secrets)

## Acceptance criteria

- [ ] AC-001 Baseline measured and recorded: HEAD, branch, status (untracked fixture preserved), `package.json` version, remote identity redacted, `updateLocal` semantics stated.
- [ ] AC-002 Channel + installation-kind contract written and consistent with section 3 of the governing request; Stable/Preview/Development NO-GO rules explicit.
- [ ] AC-003 Threat model + network scope + release-governance preservation written; updater-dev authorization vs publish/release prohibition explicit.
- [ ] AC-004 Existing TASK-0122/0125/0126 open criteria referenced honestly; PPTX not claimed; historical live evidence marked historical.
- [ ] AC-005 `node dist/cli/index.js task doctor` passes for the new chain; exactly one `[~]` active at a time once work starts.

## Test steps

1. `git status --short --branch`, `git diff --stat`, `git log -8 --oneline`, `node dist/cli/index.js --version`, `node dist/cli/index.js doctor`, `node dist/cli/index.js task doctor`.
2. Read `packages/desktop/src/lifecycle.ts`, `update-state.ts`, `cli.ts`, `web-panel.ts`, `package.json`, `release.yml`, `scripts/check-offline-egress.mjs`.
3. Confirm `examples/mcp-live-created.txt` still untracked and untouched.
4. Verify task chain IDs/dependencies resolve; no invented IDs.

## Security considerations

- No secrets or absolute user paths in tracked docs/evidence/commits (REQ-GOV-004/005).
- Offline-first core preserved; updater network surface is opt-in, bounded, documented.
- No credential/vault/approval/tunnel env leakage into new docs.

## Risks

- Baseline drift if HEAD moves during work → re-verify before implementation commit.
- Channel-contract ambiguity causing silent fallback → explicit NO-GO rules mitigate.

## Rollback plan

Focused revert of the plan/ADR commit only (`git revert`, newest-first); implementation tasks untouched; no state migration involved.

## Completion notes

Round-01: baseline measured at `87fbe58` (implementation HEAD `7fad342` plan,
`81278b1` engine); `package.json` `0.5.5`; ADR-0039 + chain TASK-0127..0131
committed before implementation; `task doctor` integrity OK. `updateLocal` is
local-prepare only (kept). TASK-0122/0125/0126 open criteria preserved; PPTX not
claimed; live MCP history marked historical. Authorization is dev-only (no
publish/release/tag/master/deploy). Evidence: `docs/evidence/TASK-0127-baseline.md`.

## Archive closure (2026-12-22)

Maintainer-directed archive after check: this task was unfinished at archive time (see criteria above). Archived uncompleted to empty docs/tasks/active/ per maintainer instruction; record preserved verbatim. Reopen by moving back to active/ when resuming.

