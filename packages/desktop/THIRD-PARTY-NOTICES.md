# Third-party notices (packages/desktop)

- `chatgpt-local-mcp` `control/` broker/runtime/tray/shortcut/vault/locale/
  update helpers — MIT, Copyright (c) 2024-2025 Eduard Ruzga and Desktop
  Commander Contributors. See `LICENSE` in this package.
- Reviewed revision: `c399fd38b19b280acf375387ec8448e648e650a3`.
- Hosted transport, provider credentials, network launchers, telemetry and
  unrelated widgets are excluded per ADR-0036.

Runtime dependencies (resolved via workspace lockfile):

- `zod` — MIT (Colin McDonnell and contributors).

Native helpers (Windows Approval/tray/shortcut/DPAPI, Linux/macOS tray,
locale catalog, transactional update) are ported with their license notices
in the native verification commit; no native code is introduced by this
boundary commit.
