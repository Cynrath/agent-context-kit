# Third-party notices (packages/desktop)

- `chatgpt-local-mcp` `control/` broker/runtime/tray/shortcut/vault/locale/
  update helpers — MIT, Copyright (c) 2024-2025 Eduard Ruzga and Desktop
  Commander Contributors. See `LICENSE` in this package.
<!-- ackit-ignore:ACKIT005 reviewed upstream revision pin, not a credential -->
- Reviewed revision: `c399fd38b19b280acf375387ec8448e648e650a3`.
- Hosted transport, provider credentials, network launchers, telemetry and
  unrelated widgets are excluded per ADR-0036.
- Ported in this package (`control/` → `packages/desktop/`, same behavior unless
  noted): `control/locales/catalog.json` → `assets/locales/catalog.json`
  (172 keys × tr/en/de, brand `ACKit`; tunnel/hosted labels excluded, ACKit
  `ackitApprovalNotice` + `Güncelle` + CLI-only tray guidance, settings-form
  chrome (`Ayarlar zaten açık.`, `Ayarlar kaydedildi.`, `Yalnızca Windows.`) added) and the
  `control/i18n.mjs` locale negotiation helpers → `src/locale.ts` (plus
  ACKit `localizeAction`/`localizePreview`, which never transform file text).
  `control/windows/Approval.cs` + `approval.manifest` → `native/` (brand
  `ACKit`, offline-local sharing notice; layout/hotkey/chime/DPAPI/layout
  validation unchanged). New original work in `native/`: `Settings.cs` +
  `settings.manifest` (reusable WinForms management form — Settings,
  Permissions, Pending approvals, Audit tabs — modeled on the Approval
  protocol patterns; the reference settings UI is a hosted web panel,
  excluded per ADR-0036, so no reference settings code exists to port).
  `control/native-approval.mjs` → `src/native-approval.ts`;
  `control/native-build.mjs` → `src/native-build.ts` (digest pinning, isolated
  compile, GUI validation, plus same-checkout stale detection).
  `control/tray.mjs` → `src/tray.ts`; `control/tray-windows.ps1`,
  `control/tray-macos.swift`, `control/tray-linux.js`, `control/brand.ps1` →
  `tray/` (ACKit actions; tunnel/web-panel items replaced by settings,
  permissions and audit surfaces). `control/policy.mjs` vault →
  `src/vault.ts` (named sealed blobs under the ACKit namespace with framed
  length binding; no provider-key concepts, no plaintext fallback).
  `control/autostart.mjs` → `src/autostart.ts` (ACKit identity, owned entries
  only). `control/update-lock.mjs` + `control/update-state.mjs` →
  `src/update-state.ts` (local-artifact locks/settings/results; no git,
  no fetch, no network). `control/operator.mjs` + `control/runtime.mjs` +
  `control/start.mjs` + `control/manage.mjs` lifecycle mechanics →
  `src/lifecycle.ts` + `src/cli.ts` (resident producer, session IPC via owned
  `session.json` + same-user signals, no HTTP runtime, no web panel).
  Excluded and documented: 26 tunnel/hosted-transport/provider-credential
  labels, `readPreview`/`rgPreview` tunnel-worded templates, the web
  management panel and hosted git update (`update-git.mjs` origin-pinned
  fetch; replaced by explicit local-artifact prepare/update/rollback).

Runtime dependencies (resolved via workspace lockfile):

- `zod` — MIT (Colin McDonnell and contributors).
- `@audio/decode-mp3@1.3.1` — MIT (audiojs project), offline MP3→PCM
  decoder for Phase-3 sound upload/URL import (ADR-0040). Bundled WASM build
  of mpg123; no runtime download, install step, shell, or cloud call.
  Transitive: `mpg123-decoder@1.0.3` — MIT (Ethan Halsall);
  `@wasm-audio-decoders/common@9.0.7` — MIT. Combined unpacked size
  ≈ 350 KiB. Loaded by dynamic import on the MP3 path only; WAV-only
  installs never initialize it, and import failure fails closed to WAV.
- `@webviewjs/webview@0.6.0` — MIT, cross-platform approval window
  (TASK-0141, ADR-0041 Proposed). OS system webview (Windows WebView2 /
  macOS WebKit / Linux WebKitGTK); prebuilt N-API addon via pinned
  optional platform packages, no install scripts, zero runtime
  dependencies. Loaded by lazy dynamic import on the `approve-ui` path
  only; CLI, SDK, and MCP flows never initialize it. Node.js 24+ is
  required for the window itself (explicit runtime gate); the rest of
  the product keeps working on Node.js 22.
