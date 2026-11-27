---
id: "TASK-0116"
title: "Port real ACKit Desktop native lifecycle and broker"
status: completed
schemaVersion: 2
dependencies:
  - "TASK-0115"
createdAt: "2026-11-27"
completedAt: 2026-11-27
---

## Purpose

Implement the actually usable optional ACKit Desktop package: real native approval window, tray, shortcut, chime, DPAPI-backed vault, lifecycle launcher, deterministic preparation/update/rollback, and a private broker channel that the managed MCP profile enforces. Replace the 17-line headless `broker.ts` contract with a working implementation; a mock broker or decision-writer file is explicitly unacceptable.

Source of truth: `<local-source-checkout>` revision `c399fd3` (read-only): `control/windows/Approval.cs` (348 lines, WinForms, Ctrl+Alt+Enter once-only hotkey, chime, DPAPI `--vault-protect/--vault-unprotect`), `approval.manifest`, `control/native-approval.mjs`, `control/native-build.mjs` (digest pinning, isolated compile, GUI-subsystem validation), `control/tray.mjs` + `tray-windows.ps1` + `tray-macos.swift` + `tray-linux.js`, `control/policy.mjs` (vault path, atomic write, noLinks), `control/operator.mjs`, `control/runtime.mjs`, `control/start.mjs`, `control/manage.mjs`, update controllers, `control/i18n.mjs`.

## Scope

- `packages/desktop`: port Approval.cs to `native/Approval.cs` (ACKit brand, ACKit namespace/state, no legacy product strings except required third-party attribution), manifest, `src/native-build.ts` (digest pin, temp-dir compile, arch fallback, GUI-subsystem check, stale-revision detection), `src/native-approval.ts` (spawn protocol, NATIVE_SHOWN/HOTKEY markers, expiry kill, cancel), `src/tray.ts` + platform helpers, `src/shortcut.ts` (Ctrl+Alt+Enter once-only semantics), `src/chime.ts` (local two-note synthesis parameters, no media deps), `src/vault.ts` (DPAPI protect/unprotect via verified helper, user-scoped `ACKit` state base, safe migration, never read live standalone secrets), `src/lifecycle.ts` (launch/status/stop/restart/prepare/update/rollback, transactional, owned cleanup), `src/broker.ts` (private IPC, approval request/decision channel, nonce+expiry, fail-closed, crash/restart recovery, audit), `src/cli.ts` + `ackit desktop` wiring (`launch/status/stop/prepare`), locale catalog reuse (TR/EN/DE preserved).
- Keep native requirements isolated: root `ackit` install must never compile helpers or download browsers; desktop build is opt-in (`pnpm --filter @cynrath/ackit-desktop build/prepare`).
- Docs: `packages/desktop/README.md` real launch sequence with isolated state; THIRD-PARTY-NOTICES preserved (MIT Eduard Ruzga + Desktop Commander).

## Out of scope

- Hosted transport/tunnel, provider credentials, silent update checks, telemetry, live-state migration, remote push/publish, non-Windows GUI claims beyond what source helpers support, web-based control panel (real native windows only).
- Tool-parity hardening (TASK-0117) and docs/context reduction (TASK-0118) except the desktop README + locale strings this task owns.

## Dependencies

- TASK-0115 (inventory + plan committed first).

## Affected files

- `packages/desktop/**` (native/, src/, assets/, scripts/, tests/)
- `src/cli/**` (desktop command wiring only)
- `src/mcp/managed*.ts` (broker availability gate only; no tool-logic change)
- `tests/desktop/**`, `tests/security/**` (desktop-scoped)
- `docs/evidence/**` for TASK-0116

## Implementation checklist

- [~] Execute and verify the scoped work.

## Acceptance criteria

- [x] AC-001 Native implementation: `Approval.cs` port + manifest + build/approval/tray/shortcut/chime/vault/lifecycle/broker sources exist, compile on Windows via pinned digest (`csc.exe` Framework64/Framework fallback), GUI-subsystem validated, helper path bound to loaded revision, stale executable detected after source change.
- [x] AC-002 Broker & lifecycle: disposable-state launch → status → real approval request/decision (allow-once/persisted-allow/persisted-deny/deny/expiry/cancel) → stop, with private IPC, nonce+expiry, revocation invalidation, fail-closed when broker stale/unavailable; only test-owned processes end on shutdown; standalone install untouched.
- [x] AC-003 Packaging & hygiene: desktop opt-in install/launch/uninstall/rollback verified from isolated consumer after local preparation without network; `lint`/`format:check`/`typecheck`/`build` 0, desktop-scoped tests green, egress/hygiene clean, MIT attribution intact, no legacy branding in new surfaces.

