---
id: "TASK-0167"
title: "Reconcile installed skills per file in install sync and init"
status: completed
schemaVersion: 2
dependencies: []
createdAt: "2026-12-26"
completedAt: "2026-12-26"
---


## Purpose

Skill reconciliation compares only `SKILL.md`: when `references/task-lifecycle.md`
changes in the template, installed copies look up-to-date. The write path also
deletes the whole skill directory (`rm -rf` + copy) destroying user-added
files, `sync` preview uses a second decision table that can disagree with
apply, and `init --dry-run` hides skill outcomes entirely. Ownership is proven
only by the SKILL.md checksum, so legacy locks cannot prove reference bytes.

## Scope

- `src/core/skills/install.ts`: per-file checksums (`LockEntry.checksums`,
  optional for legacy locks), plan the whole skill before writing (a reference
  conflict blocks a simultaneous SKILL.md update), write only changed files,
  never delete the directory, preserve extra user files and files retired from
  a template. `InstallOptions.dryRun` performs no writes and no lock write.
  Refuse symlink/hardlink/non-regular destinations and any path escaping the
  root before reading or writing (`checkSkillPath`).
- `src/core/onboarding/sync.ts`: delete the duplicate read-only decision table;
  preview and apply share `installSkills(..., { dryRun })`; preview statuses
  map to `would-create`/`would-update-managed`.
- `src/core/onboarding/init.ts`: dry-run shows the same outcomes as apply for
  the four instruction surfaces and four built-in skills; `readIfExists`
  distinguishes ENOENT from real read errors; Codex managed inner gains the
  start-here lines, mirrored in `src/core/context/optimize.ts`
  `canonicalInner` so optimize `--fix` cannot revert them.
- Missing managed files are restorable (wx for new files); a destination not
  owned per lock files list is `refused-third-party`; changed bytes without a
  proving checksum are `conflict-user-modified` unless `--force`.

## Out of scope

- Changing the four built-in skill contents' meaning (routing text lives in
  TASK-0165/TASK-0168 doc scope), skill discovery formats, lock schema version
  bump (additive optional field only).

## Affected files

- src/core/skills/install.ts
- src/core/onboarding/sync.ts, src/core/onboarding/init.ts
- src/core/context/optimize.ts (canonicalInner mirror only)
- tests/integration/onboarding/sync.test.ts, tests/integration/init/init.test.ts, skills install tests

## Required tests

- Reference-only template change: preview `would-update-managed`, apply writes
  only that reference, extra user file preserved, second run up-to-date with
  unchanged mtime.
- Legacy lock (lock file removed): changed reference refused as third-party,
  bytes preserved.
- User-modified reference conflict: blocked without force, preserved; with
  force only owned files are replaced.
- Symlink destination rejected (`unsafe managed …`) and target untouched.
- `init --dry-run` on an empty repo: 8 planned actions (4 surfaces + 4 skills),
  zero filesystem mutations; preview statuses equal apply outcomes.

## Acceptance criteria

- [x] Reference-only drift is detected by check/preview/doctor and fixed by apply.
- [x] Preview (dryRun/check) never writes, including the skills lock.
- [x] User files, third-party skills and symlink destinations are never overwritten; conflicts are explicit.
- [x] Second apply is a no-op (no rewrites/mtime changes).
- [x] Focused suites pass; counts recorded in Completion notes.

## Test steps

1. Focused vitest: sync, init, skills install suites.
2. Isolated temp-repo run through the built CLI (also TASK-0169).

## Risks

- Legacy locks lack per-file checksums: changed legacy-owned files will read as
  conflicts (safe direction) until a forced refresh re-proves them; document in
  `docs/concepts/agent-skills.md` (TASK-0165).
- Partial write failure mid-skill leaves a mixed tree; per-file checksums in the
  lock are only upserted after all writes, so the next run re-detects drift.

## Rollback plan

Focused commit revert (install/sync/init + tests); locks written by the new
code stay readable by the old code (additive field).

## Completion notes

Completed 2026-12-26.

- `installSkills` plans per file (per-file checksums, optional on legacy locks),
  writes only changed files, never deletes the skill directory, refuses
  symlink/hardlink/non-regular destinations; `sync` preview and apply share
  the same decision (`dryRun`), and `init --dry-run` previews surfaces + skills
  (ENOENT distinguished from read errors). `optimize.ts` `canonicalInner`
  mirrors the new Codex inner so `--fix` cannot revert it.
- Evidence: sync/init/optimize suites 31 pass, including reference-only
  preview/apply with user-file preservation, legacy-lock refusal (lock deleted
  -> `refused-third-party`, bytes preserved), and the symlink-destination guard
  test (symlink creation is EPERM-limited on this Windows host; the guard path
  is lstat-based). Isolated consumer run (TASK-0169): second sync leaves mtimes
  unchanged; unmanaged AGENTS.md init refusal exits 4 with bytes intact.
- Legacy locks without per-file checksums now read as conflicts on changed
  files (safe direction) until a forced refresh re-proves them.
