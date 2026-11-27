---
id: "TASK-0115"
title: "Corrective inventory: supersede premature desktop/context claims and plan real native port"
status: completed
schemaVersion: 2
dependencies:
  - "TASK-0112"
  - "TASK-0113"
createdAt: "2026-11-27"
completedAt: 2026-11-27
---

## Purpose

Record the verified defects in the archived TASK-0112/TASK-0113 completion claims, preserve the audit trail of the premature closure, and produce the canonical source-to-destination inventory that governs the corrective port. This task is the planning gate: no TASK-0116+ implementation may land before this inventory and its ADR addendum are committed.

Verified trigger (2026-11-27, branch `feat/unified-local-toolkit` HEAD `457513c`, source `c399fd3` clean): `git ls-files packages/desktop` lists only LICENSE, README, THIRD-PARTY-NOTICES, `assets/locales/catalog.json`, `package.json`, `src/broker.ts`, `src/index.ts`, `src/locale.ts`, `tsconfig.json`. `src/broker.ts` is a 17-line headless contract (`BrokerSession`, `describeBroker`, skip-reason formatter). No `Approval.cs` port, no tray, no shortcut, no vault, no lifecycle launcher, no updater, no desktop entrypoint. TASK-0112 AC-001 claimed "26-tool coverage + native preparation" while its own notes defer "native build/popup/runner port lands with TASK-0114"; TASK-0114 keeps only 2/3 evidence with AC-001 unverified. TASK-0113 reports corpus growth 53→57 files, 291591→319216 B, 72505→79405 est. tokens and pack JSON 270622→350143 B with no real reduction.

## Scope

- Re-derive the real source capability inventory from `chatgpt-local-mcp` `mcp/src/server.ts` `allTools` (25 static entries) + 1 legacy policy-driven slot, plus `control/` native surface (`windows/Approval.cs`, `approval.manifest`, `native-approval.mjs`, `native-build.mjs`, `tray.mjs`, `tray-windows.ps1`, `tray-macos.swift`, `tray-linux.js`, `policy.mjs` DPAPI vault, `operator.mjs`, `runtime.mjs`, `start.mjs`, `manage.mjs`, update controllers/transaction/lock/state/git, `i18n.mjs` + `locales/catalog.json`, `server.mjs` panel) and `mcp/src/policy|tools|handlers|terminal-manager|search-manager|local-file-operations`.
- Map every capability to destination (`packages/local-tools`, `packages/desktop`, `src/mcp/managed*`, `src/mcp/setup`) with status implemented / partial / missing / intentionally excluded (with ADR-0036 justification), tests, and user-visible differences.
- Publish the canonical English reference (not private history) and supersede the premature claims explicitly: old TASK-0112/TASK-0113 evidence stays archived and is marked superseded for the affected criteria; new evidence is recorded only under TASK-0115+.
- Correct the task graph: TASK-0115 → TASK-0116 → TASK-0117 → TASK-0118 → TASK-0114 final gate. Update TASK-0114 dependencies before coding.
- Add the ADR-0036/0037 addendum describing the real native scope, branding boundary (ACKit, no legacy product strings in new surfaces), offline boundary, and rollback.

## Out of scope

- Any native compilation/behavior change (TASK-0116), tool hardening (TASK-0117), docs/context reduction (TASK-0118), remote push/PR/merge/publish/deploy, history rewrite, source-repo mutation, live-state migration, hosted indexing.
- No secret, credential, absolute-path, or private-repo operational detail in the public tree.

## Dependencies

- Archived TASK-0112, TASK-0113 (read-only sources to supersede; never edited).
- Active TASK-0114 (final gate; this task does not close it).

## Affected files

- `docs/tasks/active/TASK-0115*.md`, `TASK-0116*.md`, `TASK-0117*.md`, `TASK-0118*.md`
- `docs/tasks/active/TASK-0114*.md` (dependency correction only)
- `docs/decisions/ADR-0036*.md` addendum (or ADR-0038 if a new decision is required)
- `docs/security/managed-tool-mapping.md` (correction pass only, no behavior change)
- `docs/evidence/**` for TASK-0115 only

## Implementation checklist

- [~] Execute and verify the scoped work.

## Acceptance criteria

- [x] AC-001 Inventory: canonical reference lists every source tool + native helper with source path, destination path, status, and test/behavior delta; counts reconcile (25 static + 1 legacy, not hand-waved 26) and every prior 8-exclusion is re-justified or reopened.
- [x] AC-002 Correction: TASK-0112/TASK-0113 premature claims are explicitly marked superseded with links; new task chain 0115→0116→0117→0118→0114 is validated by `task doctor` with no dependency cycle; plan commit precedes any implementation commit.
- [x] AC-003 Hygiene: `task doctor` OK, `evidence validate TASK-0115` 3/3 after evidence sync, `git diff --check` 0, no secrets/paths/branding leakage in new docs.

## Test steps

1. `git ls-files packages/desktop`, `git ls-files packages/local-tools`, source `git log -1 --oneline` + `git status --short --branch` on both repos (read-only on source).
2. `node dist/cli/index.js task doctor`; `node dist/cli/index.js evidence sync TASK-0115`; `node dist/cli/index.js evidence validate TASK-0115`.
3. `git diff --check`; `node scripts/check-text-hygiene.mjs` on changed files; `git status --short --branch`.

## Risks and security

- Misreading source inventory propagates to all ports; mitigate by grounding every row in `server.ts` registration + reachable imports/child executables, not README prose.
- Branding/privacy leak into public docs; mitigate by hygiene grep for legacy product strings, absolute paths, tokens before commit.
- Archived records are immutable; never edit TASK-0112/0113 files — supersede by reference.

## Rollback plan

Revert the plan commit(s) newest-first (`git revert`); task graph returns to 0114-only gate. No runtime state exists to clean.

## Completion notes

Completed 2026-11-27 on branch `feat/unified-local-toolkit` (Windows x64,
Node 26.13.1, pnpm 11.22.0 via session-local pinned prefix).

- Plan commit `f08bc11`: task graph corrected (TASK-0114 blocked final gate on
  TASK-0115→0116→0117→0118; single-active restored; `task doctor` OK).
- Inventory commit `3a42b04`: `docs/security/corrective-inventory.md` (25
  static + 1 legacy source slots reconciled against `server.ts` registration;
  native gap table confirms Approval/tray/vault/lifecycle absent — only the
  17-line headless broker contract exists; policy module table; context
  growth figures recorded without reduction claims) + ADR-0036 addendum.
  Source checkout `c399fd3` verified clean and untouched (read-only); live
  install untouched; archived TASK-0112/0113 unedited (superseded by
  reference in §5 of the inventory).
- Gates observed: `task doctor` OK (single active), `git diff --check` 0,
  `check-text-hygiene` clean (3 files), working tree clean at commit,
  `evidence validate TASK-0115` complete (AC-001 static-analysis, AC-002 git,
  AC-003 static-analysis; manual refs supplementary only).
- Code-affecting suites not re-run: both commits are docs/task-graph only
  (no `src/`, `packages/*/src`, manifest, or lockfile change); last full
  suite state at `457513c` (139/139 files, 840 passed, 3 skipped) stands
  state-bound for code. Full matrix re-runs in TASK-0116+ after
  implementation changes.
- Next: TASK-0116 (real Desktop native lifecycle + broker).
