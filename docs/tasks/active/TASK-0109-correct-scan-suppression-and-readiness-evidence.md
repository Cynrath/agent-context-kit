---
id: "TASK-0109"
title: "Correct scan suppression and Readiness evidence"
status: pending
schemaVersion: 2
dependencies:
  - "TASK-0108"
decisionRefs:
  - "docs/decisions/ADR-0035-evidence-based-scan-and-readiness.md"
createdAt: "2026-11-27"
completedAt: null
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

- [ ] Execute and verify the scoped work.

## Acceptance criteria

- [ ] Focused tests first reproduce offset/suppression, inaccurate reports, false Readiness evidence and gate failure paths. Corrected tests pass for legitimate suppression and actual detection.
- [ ] CLI, JSON, Markdown, HTML, SARIF, SDK, MCP, Action and extension retain compatible contracts and share actionable classifications. Required readiness failures cannot pass.
- [ ] Before/after results for both repositories and actual category deductions are recorded; full local type, quality, compatibility and offline checks pass.

## Test steps

1. Run `pnpm exec vitest run tests/security/secrets tests/unit/reporting tests/integration/mcp` and selected readiness, baseline, policy and CLI suites before and after fixes.
2. Run `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`, `pnpm test`, both packed consumer smokes and `node scripts/check-offline-egress.mjs`.
3. Run `node dist/cli/index.js scan`, `scan --ci`, `--json readiness` for destination and a read-only source scan, then `task doctor` and `git diff --check`.

## Risks and security

Changing suppression effectiveness can legitimately surface findings. Existing structured report totals remain aggregate for compatibility; human summaries expose classifications.

## Rollback plan

Reverse the focused implementation and invalidate affected cache entries. Keep baseline files, policy and published artifacts unchanged.

## Completion notes

(placeholder)
