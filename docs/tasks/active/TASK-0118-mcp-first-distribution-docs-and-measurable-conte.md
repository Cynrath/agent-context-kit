---
id: "TASK-0118"
title: "MCP-first distribution docs and measurable context optimization"
status: pending
schemaVersion: 2
dependencies:
  - "TASK-0117"
createdAt: "2026-11-27"
completedAt: null
---

## Purpose

Make MCP the verified preferred surface for ACKit agent workflows (CLI fallback), ship a real installable optional managed/desktop distribution tested from isolated packed consumers, keep the professional English README/docs accurate, and deliver measurable context-efficiency improvement instead of corpus growth.

Baseline (TASK-0108): 53 docs files, 291591 B, 72505 est. tokens, 4/6 anchors, 3200-token pack 3199 tokens, 1007 manifest records, 270622 JSON B. TASK-0113 outcome: 57 files, 319216 B, 79405 tokens, 6/6 anchors, 3200-token pack 3198 tokens, 1076 records, 350143 JSON B (+9.5% tokens, +29.4% pack JSON, no reduction). Compact MCP responses improved earlier (full scan 123624 B vs compact page 2680) but the broader token goal is unmet.

## Scope

- MCP-first parity audit: CLI/API/MCP gaps closed with narrow typed read/query + permission-gated transitions only (canonical stores, evidence freshness, independent verification, completion gates; no generic `run ackit <anything>`, no force-complete, no fake evidence, no MCP-to-CLI recursion); root precedence explicit root > env > approved cwd; file-URI canonicalization; reject home/system/install/ambiguous roots, untrusted hints, root widening, per-call overrides; per-session canonical root; revocation invalidates pending work; nested repos/worktrees/Unicode/spaces/symlink/multi-client/cancel coverage.
- Extend `ackit mcp setup` (per ADR-0037) + Desktop UI same canonical service: detection, preview/apply/status/uninstall, exact root+client, global scope, backups/owned entries, lossless formats, concurrency checks, no unrelated-config overwrite, correct uninstall; verified adapters (Codex, Claude Code/Desktop, Cursor, VS Code/Copilot, OpenCode, Gemini CLI as applicable) with truthful manual config for unsupported formats; disposable-settings verification (config round-trip vs real stdio invocation vs remote model session distinguished; no live login/config edits).
- Distribution: optional managed/desktop installable via local packed/offline prepared artifacts (no publish); tarball `files`/exports/import resolution verified from clean isolated consumers without workspace symlinks or source-tree paths; desktop native resources/scripts/locale/licenses + local-tools runtime deps included via explicit packaging; lightweight root install unchanged; install/launch/uninstall/rollback docs executed verbatim offline.
- Docs: README as English product landing (CLI/MCP/Desktop roles, verified install/quickstart, examples, client matrix, genuine sanitized Desktop screenshots only if obtainable, offline/security boundaries, docs links, contribution); detail in `docs/{guides,reference,concepts,security,architecture}` + `docs.json`/`index.mdx` nav; link/anchor/nav/build checks; fictional English fixtures; real permission-gated XLSX/DOCX/PDF/TXT generated + read back with integrity/metadata (not name-only samples).
- Context optimization (real, measured): re-run `benchmarks/measure-context.mjs` fairly on fixed corpus + fixed fact queries; separately measure Context7-eligible corpus; validate `context7.json` against supported schema, keep canonical branch `master`; re-evaluate eligible scope (keep guides/reference/concepts/security/architecture; exclude historical ADRs, benchmark internals, obsolete/versioned docs, task archives, evidence, source/fixtures/generated junk, duplication); keep stable feature index + canonical anchors + concise agent discovery entry; no hosted refresh/upload or invented retrieval claims. Target: eligible docs at or below 72505 estimate where feasible without losing facts; keep 6/6 existing + add desktop install/approval/root/rollback/security facts. Fix manifest-overhead (why 3200-token pack serializes >350 KB): preserve full JSON contracts + explicit complete-manifest access, add compact/paged summaries with strict budgets + drill-down (no silent truncation); report token budget vs serialized envelope overhead separately. Improve instruction-graph/template/skill duplication + ranking with evidence; scan active vs suppressed + ACKIT099 semantics preserved; raw output/exit codes compatible.

