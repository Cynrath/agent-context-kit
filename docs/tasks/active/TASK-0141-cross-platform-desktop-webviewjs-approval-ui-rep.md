---
id: "TASK-0141"
title: "Cross-platform Desktop WebViewJS approval UI replacing C# helpers"
status: pending
schemaVersion: 2
dependencies:
  - TASK-0135
  - TASK-0138
  - TASK-0140
createdAt: "2026-12-04"
completedAt: null
---

## Purpose

Replace the Windows-only C# approval/settings helpers (`packages/desktop/native/Approval.cs`, `Settings.cs`, native build/prepare, tray PS helpers) with one TypeScript/Node.js-controlled cross-platform desktop UI on Windows/Linux/macOS, preserving the TASK-0135 broker/IPC security contract (persistent/block approvals, panel revoke, exactly-once, fail-closed). No second runtime/permission engine. Headless/SSH/GUI-missing stays fail-closed; CLI/SDK/repo MCP keep working without GUI.

Verified baseline (HEAD `99c20e3`, 2026-12-04): broker `packages/desktop/src/broker.ts` (745 lines, nonce-bound single-use requests, expiry, sweep, audit), `native-approval.ts` + `Approval.cs` choice contract (`deny/once/session/15m/1h/24h/persistent/ask/always/block`), `lifecycle.ts` resident + `settings-ui.ts` panel share the same canonical stores; vendor closure `dist/vendor/*` present; typecheck green. WebViewJS candidate verified from primary sources (no Context7/API invention): `https://webview.js.org/`, `https://webview.js.org/getting-started/installation/`, npm `@webviewjs/webview` latest `0.6.0` (MIT, Node `>=24`, napi prebuilt optional platform packages, provenance via npm OIDC `trustedPublisher`, Rust toolchain NOT needed for consumers), `Application`/`BrowserWindow`/`Webview`/`Tray`/`Notification`/`Menu`/IPC API family documented.

## Scope

- Decide + record minimal ADR: WebViewJS vs `webview/webview` binding vs Electron (Electron only if security requires; large Chromium + install-time download cost makes it last resort). One UI framework in production; no fallback GUI engine.
- Common approval view-model: reuse existing HTML/CSS panel + i18n catalog (`packages/desktop/assets/locales/catalog.json`, TR/EN + existing langs), single strict message schema, single render/dispatch path. Web settings panel uses the same canonical settings service; no parallel C# Settings app.
- Approval = separate real window: responsive, TR/EN + existing langs, keyboard a11y, DPI/multi-monitor, long path/command wrapping, origin/action/file/scope display. One `deny/once/session/15m/1h/24h/persistent/block` contract end-to-end (TASK-0135 preserved): invalid choice never offered in UI and rejected in broker; write grant never derived from read grant; close/Escape/timeout/crash/disconnect = deny; Enter/focus-change never grants; exactly-once; no double popup/sound; concurrent queue, single resident, restart-safe pending handling.
- Tray/shortcut (Ctrl+Alt+Enter), sound, folder picker, autostart, web panel, language, workspace, roots/commands, logs, tunnel start/stop/restart, updater channel: keep via common framework where supported; OS credential store/autostart/global-shortcut stay as narrow documented adapters (not legacy). Wayland shortcut/tray limits → explicit capability status + safe alternative, never silent fail. No plaintext conversion of DPAPI/keyring secrets.
- Transport: keep broker/IPC authority single source. Request ID + nonce + digest + session/root/action context + TTL/replay guard; decision exact-bound, atomic, single-use. Renderer gets no key/token/FS/process/registry/MCP. All action/schema/nonce/digest checks re-done broker-side. IPC allowlist minimal methods + expected window/session/source; peer identity + state-dir perms preserved; loopback HTTP only if authenticated per-session protocol + Host/Origin/CSRF/replay guards (port secrecy alone insufficient); prefer private IPC/stdio/named-pipe/Unix socket. Local packaged assets only; no remote HTML/JS, no outside navigation/popups/arbitrary bridge/shell interpolation/untrusted innerHTML/unrestricted Node; strict CSP + navigation deny + bounded IPC; Electron path (if chosen) = sandbox + contextIsolation + nodeIntegration=false + sender validation.
- POC (isolated, disposable): `npm pack/install` + real interactive window + one decision round-trip + event-loop/lifecycle + fail-closed states (renderer crash, close, timeout, headless). Headless/unsupported/renderer-failure = fail-closed, never auto-approve.
- C# removal only after parity proven: `Approval.cs`, `Settings.cs`, native build/manifest/prepare, old tray helpers/scripts removed with call-graph proof + orphan imports/assets/env/docs/fixtures/tests/lock cleanup; OS-security-critical narrow pieces separately justified if kept. No test-stub approval in production.

## Out of scope

- No `master` push/merge, no tag/release/npm publish, no Marketplace action, no workflow dispatch, no deployments (all user-authorized external gates, separate tasks).
- No second UI framework in production; no Electron added unless WebViewJS fails measured gates.
- No live-user-state mutation in tests; no broad recursive deletes; no PATH/prefix/global-config mutation; no secret/machine-path in evidence.
- No public API break without compat analysis; published CLI/SDK/MCP compat aliases stay canonical-impl-routed or version-bounded retired (no dual permission engine).
- Historical ADR/changelog/evidence/archived-task rewrite/delete prohibited.

## Dependencies

- TASK-0135 (approval security contract, completed — preserved, not rewritten)
- TASK-0138 (npm-first closure — vendor tree + smoke must stay green)
- TASK-0140 (audit remediation — broker/digest/TOCTOU/revoke controls unchanged)

## Affected files / expected areas

