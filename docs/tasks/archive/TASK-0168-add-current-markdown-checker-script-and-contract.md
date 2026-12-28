---
id: "TASK-0168"
title: "Add current Markdown checker script and contract"
status: completed
schemaVersion: 2
dependencies:
  - "TASK-0165"
createdAt: "2026-12-26"
completedAt: "2026-12-26"
---


## Purpose

Current-facing Markdown (guides, reference, concepts, architecture, security,
root docs, skill copies) had no repeatable local check: broken local links,
unclosed fences/frontmatter, skipped heading levels, control characters and
template/installed skill drift were only caught by ad-hoc review. Existing
contract tests assert specific claims but do not validate document structure.

## Scope

- `scripts/check-markdown.mjs` (+ `.d.mts` declaration): selects current-facing
  `.md` files via git ls-files (cached + untracked, exclude-standard), excluding
  CHANGELOG files and historical/task trees; reports missing final newline,
  control characters (via `checkText` from `check-text-hygiene.mjs`), unclosed
  frontmatter/fences, skipped heading levels, merge-conflict markers, and
  unresolved local links outside code fences and inline code. Verifies every
  `.agents/skills/**` file is byte-identical to its `templates/skills/**`
  mirror (and vice versa).
- Path safety: each selected file must realpath inside the repo root and be a
  regular file, otherwise the script fails closed.
- `pnpm check:markdown` script; referenced from AGENTS.md validation list.
- `tests/contract/markdown.test.ts`: runs the script and unit-tests
  `inspectMarkdown` on valid/invalid samples, plus the provider-pointer files.

## Out of scope

- Fragment/anchor target validation, table-syntax lint, full frontmatter schema
  validation, rendering, remote link checks (offline), generated-Markdown
  engines. These remain known limits, recorded in Completion notes, not claimed.
- Historical trees (`docs/v0.2.0/**`, `docs/rebuild/**`, archives, ADRs) and
  `docs/tasks/**` are never rewritten by this checker.

## Affected files

- scripts/check-markdown.mjs, scripts/check-markdown.d.mts
- package.json (`check:markdown`)
- tests/contract/markdown.test.ts
- AGENTS.md validation command list (pointer only)

## Required tests

- Script passes on the repository after TASK-0165 doc fixes (record file count).
- Unit cases: unclosed frontmatter, skipped heading, unclosed fence, missing
  local link, missing final newline each produce exactly one issue; a link
  inside a fenced example produces none.

## Acceptance criteria

- [x] `pnpm check:markdown` exits 0 on the repo and is wired into package scripts.
- [x] Checker catches each invalid sample class in unit tests.
- [x] Skill template/installed mirrors are byte-identical for every file.
- [x] Known limits (anchors/tables/rendering) are recorded, not claimed as checked.

## Test steps

1. `pnpm check:markdown`
2. `pnpm exec vitest run tests/contract/markdown.test.ts`

## Risks

- Over-strict selection could flag intentional historical files; mitigated by
  the current-files allowlist regex and CHANGELOG exclusion.
- `git ls-files` dependence: script must run inside a git checkout (repo CI does).

## Rollback plan

Remove script, package entry and contract test (focused revert).

## Completion notes

Completed 2026-12-26.

- `scripts/check-markdown.mjs` (+ `.d.mts`), `pnpm check:markdown`, and
  `tests/contract/markdown.test.ts` (3 tests) added; AGENTS.md validation list
  references it. Final run: `Markdown: 73 files, 0 issues`.
- Checks: final newline, control characters (via check-text-hygiene `checkText`),
  unclosed frontmatter/fences, skipped heading levels, merge markers, local
  links outside fences/inline code, and byte-identical skill mirrors
  (`.agents/skills/**` <-> `templates/skills/**`), with realpath containment.
- Known limits, not verified by this checker: fragment/anchor targets, table
  syntax, full frontmatter schema, rendering, remote links (offline by design),
  generated-Markdown engines.

Dependencies: TASK-0165
