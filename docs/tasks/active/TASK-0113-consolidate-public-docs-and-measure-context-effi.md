---
id: "TASK-0113"
title: "Consolidate public docs and measure context efficiency"
status: pending
schemaVersion: 2
dependencies:
  - "TASK-0111"
decisionRefs:
  - "docs/decisions/ADR-0037-project-mcp-client-setup.md"
createdAt: "2026-11-27"
completedAt: null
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

- [ ] Execute and verify the scoped work.

## Acceptance criteria

- [ ] Canonical docs and setup/test claims agree with the installed contracts. English navigation, internal links, anchors and any local site browser behavior are verified.
- [ ] Repeat the baseline benchmark with the same fixed inputs and report actual comparisons and all fact checks. Explicit context budgets have deterministic enforcement.
- [ ] Verify Context7 config with the supported schema and no uploads; examples and generated artifacts are sanitized and tied to actual source coverage.

## Test steps

1. Run the fixed local docs/context/MCP benchmark and check current documentation references, Context7 schema and package contents offline.
2. Run `pnpm lint`, `pnpm test`, `pnpm run check:text-hygiene`, `node dist/cli/index.js sync --check` and `git diff --check`.
3. If a local site is added, run its build and offline mobile, keyboard and navigation checks in a real browser.

## Risks and security

Narrowing the index can remove useful security details. Keep the source content locatable, verify all required facts, and preserve external distribution settings.

## Rollback plan

Reverse the docs and context commits; retain history and externally hosted configuration.

## Completion notes

(placeholder)