## Out of scope

- Native implementation (TASK-0116), tool hardening (TASK-0117), site publication, hosted indexing/refresh, remote search/analytics, domain changes, historical-doc rewrites, fabricated screenshots/benchmarks, push/publish/release.

## Dependencies

- TASK-0117 (tools + broker must be real before distribution/docs claims).

## Affected files

- `src/cli/**`, `src/mcp/setup/**`, `packages/desktop/**` (setup-service surface only)
- `README.md`, `docs/**`, `context7.json`, `benchmarks/**`, `benchmarks/results/**`
- `scripts/isolated-package.mjs`, `scripts/action-consumer-smoke.mjs`, `package.json` (`files`/exports), `packages/*/package.json`
- `examples/**`, `templates/**`, `src/core/context/**`
- `docs/evidence/**` for TASK-0118

## Implementation checklist

- [ ] Execute and verify the scoped work.

## Acceptance criteria

- [ ] AC-001 MCP-first + distribution: parity audit closed; `mcp setup` + Desktop setup share the canonical service; installed-client round-trips verified in disposable settings; packed/offline install → launch → uninstall/rollback executed verbatim from clean isolated consumers (dev symlinks not accepted as proof); lightweight root install unaffected.
- [ ] AC-002 Docs: README/docs/anchors/nav/build verified (`doc-verify`, link check, site build if changed, mobile/keyboard if UI changed); no fabricated UI/output/performance claims; examples are real gated-tool outputs read back with integrity.
- [ ] AC-003 Context (measured, honest): fixed-corpus rerun recorded (bytes/tokens/anchors/pack budget/manifest count/full-vs-compact scan+readiness+pack payloads/tool inventory/method+versions); eligible docs reduced toward ≤72505 with new desktop facts retained (or residual growth explicitly justified by new functionality + default-path savings quantified); manifest overhead diagnosed and compact/paged path demonstrated; no fact removal or metric gaming.

## Test steps

1. `benchmarks/measure-context.mjs` fixed rerun + Context7-eligible rerun; `context7.json` schema validation; pack budget enforcement determinism check; duplicate-paragraph scan; anchor checks (6/6 + new desktop facts).
2. Packed tarball isolated-consumer battery (direct 22 + managed over real stdio + real broker, task lifecycle gate-block, pack/policy/doctor from packed consumer); Action consumer smoke; `mcp setup --dry-run/--apply/status/--uninstall` round-trips on disposable fixtures per supported client.
3. `pnpm lint`, `format:check`, `typecheck`, `build`, `test` (affected), `smoke:cli`, `smoke:package`, `smoke:action` (with session-local pinned toolchain note if machine launcher still broken), extension gates, `sync --check`, `scan --ci`, `readiness`, `check-text-hygiene`, `check-offline-egress`, `check-readme-parity`, `doc-verify`, `git diff --check`.

## Risks and security

- Narrowing the index can remove security detail; keep source locatable, preserve managed sync + complete schema + Readiness evidence; no invented deductions or score targets.
- Distribution must not ship secrets, credentials, `.ackit/` internals, tarballs, transcripts, real settings, temp fixtures, or generated reports; verify package contents + binary metadata + licenses.
- No silent network behavior: runtime offline after install; explicit preparation is separate from runtime; user-approved subprocesses/clients may use network — state the distinction accurately.

## Rollback plan

Revert TASK-0118 commits newest-first; docs/context return to prior state; packed artifacts removed; standalone fallback preserved.

## Completion notes

(placeholder — blocked on TASK-0117.)
