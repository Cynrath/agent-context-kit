---
id: "TASK-0117"
title: "Local-tool parity hardening and Desktop broker integration"
status: pending
schemaVersion: 2
dependencies:
  - "TASK-0116"
createdAt: "2026-11-27"
completedAt: null
---

## Purpose

Close the functional and security gap between the 25-static + 1-legacy source capabilities and the 22-direct + 43-managed integrated profile, wire the managed tools to the real TASK-0116 Desktop broker (same policy, no second policy engine), and add adversarial regression tests for every confirmed defect before fixing.

Known suspects from archived notes: approval expiry "by design 60s, not tested"; transient `fs.link` two-link publication + direct fallback; DOCX transient overwrite; approval-link publication race; cleanup ENOTEMPTY; Zod 3 (source) vs Zod 4 (destination) schema boundaries; scanner suppression/threshold and Readiness changes; process tree/ownership; `managed*` authority setup; result sanitization; config-setup atomicity.

## Scope

- Re-derive source tool inventory from `mcp/src/server.ts` registration (get_config, set_config_value, read_file, read_multiple_files, write_file, write_pdf, create_directory, list_directory, move_file, start_search, get_more_search_results, stop_search, list_searches, get_file_info, edit_block, start_process, read_process_output, interact_with_process, force_terminate, list_sessions, list_processes, kill_process, get_usage_stats, get_recent_tool_calls, give_feedback_to_desktop_commander + legacy policy slot) and map to integrated ops with real behavior deltas; re-justify each of the 8 prior exclusions (telemetry, live config mutation, arbitrary-PID kill, system-wide enumeration, persistent search sessions, usage history, feedback widget, shell REPLs) or restore the capability behind explicit product decision.
- Harden: canonical root authority (explicit root > env > approved cwd), MCP Roots hints only, strict session isolation, deny/ask/allow precedence, protected paths, exact argv (no shell), bounded timeout/output/concurrency, process ownership + cleanup, cancellation, approval binding (root+op+typed args+digest+policy+nonce+expiry), revalidate-before-execute, fail closed on stale/revoked/forged/replayed/cross-root/mismatched/expired/canceled/unavailable.
- Fix: deterministic-clock expiry test (60s default unweakened), post-consent revoke race, hardlink/link-count/parent-replacement/TOCTOU/old-new identity/stale-digest/concurrent-writer/overwrite-failure coverage, no partial document corruption or double execution, DOCX all header/footer parts incl. header4+, XLSX formulas/cells, PDF text/metadata with renderer egress guard (no remote URLs, no mandatory browser download; pdf-lib parity delta recorded if narrowed).
- Wire managed stdio consumer to the real broker (not InMemoryTransport-only, not test decision-writer); stdout stays protocol-only; errors typed/redacted.
- Zod 3/4 boundary validation without `any`/ts-ignore; one lockfile; optional deps isolated; lightweight root install unaffected.

## Out of scope

- Native helper implementation (TASK-0116), docs/context reduction (TASK-0118), hosted transport/credentials, telemetry/feedback uploads, arbitrary-PID kill, system-wide enumeration, hidden shell bridges, untrusted-client config mutation, third-party relays.
- No live-state migration, no source-repo mutation.

## Dependencies

- TASK-0116 (real broker must exist before integration).

## Affected files

- `packages/local-tools/**`
- `src/mcp/managed*.ts`, `src/mcp/server.ts`, `src/mcp/stdio.ts`, `src/mcp/workspace.ts`
- `tests/security/**`, `tests/integration/**`, `tests/mcp/**`
- `docs/security/managed-tool-mapping.md` (behavioral truth update)
- `examples/**` (sanitized English fixtures only)
- `docs/evidence/**` for TASK-0117

## Implementation checklist

- [ ] Execute and verify the scoped work.

## Acceptance criteria

- [ ] AC-001 Parity: every source capability has a row (implemented/partial/intentionally-excluded with product signoff); managed `tools/list` over real dist stdio + real broker still advertises the compatible set (22 direct + managed inventory, names compatible unless additive change is recorded+tested); intentional exclusions each carry a visible justification.
- [ ] AC-002 Security: adversarial regression tests for expiry, revoke race, replay/forgery/cross-root, symlink/UNC/junction/reparse/link-count/parent-TOCTOU, digest mismatch, concurrent writers, process-ownership escape, redaction, protected-path bypass — all fail-closed and green; DOCX/XLSX/PDF round-trips byte-preserve originals on deny/stale; no `any`/ignore weakening; Zod boundaries validated.
- [ ] AC-003 Integration: managed profile end-to-end (approval request → native/broker decision → gated execution → audit) over real broker lifecycle with isolated fixtures; `lint`/`format:check`/`typecheck`/`build`/`test` scoped green, egress/hygiene clean.

## Test steps

1. Real dist stdio `tools/list` with/without managed env (direct 22, managed full set); initialization/root/permission/limits/cancel matrix; nested repos/worktrees/Unicode/spaces/symlink attacks, multi-client, cancellation.
2. Permission-gated XLSX/DOCX/PDF/TXT create→edit→readback with metadata/ZIP integrity; denied/stale overwrite byte-preservation (`readFile().equals`); DOCX transient-overwrite stress; link-publication race; ENOTEMPTY bounded-cleanup retry (owned fixtures only).
3. `pnpm lint`, `format:check`, `typecheck`, `build`, focused `vitest` suites, `check-offline-egress`, `check-text-hygiene`, `git diff --check`; confirm source checkout `c399fd3` and live install untouched.

## Risks and security

- Approved subprocess runs with OS rights — no OS-sandboxing claim; document accurately.
- Publication fallback and hardlink tolerance are narrow and time-bounded; persistent hardlinks denied; audit any direct fallback and remove if it violates atomicity/no-overwrite.
- Test fixtures must be fictional English with no metadata secrets/personal paths; bounded cleanup retries must never delete unrelated files or global settings.

## Rollback plan

Revert TASK-0117 commits newest-first; managed profile returns to prior broker-gated state; disposable fixtures/state removed; standalone fallback preserved.

## Completion notes

(placeholder — blocked on TASK-0116.)
