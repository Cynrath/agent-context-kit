# ACKit Desktop (optional, platform-isolated)

Optional desktop broker for the ACKit managed MCP profile: native approval
window, system tray, global shortcut, notification chime, DPAPI-backed vault,
and a transactional local preparation/update lifecycle. All native
requirements stay inside this package; the root package, direct profile and
lightweight install never require it.

Scope (ADR-0036):

- Windows native approval popup (`native/Approval.cs`), Ctrl+Alt+Enter
  once-only shortcut, local notification chime, DPAPI vault, tray and locale
  catalog (tr/en/de).
- Linux/macOS tray where supported (`tray/tray-linux.js`, `tray/tray-macos.swift`).
- Deterministic digest-pinned preparation/build (`src/native-build.ts`),
  same-checkout stale detection, and transactional local-artifact
  update/rollback with no network.
- Private file-based broker IPC with the managed profile (`src/broker.ts`);
  no hosted transport, provider credentials, telemetry or remote updates.
- Resident producer lifecycle with session IPC, login startup and settings /
  permissions / audit surfaces (`src/lifecycle.ts`, `ackit-desktop` CLI).

Source: reviewed `chatgpt-local-mcp` `control/` broker/runtime/tray/shortcut/
vault/locale/update helpers (MIT, Eduard Ruzga and Desktop Commander
Contributors), revision `c399fd38b19b280acf375387ec8448e648e650a3`. Hosted
transport, provider identifiers, silent updaters and unrelated widgets are
excluded. New state uses the ACKit namespace (`<state>/ackit-desktop/`,
overridable with `ACKIT_DESKTOP_STATE_DIR`); the live standalone installation
is untouched. See `THIRD-PARTY-NOTICES.md` for the per-file port record.

## Install and launch (isolated, offline)

Prerequisites: Node.js 22+, the pinned pnpm (see root README), and — only
for the Windows approval window and vault — .NET Framework `csc.exe`
(verified automatically; the broker runs headless-capable without it).

From a clean checkout of this branch:

```powershell
pnpm install --frozen-lockfile
pnpm --filter @cynrath/ackit-desktop build
pnpm --filter @cynrath/ackit-desktop prepare-native
$env:ACKIT_DESKTOP_STATE_DIR = "$env:TEMP\ackit-desktop-demo"
node packages/desktop/dist/cli.js status
node packages/desktop/dist/cli.js prepare
node packages/desktop/dist/cli.js launch --no-tray   # foreground; Ctrl+C stops
```

Or through the root CLI (workspace checkout):

```powershell
node dist/cli/index.js desktop status
node dist/cli/index.js desktop launch --no-tray
```

What to expect:

- `prepare` builds `dist/native/approval-<digest>.exe` (Windows GUI
  subsystem, validated) and records `native.json`; re-running is a no-op
  while the checkout digest matches.
- `status` reports preparation, staleness, broker liveness, pending
  approvals, autostart and the last local update result.
- `launch` opens the private broker, starts the native approval producer
  loop and heartbeats liveness; `stop` (or Ctrl+C) closes the broker,
  sweeps owned requests and removes only the owned session file.
- Approval requests created under the broker directory pop the native
  window when a visible session exists; headless requests fail closed
  (`deny`) and are recorded in the bounded audit (`audit` command).

## Layout

- `native/` — digest-pinned C# approval sources + manifest (Windows only).
- `tray/` — platform tray hosts (Windows PowerShell, macOS Swift, Linux GJS).
- `scripts/prepare-native.mjs` — preparation entrypoint (after `build`).
- `assets/locales/catalog.json` — offline UI strings (tr/en/de, ACKit brand).
- `src/` — `native-build`, `native-approval`, `broker`, `vault`, `tray`,
  `autostart`, `update-state`, `lifecycle`, `cli` (all strict TypeScript).

Verification: `tests/unit/desktop/` (headless-deterministic; visible-window
confirmation still requires an interactive session and is recorded as the
remaining platform evidence in TASK-0116).
