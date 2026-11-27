# Third-party notices (packages/desktop)

- `chatgpt-local-mcp` `control/` broker/runtime/tray/shortcut/vault/locale/
  update helpers — MIT, Copyright (c) 2024-2025 Eduard Ruzga and Desktop
  Commander Contributors. See `LICENSE` in this package.
- Reviewed revision: `c399fd38b19b280acf375387ec8448e648e650a3`.
- Hosted transport, provider credentials, network launchers, telemetry and
  unrelated widgets are excluded per ADR-0036.
- Ported in this commit: `control/locales/catalog.json` (167 keys × tr/en/de,
  brand `ACKit`) and the `control/i18n.mjs` locale negotiation helpers.
  Excluded and documented: 26 tunnel/hosted-transport/provider-credential
  labels plus the `readPreview`/`rgPreview` tunnel-worded templates, and the
  `localizeAction`/`localizePreview` tunnel preview templates (the managed
  approval previews are provider-neutral by construction and file text is
  never transformed). Native approval/tray/shortcut/DPAPI/update sources
  land with the native verification commit.

Runtime dependencies (resolved via workspace lockfile):

- `zod` — MIT (Colin McDonnell and contributors).
