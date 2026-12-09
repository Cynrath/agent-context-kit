---
id: "TASK-0153"
title: "Secure file and folder deletion tools - typed MCP deletion with approval"
status: pending
schemaVersion: 2
dependencies: []
createdAt: "2026-12-09"
completedAt: null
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

- [ ] AC-001 Single-file delete works only inside authorized root with dangerous-operation approval; outside/root/metadata/reparse denied fail-closed.
- [ ] AC-002 Empty-folder delete works; non-empty without explicit recursive denied with impact summary.
- [ ] AC-003 Explicit recursive requires separate intent + summary + bounded traversal; partial failure honestly reported.
- [ ] AC-004 Timed/session write grant alone does not authorize deletion; revocation/expiry denied; audit redacted, no secret/path leak.
- [ ] AC-005 Windows locked/open-file errors meaningful, no leak; irreversibility disclosed; registry/parity updated.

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

(placeholder)
