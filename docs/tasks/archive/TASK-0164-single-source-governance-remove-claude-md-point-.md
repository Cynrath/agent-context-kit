---
id: "TASK-0164"
title: "Single-source governance: remove CLAUDE.md, point everything to AGENTS.md, drop historical pointers from AGENTS.md"
status: completed
schemaVersion: 2
dependencies:
  []
createdAt: "2026-12-26"
completedAt: "2026-12-26"
---


## Purpose

User decision (2026-12-26): this repository is governed from a single md file.
`CLAUDE.md` duplicates `AGENTS.md` rules and drifts (e.g. the stale `task "<title>"`
command form fixed in TASK-0162); every agent surface should point at `AGENTS.md` as the
one authoritative policy. The same pass removes the remaining historical pointers from
`AGENTS.md` (the `docs/v0.2.0/**` example in Version truth and the historical-archives
note added by TASK-0162) — they are unnecessary in the single governance file. This is a
repo-governance change only: ACKit's product support for `CLAUDE.md` in consumer repos
(init shims, instruction-graph provider detection) is unchanged.

Expanded by user decision (2026-12-26, same day): not only Claude — every other agent
surface in this repo also points at AGENTS.md only. Repo inventory verified in terminal:
`GEMINI.md` (managed pointer shim) and `.github/copilot-instructions.md` (48-line
duplicated governance summary that already drifted twice today) are the remaining
agent-specific governance surfaces; no `.gemini/settings.json`, `.cursor/`, or
`.continue/` governance files exist in this repo (`.agents/` holds product skills, not
governance).

Verified impact before implementation (2026-12-26):
- `.github/copilot-instructions.md` already names `AGENTS.md` authoritative; no CLAUDE.md
  pointer. README/CONTRIBUTING have no CLAUDE.md pointers.
- `tests/contract/readme-current.test.ts` reads repo-root `CLAUDE.md`
  (VERSION_AGNOSTIC_FILES + rebuild-instruction list) — must drop the deleted file.
- Other CLAUDE.md test references are consumer-fixture behavior (init shims, provider
  fixtures) and remain valid untouched.

## Scope

- Delete repo-root `CLAUDE.md`.
- `AGENTS.md`: remove `CLAUDE.md` from canonical entry-point item 1 (AGENTS.md +
  copilot-instructions remain, AGENTS.md authoritative/single source); remove the
  `docs/v0.2.0/**` example from Version truth (generalize to "historical versioned
  documents"); remove the historical-archives paragraph (`docs/v0.2.0/`, `docs/rebuild/`
  pointers). Keep legacy .NET immutability policy (current safety governance, not a
  historical pointer).
- `.github/copilot-instructions.md`: fix stale `task "<title>"` to `task create "<title>"`;
  generalize the Release Status clause the same way (drop `docs/v0.2.0/**` mention).
- `tests/contract/readme-current.test.ts`: remove `CLAUDE.md` from both repo-file lists.
- Delete repo-root `GEMINI.md` (pure AGENTS pointer shim; single-source decision).
- `.github/copilot-instructions.md`: shrink from duplicated governance summary to a thin
  pointer-only surface (GitHub Copilot reads this exact path; content = follow root
  `AGENTS.md`, duplicate no policy). Keep the hand-maintained note.

## Out of scope

- Product agent-shim support (`CLAUDE.md`/`GEMINI.md` generation for consumer repos in
  `src/**`, templates, consumer fixtures, and guides describing `ackit init` shims)
  stays unchanged.
- Deleting or moving the historical trees themselves (`docs/v0.2.0/**`, `docs/rebuild/**`,
  archives/evidence stay verbatim; only governance pointers are removed).
- `.agents/skills/**` product skills (not governance surfaces).
- Version bump, tag, publish, push (user-authorized only).

## Affected files

- CLAUDE.md (deleted)
- GEMINI.md (deleted)
- AGENTS.md (entry points, Version truth, historical-archives note)
- .github/copilot-instructions.md (task command form, Release Status clause)
- tests/contract/readme-current.test.ts (repo-file lists)
- docs/tasks/active/TASK-0164-single-source-governance-remove-claude-md-point-.md (this file)

