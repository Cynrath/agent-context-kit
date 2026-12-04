# ADR-0041: Cross-platform Desktop UI framework selection (single common approval UI)

Status: Proposed · Date: 2026-12-04 · Scope: TASK-0141 (removes Windows-only C# approval/settings helpers)

## Context

The Desktop approval/settings surface is Windows-only today (`packages/desktop/native/Approval.cs`,
`packages/desktop/native/Settings.cs`, native build/manifest/prepare pipeline, PowerShell tray helpers).
The user decision requires one TypeScript/Node.js-controlled real desktop UI on Windows, Linux, and macOS,
with the TASK-0135 broker/policy contract preserved verbatim (deny/once/session/15m/1h/24h/persistent/block,
exactly-once, fail-closed, revoke immediacy, distinguished audit). `console.log`, OS toast, `alert()`, or a
browser tab are not acceptable substitutes. Headless CLI, SDK, and repo MCP must keep working without any GUI
load. Normal consumers must not need a C#/Rust compiler or a second application install; standard OS webview
prerequisites may be documented.

## Options considered (primary sources only, no API/version invention)

1. `@webviewjs/webview` (Node-API, OS WebView2/WebKit/WebKitGTK) — first candidate.
   Primary sources: `https://webview.js.org/`, `https://webview.js.org/getting-started/installation/`,
   `https://webview.js.org/api/application/`, `https://webview.js.org/api/browser-window/`,
   `https://webview.js.org/api/tray/`, npm registry metadata. Observed: latest `0.6.0`, MIT,
   `engines node>=24`, prebuilt optional platform packages (win-x64/arm64/ia32, darwin-x64/arm64,
   linux-x64/arm64/gnu + ia32/arm-gnueabihf, freebsd, android arm64), GitHub OIDC provenance
   (`trustedPublisher`), consumer Rust toolchain NOT required, `Application`/`BrowserWindow`/`Webview`/
   `Tray`/`Notification`/`Menu`/IPC API family, per-window menu vs macOS application menu split,
   Linux GTK tray limits (no pointer events, `rect()` null, `showMenu()` unsupported, `setMenu(null)`
   does not remove), `registerProtocol(app://)` for packaged assets, `alwaysOnTop`/`contentProtection`/
   monitor/scale APIs present.
2. `webview/webview` native binding — same evaluation bar (containment, IPC, packaging, Node 22/24,
   platform matrix, security isolation). No separate framework in production either way.
3. Electron (mature fallback, last resort) — references:
   `https://www.electronjs.org/docs/latest/api/browser-window/` and
   `https://www.electronjs.org/docs/latest/tutorial/security/` (20-item checklist: local-content-only,
   `nodeIntegration=false`, `contextIsolation`, sandbox, CSP, navigation/new-window limits, `sender`
   validation). Rejected for now on cost (large Chromium binary + install-time download), not on
   security; security is never traded away.

## Decision (provisional, POC-gated)

1. Single provisional candidate: `@webviewjs/webview`. No second UI framework or fallback GUI engine
   goes to production. If WebViewJS fails the measured gates below, it is NOT auto-added; the blockage
   is reported and the Electron fallback is evaluated against the same criteria.
2. No production dependency is added by this ADR. The dependency enters `package.json` only after the
   isolated POC passes and the parity/security gates in TASK-0141 AC-001…AC-008 pass on the exact tree.
3. Broker stays the sole authority. Renderer gets no key/token/FS/process/registry/MCP powers; all
   action/scope/schema/nonce/digest checks are re-done broker-side; IPC is an allowlist of minimal
   methods with expected window/session/source checks; packaged local assets only; CSP + navigation
   deny + bounded IPC; no remote HTML/JS, no outside navigation/popups/arbitrary bridge/shell
   interpolation/untrusted `innerHTML`/unrestricted Node integration.
4. C# removal is gated on proven parity: `Approval.cs`, `Settings.cs`, native build/manifest/prepare,
   and legacy tray helpers/scripts are removed only after the common implementation passes real
   acceptance; narrow OS adapters (credential store, autostart, global shortcut) are evaluated
   separately and never converted to plaintext.
5. Known incompatibilities are accepted explicitly, not silently:
   - WebViewJS `0.6.0` requires Node `>=24` while the repo supports Node `>=22` — the engines/compat
     decision is part of the POC gate (matrix proof on Node 22/24), no silent drop.
   - Linux needs WebKitGTK 4.1 + GTK3 + libsoup3 + libxdo; Wayland grants no forced always-on-top/focus —
     notification/attention + user-openable pending-approval screen instead, never silent failure.
   - macOS main-thread and menu-model differences are handled per-platform inside the one framework.

## Consequences

- Positive: one UI codebase and one approval view-model for three OSes; broker/policy/MCP boundaries
  untouched; offline-first preserved (no new runtime egress beyond the authorized registry fetch/install
  and the explicit updater channel); no C#/Rust toolchain for normal consumers.
- Negative: Node `>=24` pressure on the `>=22` support line; Linux system-library prerequisites;
  Wayland focus/tray limits need capability reporting; prebuilt-addon coverage (x64/arm64 per OS) must
  be verified per target at POC time. Measured 2026-12-04 (WebView2 158, Node 26): first-commit init
  latency is highly variable — ~0.7 s warm, ~19 s cold, ~152 s under contention (many live WebView2
  hosts) — and the native event pump blocks JS timers meanwhile. Pending approvals stay fail-closed on
  broker expiries regardless; the loop reports interim "not ready yet" at 30 s plus a late-ready update.
  Production reuses the owned `broker-dir/webview-data` (warm after first run); disposable `--demo`
  temp dirs always pay cold init.
- Negative (decided 2026-12-04, user-reported): no OS-global hotkey inside WebViewJS itself
  (verified against the installed bindings — no global-shortcut API). Resolved the same day
  without C# sources, build, or binaries: an owned hidden PowerShell host registers the
  Ctrl+Alt+Enter chord via in-box interop (`user32!RegisterHotKey`, MOD_NOREPEAT) on Windows, and
  the resident/demo loops decide through the exact broker path on each press (fail-closed,
  per-request dedupe, broker nonce/expiry re-validated). Wayland grants no global hotkeys and
  macOS needs accessibility entitlements we do not take, so outside Windows the in-page hotkey
  + topmost window remain the path — same explicit-capability class as the existing Wayland
  tray/focus limits. Unit suite includes a real OS registration test (Windows).
- Neutral: POC is disposable (temp prefix, isolated state dirs) and proves a real interactive window +
  one decision round-trip + event-loop/lifecycle + fail-closed states before any packaging change.

## Verification plan (TASK-0141, not this ADR)

Isolated POC: temp-prefix install, real window, one approve + one deny + close/timeout/crash/headless
fail-closed, single popup/sound, concurrent queue, restart-safe pending handling; fake-transport unit
vs real-GUI integration split; negative fixtures (forged nonce/choice, sibling-peer IPC, remote URL,
untrusted HTML); headless/SSH/GUI-missing fail-closed with CLI/SDK/MCP unaffected. Until then this ADR
stays Proposed and claims no PASS.
