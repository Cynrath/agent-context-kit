---
id: "TASK-0114"
title: "Verify and review the integrated offline toolkit"
status: pending
schemaVersion: 2
dependencies:
  - "TASK-0112"
  - "TASK-0113"
createdAt: "2026-11-27"
completedAt: null
---

## Purpose

Prove compatibility, platform and authorization claims before considering any separately authorized integration or release.

## Scope

- Run final matrix on the exact integration state, inspect package contents, native installer/update isolation and offline runtime, externally visible files, privacy and attribution.
- Verify all tasks, evidence and blockers, actual platform and client results, DOCX defect outcome, and cross-platform CI where authorized.
- Record final commits and preserve master, original source, stable artifacts, and existing local user state.

## Out of scope

- Remote mutations, publishing, deployment, release/tag changes, history rewrite, live state migration and source operator cutover.

## Affected files

- `docs/tasks/active/**`
- `docs/tasks/archive/**`
- `docs/evidence/**`
- `examples/**`

## Implementation checklist

- [ ] Execute and verify the scoped work.

## Acceptance criteria

- [ ] All required local, supported-platform, installed-client and exact-head CI verification has observed results. Any missing mandatory result retains an open gate.
- [ ] CLI/API/SDK/MCP, Action and VS Code contracts and all local data/control security boundaries pass. Real fixtures are read back, metadata checked and tied to source evidence.
- [ ] Task completion and archive gates agree with evidence. Summarize exact Git state and conditional rollback steps without changing upstream.

## Test steps

1. Run frozen install, lint, format, typecheck, conditional schema generation, build, tests, configured CLI gates, package/Action smoke, extension build/tests, text hygiene and offline egress checks.
2. Verify native and installed-client smoke, real artifacts, docs/context benchmark, privacy/license review and per-platform results. Run `git diff --check` and `git status --short --branch`.
3. Use `node dist/cli/index.js task doctor`, `evidence validate`, workflow/drift and independent verification where configured. Keep mandatory unknowns unchecked.

## Risks and security

Exact-head CI and non-Windows runtime cannot be inferred from local tests. Missing infrastructure or required authorization blocks signoff without undoing finished local work.

## Rollback plan

Follow the focused-commit and per-client owned rollback paths. Keep the original service and published versions available.

## Completion notes

(placeholder)