## Required tests

- `node dist/cli/index.js task doctor` — integrity OK.
- `node dist/cli/index.js doctor` — all checks pass (watch managed-assets behavior after
  CLAUDE.md deletion; record exact result).
- `node dist/cli/index.js scan --ci` — exit 0, no new findings.
- Focused vitest: `tests/contract/readme-current.test.ts` +
  `tests/contract/docs-behavior.test.ts`; record counts.
- Grep: zero `CLAUDE.md` pointers in AGENTS.md / copilot-instructions.md governance text;
  zero `docs/v0.2.0` pointers in AGENTS.md.

## Acceptance criteria

- [x] `CLAUDE.md` and `GEMINI.md` deleted; copilot-instructions.md is pointer-only
  (no duplicated policy); `git status` shows only expected governance changes.
- [x] AGENTS.md governs alone: no CLAUDE.md entry, no historical-archives paragraph, no
  `docs/v0.2.0/**` pointer in Version truth; legacy immutability policy intact.
- [x] copilot-instructions.md uses `task create "<title>"` and the generalized clause.
- [x] readme-current.test.ts no longer reads CLAUDE.md; focused tests pass with counts.
- [x] task doctor + doctor + scan --ci pass after edits; evidence in Completion notes.

## Test steps

1. Apply Scope edits; `git diff --stat` + status review (expect: D CLAUDE.md, M AGENTS.md,
   M copilot-instructions.md, M readme-current.test.ts, untracked task files only).
2. Grep checks above.
3. ACKit validation trio + focused vitest in the interactive terminal.
4. If doctor flags the missing CLAUDE.md managed asset, record exact output and assess
   config surface (`ackit.yml` has no CLAUDE target — verified by grep) before any fix.

## Risks

- Claude Code does not read AGENTS.md natively (see provider-capabilities fixture):
  accepted tradeoff of the user's single-source decision for this repo; other agents and
  the copilot pointer surface keep working from AGENTS.md.
- Managed-asset sync (`ackit sync`/init) could recreate CLAUDE.md shim in this repo;
  doctor result in test steps decides whether a config/target adjustment is needed as a
  follow-up (not improvised here).

## Rollback plan

Focused commit revert restores CLAUDE.md and pointers (docs/tests only).

## Completion notes

Completed 2026-12-26 (single-source decision expanded same day: CLAUDE.md + GEMINI.md
deleted, copilot pointer-only).

Evidence (repository-built CLI, 2026-12-26):
- `git status`: D CLAUDE.md, D GEMINI.md, M AGENTS.md, M .github/copilot-instructions.md,
  M docs/MAINTENANCE_MODE.md (TASK-0162), M tests/contract/readme-current.test.ts;
  untracked task files only otherwise. Historical trees untouched.
- Grep: zero `CLAUDE.md`/`GEMINI.md`/`docs/v0.2.0` pointers in AGENTS.md +
  copilot-instructions.md.
- `ackit task doctor` → integrity OK. `ackit doctor` → exit 0, all checks pass;
  managed-assets note dropped 3 → 2 after CLAUDE.md deletion and stayed exit 0 after
  GEMINI.md deletion (no recreation requirement; `ackit.yml` has no CLAUDE target).
- `ackit scan --ci` → exit 0, readiness 98/100, 7 pre-existing LOW findings only.
- Focused vitest: readme-current (9 tests) + docs-behavior (6 tests) = 15/15 passed.
- Context7 (/websites/agents_md): AGENTS.md is the open cross-agent format; Claude Code
  not reading it natively is the accepted tradeoff recorded in Risks.

Supersession note (2026-12-26, same day): the user corrected the deletion approach —
other agent files must contain ONLY the ackit managed pointer block (Gemini example
given by user), not be deleted. CLAUDE.md/GEMINI.md restoration as block-only shims and
copilot block-only reduction are tracked in TASK-0165; the deletions above are
superseded, this record stays as the intermediate-state evidence.
