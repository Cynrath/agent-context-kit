---
id: "TASK-0153"
title: "Secure file and folder deletion tools - typed MCP deletion with approval"
status: completed
schemaVersion: 2
dependencies: []
createdAt: "2026-12-09"
completedAt: 2026-12-09
---

## Purpose

Add minimum typed MCP deletion tools for files/folders as the user-requested counterpart to verified `git clean` deletion. Deletion must never become generic shell execution. Default is single-file or empty-folder delete; recursive delete is a separate explicit intent with target/impact summary, bounded traversal, and per-operation dangerous-operation approval.

## Scope

- Inventory existing 63 tools + registry/compatibility/policy contracts; reuse naming/schema conventions; add minimum typed tools (alias requirements from real code).
- Typed tools only: single file delete + empty-folder delete by default; explicit `recursive` flag for non-empty folder with target/impact summary.
- Fail-closed: authorized workspace root only; repo metadata protection; out-of-scope/escape/junction/symlink/reparse-point denial; protected paths; existing policy deny; device/path invalidity; race → fail closed.
- Canonical path resolution, symlink/TOCTOU defense, audit redaction, existing fileops locking/consent infrastructure.
- Timed/session file-write grant alone never authorizes deletion; no silent deletion.
- Windows open-file/permission errors reported meaningfully without secret/path leak. No invented recycle-bin support; deletion is irreversible and UI/text states that.
- Batch/recursive partial failure reported honestly; no rollback guarantee.
- Tests on disposable fixtures only: allowed file, empty folder, explicit recursive, deny/timeout, root/outside/reparse/locked, policy revocation, audit, concurrent change, absence in list/search, schema/registry/parity. No automatic tests on user real files; no broad deletion.

## Out of scope

- No generic shell-execution deletion path; no `rm -rf` passthrough.
- No recycle-bin invention without safe platform mechanism.
- No user-file mutation in tests; no broad real-tree deletion.
- No master push/merge, tag/publish/release/deploy, workflow dispatch.
- No full `pnpm test` per scope (focused + affected only; broad matrix to CI).

## Dependencies

- None (policy core `packages/local-tools/src/policy/*` is baseline; TASK-0152 permission-policy semantics reused where applicable).

## Affected files / expected areas

- `packages/local-tools/src/policy/*` (canonical resolution, traversal guards, audit)
- MCP tool registry + schemas (new typed deletion tools + aliases)
- Compatibility/parity surfaces (tool count, registry tests)
- `tests/unit/**` deletion fixtures (disposable only)
- `docs/reference/*`, `docs/guides/*` (deletion semantics, irreversibility)
- `docs/evidence/TASK-0153*`

## Required tests

- Focused unit/contract/security: allowed file, empty folder, explicit recursive, deny/timeout, root/outside/reparse/locked, revocation, audit redaction, concurrent mutation, list/search absence, schema/registry/parity.
- Real authorizer verification on disposable fixtures; no user-state mutation.

## Acceptance criteria

- [x] AC-001 Single-file delete works only inside authorized root with dangerous-operation approval; outside/root/metadata/reparse denied fail-closed.
  Proof: `managed-delete` 13/13 — file delete + result shape; root `.`, escape `../`, missing, recursive-on-file all error; symlink target denied with target intact; deny-choice keeps file (APPROVAL_DENIED).
- [x] AC-002 Empty-folder delete works; non-empty without explicit recursive denied with impact summary.
  Proof: empty dir deleted (kind `directory`); non-empty without flag errors, tree intact.
- [x] AC-003 Explicit recursive requires separate intent + summary + bounded traversal; partial failure honestly reported.
  Proof: recursive tree removed with kind `directory-recursive`; 500-entry bound enforced in `collect()`; locked-nested partial yields `failed=[busy, sub, part]` with lock/ENOTEMPTY codes, deletable entries gone, no rollback claim; audit `partial`.
- [x] AC-004 Timed/session file-write grant alone does not authorize deletion; revocation/expiry denied; audit redacted, no secret/path leak.
  Proof: `categoryForAction("DELETE FILE"/"DELETE DIRECTORY") === null`, `grantEligibleAction === false` (unit); `authorize()` therefore offers deny/once only; locked-file error surfaces bare `EBUSY` (PolicyFault message = code), rel-paths only.
- [x] AC-005 Windows locked/open-file errors meaningful, no leak; irreversibility disclosed; registry/parity updated.
  Proof: exclusive-hold fixture → `EBUSY` fail-closed pre-approval; result carries `irreversible: true` + preview states non-undoability; `ackit_fs_delete` + tunnel `delete_path` registered; 45→46 count assertions updated (broker/documents/process/protocol); `managed-tool-mapping.md` + `docs/reference/mcp.md` rows added.

## Test steps

1. Disposable-fixture suites for AC-001..AC-005 (focused vitest).
2. `pnpm lint`, `format:check`, `typecheck`; affected suites.
3. `node dist/cli/index.js doctor`, `task doctor`, `scan --ci`.
4. No real user files touched; no broad deletion run.

## Security considerations

- Fail-closed containment; TOCTOU/symlink/junction defense; atomic checks.
- Audit redaction; no secrets/absolute paths in results/evidence.
- No silent deletion; dangerous-operation approval per operation.
- No shell execution fallback.

## Risks

- Over-broad traversal or alias bypass → containment regression. Mitigation: canonical resolution + fixture matrix + parity tests.
- Approval fatigue/bypass → Mitigation: per-operation approval, no auto-grant for dangerous ops.

## Rollback plan

Focused commit revert; new tools disabled via registry removal.

## Completion notes

- Implementation (branch `feat/v0.6.0-finalization`, Windows x64, Node 26.14.0, pnpm 11.22.0):
  `packages/local-tools/src/policy/files.ts` gains `delete_path` under `file-operation` (removePath: safePath write-gated resolution, lstat leaf + realpath re-check, bounded 500-entry pre-scan with link/escape/special refusal, digest/manifest identity snapshot, `DELETE FILE`/`DELETE DIRECTORY` approval with irreversibility notice, post-approval TOCTOU re-verify, post-order removal with honest `deleted[]`/`failed[]` + `partial` audit, OS errors mapped to bare codes).
  `src/mcp/managed-fileops.ts` registers outer `ackit_fs_delete` + tunnel alias `delete_path`; inventory list extended.
- Tests: `tests/integration/mcp/managed-delete.test.ts` 13/13 PASS (isolated scratch fixtures, real SDK transport, auto-approver; exclusive-hold fixtures via PowerShell FileShare.None on win32).
  Affected: managed-fileops/broker/documents/process/protocol + local-tools unit + policy/security suites green (one transient timing flake in unrelated `permission-policy` popup test under parallel load; green standalone and on re-run).
  Gates: `pnpm build` clean, `lint` exit 0 (1 pre-existing warning in untouched file), `format:check` clean, `scan --ci` readiness 98 / Security 100, `check-offline-egress.mjs` PASS (365 files), `git diff --check` clean.
- Docs: `docs/security/managed-tool-mapping.md` + `docs/reference/mcp.md` rows.
- No user files touched; no broad deletion run; no shell execution path.
- Remaining for the v0.6.0 gate: exact-head PR CI (pending remote observation).
