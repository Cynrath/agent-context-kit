# ACKit Desktop (optional, platform-isolated)

Optional desktop broker for the ACKit managed MCP profile. All native
requirements stay inside this package; the root package, direct profile and
lightweight install never require it.

Scope (ADR-0036):

- Windows native approval popup (`Approval.cs` port), Ctrl+Alt+Enter once-only
  shortcut, local notification chime, DPAPI vault, tray and locale catalog.
- Linux/macOS tray where supported.
- Transactional local preparation/rollback for updates without silent network
  checks; storage/approval migration is opt-in, verified and reversible.
- Local-only IPC with the managed broker; no hosted transport, provider
  credentials, network launchers, telemetry or remote updates.

Source: reviewed `chatgpt-local-mcp` `control/` broker/runtime/tray/shortcut/
vault/locale/update helpers (MIT, Eduard Ruzga and Desktop Commander
Contributors), revision `c399fd38b19b280acf375387ec8448e648e650a3`. Hosted
transport, provider identifiers, silent updaters and unrelated widgets are
excluded. New state uses the ACKit namespace; the live standalone installation
is untouched.

This commit establishes the package boundary, attribution and broker contract.
Native smoke (visible window/tray/shortcut, permission broker in a disposable
state directory) lands with the document/native verification commit.