- `packages/desktop/src/broker.ts` (authority unchanged; narrow IPC adapter only)
- `packages/desktop/src/native-approval.ts`, `packages/desktop/src/settings-ui.ts`, `packages/desktop/src/lifecycle.ts`, `packages/desktop/src/tray.ts`, `packages/desktop/src/locale.ts`, `packages/desktop/assets/panel/*`, `packages/desktop/assets/locales/catalog.json`
- `packages/desktop/native/*`, `packages/desktop/scripts/prepare-native.mjs`, `packages/desktop/src/native-build.ts`, `packages/desktop/tray/*` (inventory → removal after parity)
- `packages/desktop/package.json`, root `package.json` (`dependencies` closure + Node engines decision), `pnpm-lock.yaml`, `scripts/vendor-workspaces.mjs`, `scripts/clean-dist.mjs`, `scripts/isolated-package.mjs`, `scripts/package-smoke.mjs`
- `docs/decisions/ADR-00XX-*.md` (new cross-platform Desktop decision), `docs/reference/*`, `docs/guides/*`, `docs/evidence/TASK-0141*`
- `tests/unit/desktop/*`, `tests/integration/desktop/*` (new: fake-transport unit + real-GUI integration split), CI smoke wiring (minimal, safe)

## Acceptance criteria

- [ ] AC-001 Single common approval UI on Win/Linux/macOS proves real interactive window + one decision round-trip + lifecycle/fail-closed in isolated POC (no `console.log`/toast/`alert()`/browser-tab substitute).
- [ ] AC-002 TASK-0135 contract intact: all 8 read choices + persistent/block, deny precedence, expiry/session/broker binding, revoke immediacy, audit distinction; focused suites green.
- [ ] AC-003 Broker/IPC authority unchanged: request binding (id+nonce+digest+context+TTL/replay), exact-once, renderer privilege-zero, IPC allowlist + peer/state-dir checks, CSP/navigation-deny/bounded-IPC; negative fixtures (forged nonce/choice, sibling-peer IPC, remote URL, untrusted HTML) fail closed.
- [ ] AC-004 Feature parity: tray/shortcut/sound/folder-picker/autostart/panel/language/workspace/roots/logs/tunnel/updater preserved or explicit capability status; no plaintext secret regression; Wayland limits documented with safe alternative.
- [ ] AC-005 C# removal complete after parity: no orphan references/imports/assets/scripts/docs/fixtures/tests/locks; narrow OS adapters (if any) individually justified; no test stub in prod.
- [ ] AC-006 Headless/SSH/GUI-missing = fail-closed; CLI/SDK/MCP work without GUI load; native addon used via JS ≠ pure-JS claim; normal consumers need no C#/Rust compiler or second-app install (system webview prereqs documented).
- [ ] AC-007 Gates green on final tree (`lint`, `format:check`, `typecheck`, `build`, `gen:schemas` drift, focused + affected suites, `smoke:cli`, `smoke:package`/closure, hygiene/egress/parity, repo-built doctor/task-doctor/skills/instructions/`scan --ci`, `git diff --check`); no gate weakened, no timeout-raise/skip masking.
- [ ] AC-008 Platform matrix honest: unit PASS / CI PASS / real-GUI PASS tracked separately per OS (Xvfb only for X11 proof; Wayland/macOS/Win require real session/automation; missing host access recorded as `pending` + concrete user step, never fake PASS).

## Test steps

1. Inventory C# call-graph + native/tray scripts + orphan scan (read-only).
2. ADR draft: WebViewJS `0.6.0` metadata (npm registry + provenance + optional deps + Node 24 vs repo Node 22 decision), install/system-prereq matrix, tray/IPC/window/focus/shortcut/folder-picker/sound + CSP/isolation mapping, Wayland/macOS-main-thread limits.
3. Isolated POC: temp-prefix install, real window, one approve + one deny + close/timeout/crash/headless fail-closed, single popup/sound, queue + restart-safe.
4. Parity + negative-security fixtures (fake transport unit; real-GUI integration separate).
5. C# removal + closure re-verify (vendor/pack/smoke) + final gates; exact evidence (counts/HEAD/durations) in Completion notes.

## Security considerations

- Broker stays sole authority; UI data untrusted. No renderer FS/process/registry/token/MCP. Strict schema, bounded IPC, local-assets-only, CSP + navigation deny. Loopback only with auth + Host/Origin/CSRF/replay; no public HTTP approval endpoint. State dirs 0700/symlink-checked; peer + owner checks kept. Approval fail-closed everywhere; no auto-approve on error. No new egress beyond authorized registry fetch/install + explicit updater channel. Egress/offline gates must stay PASS. No secrets/absolute paths in evidence.

## Risks

- Node `>=24` requirement of WebViewJS `0.6.0` vs repo `engines >=22` → mitigate by explicit engines/compat decision + matrix proof (Node 22/24), no silent drop.
- Linux system libs (WebKitGTK 4.1/GTK3/libsoup3/libxdo) + Wayland always-on-top/focus limits → capability matrix + notification/pending-screen fallback, no forced guarantee.
- Rust napi prebuilt coverage gaps (arm64/x64 per OS) → verify optional-dep install per target; consumer Rust toolchain never required.
- Dual-runtime regression (old + new resident both granting) → single-resident lock + migration quiescence; old path disabled only after new-entrypoint health + inventory proof.

## Rollback plan

Focused `git revert` of TASK-0141 commits (newest-first); C# helpers restored from history if parity fails; no user state migrated by POC (disposable prefixes/isolated state dirs only).

## Completion notes

Planned 2026-12-04 before implementation (task-first). No code changed in this task yet. Status stays pending (TASK-0138 holds the single active slot) — no force-complete, no implementation until the active slot frees via canonical `task start/complete`.
