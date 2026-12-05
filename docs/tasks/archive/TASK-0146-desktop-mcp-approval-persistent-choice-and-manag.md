---
id: "TASK-0146"
title: "Desktop MCP approval persistent choice and managed read approval bypass"
status: completed
schemaVersion: 2
dependencies: []
createdAt: "2026-12-05"
completedAt: 2026-12-05
---

## Purpose

Fix two confirmed security regressions from real global npm Desktop/MCP acceptance: (1) `legacy-producer.ts` `BROKER_CHOICES` lacks `persistent`, so tunnel-session read approvals offering `persistent` are silently skipped by `validLegacyRequest()` and time out after 60s (broker + WebView already support it); unify on the canonical approval-choice contract with safe redacted diagnostics for invalid requests. (2) `ackit_text_read` in `src/mcp/managed-documents.ts` calls `core.readText` after `safePath` only, bypassing the `authorize-read`/`approvedPath`/digest/TOCTOU contract used by `ackit_doc_read` and `read_file`; apply the same contract and harden the other managed read tools against the same bypass class. Add a tunnel-session → legacy producer → broker → presenter → decision → MCP result regression test (once/deny/persistent/block/session/timeout; no content without approval when auto-approve is off).

## Scope

- `packages/desktop/src/native-approval.ts`: export canonical `APPROVAL_CHOICES` (+ set) as the single source of truth.
- `packages/desktop/src/broker.ts`: consume the canonical set (no behavior change, same 10 choices).
- `packages/desktop/src/legacy-producer.ts`: consume the canonical set (adds `persistent`); invalid requests emit a safe redacted diagnostic (id + reason code only, never target/preview) once per file, still skipped fail-closed.
- `src/mcp/managed-documents.ts`: `ackit_text_read` uses the full managed read contract (`approvedPath`, `digest`, `filePolicy authorize-read`, equality + digest TOCTOU recheck) before `readText`.
- `src/mcp/managed-fileops.ts`: `read_text_file` legacy op stops reading content before approval (stat size for the preview); `ackit_fs_read_many` adds digest/TOCTOU binding per file after `authorize-read`.
- New regression test `tests/integration/mcp/managed-read-approval.test.ts`: real broker + real legacy producer + scripted presenter + real `LocalCore`/MCP tool handlers; covers once/deny/persistent/block/session/timeout + no-content-without-approval; synthetic fixtures only.
- `docs/evidence/TASK-0146*` redacted with `<disposable-temp>` placeholders; no personal absolute paths.

## Out of scope

- No scanner/engine changes (TASK-0143/144 preserved as-is).
- No new runtime/prod dependencies.
- No `master` push/merge, tag/publish/release/deploy, CI dispatch, GIO mutation, global npm/VS Code/Desktop state changes.
- No full `pnpm test` (focused suites + one `smoke:package` only; broad verification via GitHub CI).

## Dependencies

- None (standalone; builds on committed TASK-0143/144/145 tree).

## Affected files / expected areas

- `packages/desktop/src/native-approval.ts`, `packages/desktop/src/broker.ts`, `packages/desktop/src/legacy-producer.ts`
- `src/mcp/managed-documents.ts`, `src/mcp/managed-fileops.ts`
- `tests/integration/mcp/managed-read-approval.test.ts` (new), possibly `tests/unit/desktop/legacy-producer.test.ts` (additive only, no weakening)
- `docs/evidence/TASK-0146*`, `docs/tasks/active/TASK-0146*`
- Disposable only: new pack/consumer dirs (never committed); candidate tarball path + SHA256 reported, tarball not deleted per instruction

## Acceptance criteria

- [x] AC-001 `persistent` survives the full chain: tunnel-session read offering `persistent` is validated, presented, decided, and applied (no 60s silent timeout); canonical choice contract shared, invalid requests still skipped with redacted diagnostics.
- [x] AC-002 `ackit_text_read` cannot return content without approval: same `authorize-read`/`approvedPath`/digest/TOCTOU contract as `ackit_doc_read`/`read_file`; sibling read tools checked and hardened for the same bypass class.
- [x] AC-003 Regression test proves the chain (once/deny/persistent/block/session/timeout; auto-approve-off yields deny with no content) on synthetic fixtures.
- [x] AC-004 Security boundaries + interface preserved: fail-closed everywhere, redaction intact, no new deps.
- [x] AC-005 Gates: focused suites + lint + typecheck + single `smoke:package` green; `doctor`/`task doctor`/`scan --ci` green; `git diff --check` clean; evidence redacted; commit created and pushed.

## Test steps

1. Focused: new `managed-read-approval` + `legacy-producer` + `managed-documents` integration + scanner quick parity.
2. `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`, `pnpm gen:schemas` drift check.
3. `npm pack --pack-destination <new disposable dir>` once; SHA256; disposable install; `npm audit --omit=dev` + installed `dist/mcp/stdio.js` + vendored lifecycle resolution check; single `pnpm run smoke:package`.
4. `node dist/cli/index.js scan --ci`, `doctor`, `task doctor`, `git diff --check`, `git status -sb`.
5. Commit + push (explicitly authorized this round).

## Security considerations

- Same hardening everywhere: approval-bound digests, TOCTOU re-resolve+digest, atomic staging, ZIP re-open proof where applicable; invalid/expired/revoked → deny; timeout → deny.
- Diagnostics never include target/preview/content; only ids + reason codes.
- Synthetic fixtures only; no customer data.

## Risks

- Broker-claim ordering already fixed in TASK-0145; this change only widens the accepted choice set — no ordering change.
- `read_text_file` preview text changes (size-only) → mitigated by focused tests asserting deny/approve behavior, not preview bytes.
- `read_many` digest binding may reject racing writers → fail-closed deny is the correct direction; covered by existing atomic-write tests.

## Rollback plan

Focused `git revert` of TASK-0146 commits (newest-first); disposable pack/consumer dirs deleted; no user state touched.

## Completion notes

- Canonical `APPROVAL_CHOICES` in `native-approval.ts`; `broker.ts` aliases it; `legacy-producer.ts` consumes it (adds `persistent`) + redacted once-per-file invalid diagnostics (id + reason only).
- `ackit_text_read` now uses the full managed read contract; `read_text_file` previews size via `stat` (no pre-approval read); `ackit_fs_read_many` digest-binds + TOCTOU-verifies per file. Siblings checked (`ackit_doc_read`/`read_file` already contracted; list/search/get_file_info metadata or approval-bound by design).
- New `tests/integration/mcp/managed-read-approval.test.ts` 8/8: once/deny/persistent/block/session/timeout-skipped/no-approval — content only on approval, diagnostics redacted.
- Focused suites green (chain 8, legacy 10, popup 8, managed-docs 4, managed-fileops, policy-core 18, scanner parity 68); `lint`/`format:check`/`typecheck`/`build`/`gen:schemas` clean; single `smoke:package` PASS (also re-pins TASK-0145 installed MCP entry regression); `scan --ci` exit 0; `doctor`/`task doctor` PASS; `git diff --check` clean. No full `pnpm test`; CI does broad verification.
- Candidate kept: `<disposable-temp>/ackit-pack-TASK-0146-20261205/cynrath-agent-context-kit-0.5.5.tgz`, SHA256 `c18564e7b83faecb14db24213dd320cea76ac4efac0ebdd92a2cd554b2a7be7a`; consumer `<disposable-temp>/ackit-consumer-TASK-0146-20261205` audit 0 vulns; installed MCP entry resolves + exists; installed version `0.5.5`.
