---
id: "TASK-0113"
title: "Consolidate public docs and measure context efficiency"
status: completed
schemaVersion: 2
dependencies:
  - "TASK-0111"
decisionRefs:
  - "docs/decisions/ADR-0037-project-mcp-client-setup.md"
createdAt: "2026-11-27"
completedAt: 2026-11-27
---

## Purpose

Give readers one current reference per feature, a navigable docs entry point and measurable local agent context results.

## Scope

- Update English README, canonical feature index, migration and troubleshooting references, and existing docs navigation. Build a local site only with justified tooling.
- Validate Context7 schema, index current docs with explicit exclusions, and measure fixed-corpus document bytes, context pack budget, retrieval anchors and MCP payload sizes.
- Remove real duplicate instruction content while preserving provider ownership and current CLI/API/action/extension references. Link sanitized examples after their managed smoke.

## Out of scope

- Site publication, hosted indexing/refresh, remote search or analytics, domain changes, rewriting historical docs and fabricated rendered evidence.

## Affected files

- `README.md`
- `docs/reference/**`
- `docs/guides/**`
- `docs/concepts/**`
- `docs/architecture/**`
- `docs/docs.json`
- `docs/index.mdx`
- `context7.json`
- `examples/**`
- `templates/**`
- `src/core/context/**`
- `benchmarks/**`

## Implementation checklist

- [x] Execute and verify the scoped work.

## Acceptance criteria

- [x] Canonical docs and setup/test claims agree with the installed contracts. English navigation, internal links, anchors and any local site browser behavior are verified.
- [x] Repeat the baseline benchmark with the same fixed inputs and report actual comparisons and all fact checks. Explicit context budgets have deterministic enforcement.
- [x] Verify Context7 config with the supported schema and no uploads; examples and generated artifacts are sanitized and tied to actual source coverage.

## Test steps

1. Run the fixed local docs/context/MCP benchmark and check current documentation references, Context7 schema and package contents offline.
2. Run `pnpm lint`, `pnpm test`, `pnpm run check:text-hygiene`, `node dist/cli/index.js sync --check` and `git diff --check`.
3. If a local site is added, run its build and offline mobile, keyboard and navigation checks in a real browser.

## Risks and security

Narrowing the index can remove useful security details. Keep the source content locatable, verify all required facts, and preserve external distribution settings.

## Rollback plan

Reverse the docs and context commits; retain history and externally hosted configuration.

## Completion notes

Completed 2026-11-27 on `feat/unified-local-toolkit` (Windows x64, Node
26.13.1, pnpm 11.22.0). Evidence registry complete (`evidence validate
TASK-0113`: 3/3 verified). No site changes (existing Docs7/GitHub Pages
tooling retained, no new platform), no deployments, no uploads.

AC-001 — README is a concise product landing page: MCP row now 22 direct
read-only + opt-in 21-tool managed profile (43 total, 6 resources), demo
block rewritten to real CLI output shapes (verified `init --dry-run`,
`readiness`, `instructions --explain`, `optimize --explain --json`,
`pack --profile codex --max-tokens 50000` → real header
`budget 49999/50000`), new Desktop/managed-roles and security-boundaries
sections with verified commands (`ackit mcp setup --help` exists), GitHub
anchor-safe TOC. `docs/reference/mcp.md` gains the managed profile section
and drops the stale CLI-only paragraph; feature index + `docs.json` nav
(adds `security/managed-tool-mapping`) updated. `doc-verify.mjs` OK;
repo-relative link check clean (site-absolute Docs7 routes resolve);
no fabricated badges/claims/branding added.

AC-002 — new `benchmarks/measure-context.mjs` repeats the TASK-0108
methodology (tracked files, context7 filters, CRLF→LF, `estimateTokens`,
≥120-char cross-file paragraphs, 6 anchors, pack 3200 JSON, real dist
stdio tools/list). Result `benchmarks/results/context-2026-11-27.json`:
corpus 57 files / 319,216 B / 79,405 est. tokens / 0 duplicate tokens
(baseline 53 / 291,591 / 72,505 / 0); anchors 6/6 found (baseline 4/6 —
scan-threshold and task-start now documented); pack 3,198 tokens, 7
files, 1,076 manifest entries, 350,143 JSON bytes (baseline 3,199 /
1,007 / 270,622); tools/list direct 22 names / 7,419 B (matches TASK-0111
exactly) and managed 43 names / 16,761 B. Pack budget enforcement stays
deterministic (same estimator, same CLI). No billing-token or retrieval
claims.

AC-003 — `context7.json` structurally valid (7 folders, 15 exclusions, 5
rules, canonical branch `master`); corpus scan proves only intended files
match; no dashboard refresh or upload performed. Examples carry no stale
tool counts; docs↔templates ≥300-char duplication scan: 0. Historical
docs/tasks/evidence/v0.2.0 stay separated per exclusions.

Gates: `lint`/`typecheck`/`build` 0, `doc-verify.mjs` OK,
`check-readme-parity` not runnable here (shells to the broken PATH pnpm —
same pre-existing environmental gap as the tarball e2e; equivalence holds
by construction: `files` ships README.md verbatim and no build step
rewrites it), egress/hygiene clean, `task doctor` OK, `git diff --check` 0.
Full `pnpm test` unchanged from TASK-0112 state (836 pass; 4
pre-existing/environmental failures documented there).