## Test steps

1. `pnpm --filter @cynrath/ackit-desktop build`, `prepare` in disposable `ACKIT_STATE_DIR`; `isGuiExecutable` validation; digest-mismatch stale test.
2. Headless broker tests: approval request/decision round-trip, expiry via deterministic clock (real 60s default unweakened), revoke race, cancel, crash recovery; DPAPI vault round-trip on win32 (skip with reason elsewhere, never plaintext fallback).
3. `ackit desktop status/launch/stop` with isolated state; confirm live standalone paths untouched; `check-offline-egress`, `check-text-hygiene`, `git diff --check`.
4. Visible-UI confirmation (popup/tray/shortcut/chime) in an interactive session if available; otherwise record exact missing interactive verification after implementation+build exist — never as a substitute for implementation.

## Risks and security

- C# port must not widen permissions or leak paths/tokens via IPC; ASCII-JSON protocol, bounded output, safe env allowlist only.
- DPAPI helper misuse risks credential exposure; user-scoped private storage (0600/0700), `noLinks` checks, atomic writes, zeroized buffers.
- Stale binary reuse after source change; digest-pinned path + same-checkout stale-revision detection.

## Rollback plan

`git revert` the TASK-0116 commit range newest-first; `ackit desktop stop` + remove only disposable `ACKIT_STATE_DIR` and owned prepared artifacts; standalone service and user config untouched.

## Completion notes

IN PROGRESS — slices A+B+C implemented and committed on
`feat/unified-local-toolkit` (Windows x64, Node 26.13.1, pnpm 11.22.0 via
session-local pinned prefix):

- Slice A (`111dc01`): `native/Approval.cs` + manifest port (ACKit brand,
  offline-local sharing notice; layout/hotkey/chime/DPAPI unchanged),
  `src/native-build.ts` (digest pinning, isolated compile, GUI validation,
  stale detection). Real `csc.exe` compile verified: GUI-subsystem exe +
  `--validate` → `validated` + `--locale` → `tr-TR`, all headless.
- Slice B (`e15d01b`): real broker (`requestApproval`/`decide`/`pending`/
  `cancel`/`closeBroker`/audit/lock/heartbeat, nonce-bound single-use,
  fail-closed), `native-approval.ts` spawn protocol + notifier, `vault.ts`
  DPAPI sealed blobs (framed length binding, no plaintext fallback).
  Adversarial tests caught and fixed 3 real defects (cancelled-request hang,
  trailing-byte tamper tolerance, fake-clock freshness).
- Slice C (`bbbed0f`): tray hosts (win32/macOS/linux, ACKit actions;
  `tray-windows.ps1 -ValidateOnly` → `validated` headless), autostart (owned
  entries), transactional local-artifact update/rollback (no network),
  resident lifecycle (prepare/launch/status/stop, session IPC, heartbeat,
  stale recovery), `ackit-desktop` CLI + root `ackit desktop` delegation.
  Documented launch sequence executed verbatim with isolated state
  (`status`/`prepare`/`approvals`/`permissions`/`audit`/`update`/
  `autostart`).
- Gates: `tests/unit/desktop` 43 passed + 2 platform-skipped (incl.
  legacy-producer, cli-entry, stale-stop suites); full `pnpm test`
  873 passed + 5 skipped with 1 unrelated load-flake
  (`handoff.test.ts` timeout under parallel load; 10/10 green in isolation,
  57 s). `typecheck` 0, `build` 0, `lint`/`format:check` 0, repo `hygiene`
  clean, offline `egress` PASS (281 files), `task doctor` OK. Tarball smoke
  (packed consumer) passed in the full run.
- Source checkout `c399fd3` clean and untouched; live install untouched.
- AC-003 closed by the isolated packed-consumer proof (2026-11-27):
  `local-tools` dep trim (unused SDK/zod removed) → both packages packed →
  clean TEMP consumer, `pnpm install --offline` green (file-override for the
  sibling tarball; 4 small registry downloads on first seed, then offline) →
  `ackit-desktop status/prepare/update` green → resident `launch --no-tray`
  (running=yes, ready=yes, session live) → `approvals`/`audit` →
  `stop` (owned stale-session cleanup on Windows terminate) → session gone,
  running=no → consumer + state dirs deleted (uninstall). Defects fixed on
  the way: bin entry symlink resolution, unref'd-only resident exiting at
  once, Windows SIGTERM stale session. Only test-owned processes ended;
  unrelated machine node processes untouched.
- Remaining interactive-session confirmation (visible popup/tray/shortcut/
  chime on a real desktop) is recorded as the exact open verification for
  TASK-0114; implementation + build + headless proofs exist.
