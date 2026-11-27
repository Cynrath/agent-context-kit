---
id: "TASK-0109"
title: "Correct scan suppression and Readiness evidence"
status: completed
schemaVersion: 2
dependencies:
  - "TASK-0108"
decisionRefs:
  - "docs/decisions/ADR-0035-evidence-based-scan-and-readiness.md"
createdAt: "2026-11-27"
completedAt: 2026-11-27
---

## Purpose

Give users consistent security gates and visible suppression audits. Make Readiness reproducible from observed repository evidence.

## Scope

- Derive active findings, suppressed originals and suppression audits consistently across report and consumer surfaces. Keep raw machine-readable contracts and existing intentional policy semantics.
- Require precise, justified inline markers, check CRLF/LF, Unicode, multiline quoting, expiration and unknown markers, and invalidate stale rule caches.
- Remove fabricated evidence from all Readiness deduction categories. Share configured scan/Readiness input orchestration and keep required gates fail-closed.

## Out of scope

- Score tuning, fixture-name cases, weakened severity/readiness thresholds or broad allowlists, real credentials or edits to the source repository.

## Affected files

- `src/core/scanner/**`
- `src/core/cache/**`
- `src/core/policy/**`
- `src/core/reporting/**`
- `src/core/readiness/**`
- `src/cli/commands/scan.ts`
- `src/cli/commands/readiness.ts`
- `src/mcp/server.ts`
- `extensions/vscode/src/**`
- `tests/**`
- `docs/reference/**`

## Implementation checklist

- [x] Execute and verify the scoped work.

## Acceptance criteria

- [x] Focused tests first reproduce offset/suppression, inaccurate reports, false Readiness evidence and gate failure paths. Corrected tests pass for legitimate suppression and actual detection.
- [x] CLI, JSON, Markdown, HTML, SARIF, SDK, MCP, Action and extension retain compatible contracts and share actionable classifications. Required readiness failures cannot pass.
- [x] Before/after results for both repositories and actual category deductions are recorded; full local type, quality, compatibility and offline checks pass.

## Test steps

1. Run `pnpm exec vitest run tests/security/secrets tests/unit/reporting tests/integration/mcp` and selected readiness, baseline, policy and CLI suites before and after fixes.
2. Run `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`, `pnpm test`, both packed consumer smokes and `node scripts/check-offline-egress.mjs`.
3. Run `node dist/cli/index.js scan`, `scan --ci`, `--json readiness` for destination and a read-only source scan, then `task doctor` and `git diff --check`.

## Risks and security

Changing suppression effectiveness can legitimately surface findings. Existing structured report totals remain aggregate for compatibility; human summaries expose classifications.

## Rollback plan

Reverse the focused implementation and invalidate affected cache entries. Keep baseline files, policy and published artifacts unchanged.

## Completion notes

Windows x64, Node 26.13.1 and pnpm 11.22.0 unless otherwise stated.
Implementation b95a441. Cache contract follow-up 8bfdf5c.

- Before implementation, 11 of 13 new assertions failed. They reproduced
  LF/CRLF position drift, an extra suppressed line, string and fenced-example
  directives, an absent reason, a rule ID in the reason, an advisory-only
  severity failure, and invented Readiness evidence.
- After implementation, 86/86 focused scan/report/policy/SDK/MCP tests passed
  in 19 files. The cache, scanner and Readiness rerun passed 28/28 in five
  files after updating the invalidation fixture to test both the current and
  previous rule schema.
- Frozen install, lint, format, typecheck, build, CLI scaffold, isolated npm
  package, external Action, text hygiene, offline source scan, config check,
  task doctor, skills validation, doctor and diff checks returned 0.
  Existing managed-file ownership differences remain documented in TASK-0108.
  Installed VS Code 1.148.0 ran the actual extension integration against an
  isolated workspace and sibling profile, 7/7. The initial test put its
  profile inside the scanned project and failed five cases. The corrected
  fixture passed. Extension typecheck, lint, build and eight unit tests ran.
- The full suite passed on Linux x64 / Node 24.22.3, 128 files and 798 tests
  using `pnpm test --maxWorkers=4` in a disposable snapshot. The separate
  Linux `docker run --network none` run passed 66/66 focused and offline
  runtime tests and `scan --ci`. Earlier Windows full attempts exposed the
  stale cache fixture and contention while the root build and package
  test were running together. The cache regression is independently
  verified on Windows and in the full Linux run. The integrated task will
  repeat the platform matrix on the final program state.
- ACKit comparison, with caching disabled: 1,001 files, 8 active low
  findings, 176 suppressed originals and no inline audit advisories.
  The CI severity and Readiness gates passed. Readiness changed 89 to 98.
  The remaining deduction is an exact duplicate under the historical
  rebuild decisions, backed by the context pack hash.
- Standalone comparison at the original Git revision: 592 files, zero
  active originals, 42 suppressed originals and 42 inline audit advisories.
  Both gates passed. Readiness changed 89 to 100 with no deductions.
  The original baseline scan refreshed the ignored ACKit cache. Subsequent
  comparison scans explicitly disabled caching. Tracked source state
  remains clean and its running operator and credentials were untouched.
- Public JSON and original finding IDs remain compatible. The new SDK
  inspection projection is additive. Terminal and exported reports expose
  the distinction between active findings and suppression evidence. The
  gate returns environment failure when required Readiness inputs are
  unavailable. An explicitly gated ACKIT099 policy remains enforceable.

No hosted check is claimed for this integration branch.
