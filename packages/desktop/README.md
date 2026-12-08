# ACKit Desktop (optional, platform-isolated)

Optional desktop broker for the ACKit managed MCP profile: WebView approval
window, system tray, global shortcut, notification chime, DPAPI-backed vault,
and product-update integration. No compiled helpers, no toolchain: the
normal package manager install is the whole runtime. All native OS
requirements stay inside this package; the root package, direct profile and
lightweight install never require it.

Scope (ADR-0036):

- Cross-platform approval window on the OS webview
  (`src/webview-show.ts` + `src/webview-approval.ts`), Ctrl+Alt+Enter
  once-only shortcut (focused window), local notification chime, DPAPI vault
  (owned PowerShell, no compiled helper), tray and locale catalog (tr/en/de).
  Node.js 24+ and a visible desktop session are required for the window;
  CLI/SDK/MCP flows keep working headless on Node.js 22+ and fail closed.
- Linux/macOS tray where supported (`tray/tray-linux.js`, `tray/tray-macos.swift`).
- No prepared binaries: the install closure ships the full runtime and the
  broker validates everything at launch with no network.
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

Prerequisites: Node.js 22+ (24+ with a visible desktop session for the
approval window), the pinned pnpm (see root README). Headless CLI, SDK and
MCP flows never load GUI code.

From a clean checkout of this branch:

```powershell
pnpm install --frozen-lockfile
pnpm --filter @cynrath/ackit-desktop build
$env:ACKIT_DESKTOP_STATE_DIR = "$env:TEMP\ackit-desktop-demo"
node packages/desktop/dist/cli.js status
node packages/desktop/dist/cli.js start   # detached resident, no console; verified ready before return
```

Or through the root CLI (workspace checkout):

```powershell
node dist/cli/index.js desktop status
node dist/cli/index.js desktop start
```

Foreground/debug and headless modes are retained for scripts and tests:

```powershell
node packages/desktop/dist/cli.js launch              # foreground with tray; Ctrl+C stops
node packages/desktop/dist/cli.js launch --detach     # same as start
node packages/desktop/dist/cli.js launch --no-tray    # foreground headless (tests/scripts)
node packages/desktop/dist/cli.js launch --detach --no-tray  # detached headless
node packages/desktop/dist/cli.js stop                # owned stop (graceful, then stale recovery)
node packages/desktop/dist/cli.js restart [--no-tray] # owned stop + detached start (new pid)
node packages/desktop/dist/cli.js approve-ui --demo  # cross-platform approval window (OS webview), self-contained round-trip
node packages/desktop/dist/cli.js approve-ui          # serve this state dir's pending queue in one window
node packages/desktop/dist/cli.js approve-ui --dump-html sample.html  # write the sample document (no window) for browser inspection
```

What to expect:

- `status` reports broker liveness, pending approvals and autostart. After the tray
  `Stop` action (or `stop` while paused) it reports `running: no,
  ready: no` — never falsely ready while paused.
- `start` (or `launch --detach`) spawns a detached resident with no visible
  console (`detached:true, windowsHide:true`) and returns
  only after bounded verified readiness; closing the launching terminal
  leaves the resident alive (verified by session identity). The detached
  child's console output (tray readiness/failures, action errors) is
  appended to `resident.log` inside the state directory (owner-only,
  rotated at 256 KiB to `resident.prev.log`); foreground `launch` prints
  the same events to the terminal. `stop`
  shuts down the owned resident and tray; stale state is removed only
  for the recorded pid.
- `launch` (foreground) opens the private broker, starts the WebView approval
  presenter loop and heartbeats liveness; `stop` (or Ctrl+C) closes the broker,
  sweeps owned requests and removes only the owned session file.
- Tray `Settings` (and double-click), `Permissions`, `Audit log` and
  `Pending approvals` open the authenticated loopback browser panel on the
  requested tab (no console window, no web port beyond loopback by design).
  Tabs: Settings (product/version, state, broker,
  language/theme selectors, autostart/auto-update toggles),
  Permissions (editable allow/ask/deny rules with exact patterns, add/delete,
  validated on save), Pending approvals (list with safe approve-once/deny
  per request through the same consent path as the approval popup), Audit
  (bounded event list). The Settings tab also hosts working management
  controls (Start/Stop/Restart/Refresh/Quit) that dispatch through the same
  controller as the tray (a panel Stop pauses the broker; Quit closes
  everything), plus live status and a
  result line. Saving
  persists atomically through the resident and reports real errors; Cancel
  discards. `Start`/`Stop`/`Restart` change the
  resident state fail-closed; login-startup entry (opt-in `autostart on`)
  launches the usable tray app detached (`start`), never headless and never
  a visible terminal.
- UI language defaults to the stored preference (`ui-prefs.json` in the state
  directory: `"system"` follows the OS, otherwise a catalog code; theme
  `System`/`Light`/`Dark` likewise). The Settings tab selectors persist
  through the resident with validation; tray, approval window and localized
  reports follow immediately with no resident restart. The explicit
  `ACKIT_DESKTOP_UI_LANGUAGE=tr|en|de` environment override still wins for
  scripts/tests; unknown values are rejected and fall back to detection. The
  theme follows the OS unless set to `Light`/`Dark`; the WebView window
  renders the saved theme.
- Approval requests created under the broker directory open the WebView
  approval window when a capable session exists (Node.js 24+, visible
  desktop); headless requests fail closed
  (`deny`) and are recorded in the bounded audit (`audit` command).
- Secure MCP Tunnel is an explicit opt-in transport, never automatic. The
  resident owns at most one first-party `tunnel-client` child. Resolution
  order: ACKit-managed install, user-selected external binary, then
  `LOCAL_MCP_TUNNEL_CLIENT` env, the provider install location, home bins,
  `PATH`; a missing binary fails with an actionable error and a Settings →
  ChatGPT setup deeplink. No automatic download exists: only the explicit
  panel Install action fetches the pinned `v0.0.22` full-client archive
  (exact SHA256 manifest, HTTPS allowlist, atomic activation; previous
  working install kept on failure). macOS installs via Homebrew only.
  Transport state (`stopped`/`starting`/`running`/
  `failed`) is reported separately from broker readiness in both the
  controller status and the out-of-process `status` output
  (`transport-ui.json`, 0600, atomic; stale `running` claims with a dead
  owner pid read as `stopped`), and quitting the resident always stops the
  owned child first so no tunnel is orphaned. Raw tunnel output is never
  retained; a runtime key is only ever caller-supplied and memory-only.
- Windows tray scripts ship as UTF-8 with BOM so PowerShell 5.1 decodes
  Turkish labels correctly (`tray-windows.ps1`, `brand.ps1`); the catalog
  override (`ACKIT_DESKTOP_UI_CATALOG`) is honored with explicit UTF-8
  decoding. Do not strip the BOM or edit these files with tools that
  drop it — verify with `ValidateOnly` on PowerShell 5.1.
- UI language resolution order: explicit `ACKIT_DESKTOP_UI_LANGUAGE=tr|en|de`
  override first (`tr-TR`/`TR` form also works), then the stored
  `ui-prefs.json` preference (`"system"` follows the OS: Windows display
  language, macOS locale, `$LANG`/`LC_*`), then OS detection. Unknown values
  are rejected and fall back at every level. The override applies to the
  tray helper and the approval window; stored-preference
  saves apply immediately with no resident restart.

## Product updates (shared engine, user-controlled)

`ackit update ...` (root CLI) and the local panel (Settings → Startup and
updates) drive the same engine and durable store (`product-update.json` +
journal):

- `ackit update status` — local report, never a network request.
- `ackit update check [--allow-downgrade] [--offline]` — the explicit remote
  step: GitHub Releases plus exact tag→SHA resolution, npm/commit identity
  alignment, and a matching platform artifact. Absence is an explanatory
  NO-GO, never a silent fallback or channel switch.
- `ackit update apply [--restart] [--allow-downgrade] [--branch/--sha]` —
  re-resolves the exact candidate, stages a verified immutable slot, and
  records pending activation. `--restart` activates only when no live
  resident owns the state, then relaunches from the new slot entry.
- `ackit update rollback` — owned previous-good slot only.
- `ackit update channel stable|preview|development`,
  `ackit update auto on|off [--interval-hours 1|6|12|24] [--restart on|off]`,
  `ackit update import <manifest.json | .tar.gz + companion .manifest.json | bundle/>`
  (offline verified; never auto-activates).
- `ackit update install [--from <dir>] [--commit <sha>]` — one-time
  managed-runtime bootstrap from an explicit product tree (runtime
  allowlist, symlink refusal, exact commit; refuses when already
  managed; never touches the source tree).
- Panel: Check for updates / Update and restart / Roll back plus
  channel/auto controls. Activation is quiescence-gated (pending approvals,
  active tunnel, busy update → deferred fail-closed). Restart handoff swaps
  the active pointer, proves the new resident healthy, then stops the old
  one; on failure the pointer rolls back and the old resident keeps running.
- Channels: stable (default, full `vX.Y.Z` release + platform artifact),
  preview (explicit SemVer pre-release), development (explicit branch +
  exact SHA, isolated frozen build, CI-gated staging).
- Compatibility: product updates flow only through `ackit update ...` and the
  local panel (see below); the retired local-prepare commands are gone. The
  panel checkbox/buttons and the tray update items are product updates.
  The offline-egress gate carries one narrow ADR-0039 exception for the
  updater's GitHub/registry transport module only.
- v1 artifact layout: `ackit-<version>-<os>-<arch>.tar.gz` (strict USTAR;
  the payload must contain `packages/desktop/dist/cli.js`). Current
  published releases ship no platform tarballs, so `check` honestly reports
  `no-stable-artifact` until release automation produces them. No tag,
  release, or publish is created by updater work.

## Layout

- `tray/` — platform tray hosts (Windows PowerShell, macOS Swift, Linux GJS).
- `assets/locales/catalog.json` — offline UI strings (tr/en/de, ACKit brand).
- `src/` — `webview-show`, `webview-approval`, `native-approval` (broker
  notifier engine + view contract), `settings-ui` (canonical settings
  service), `broker`, `vault` (owned PowerShell DPAPI, no compiled helper),
  `tray`, `autostart`, `update-state`, `lifecycle`, `cli`
  (all strict TypeScript).

Verification: `tests/unit/desktop/` (headless-deterministic; visible-window
confirmation still requires an interactive session and is recorded as the
remaining platform evidence in TASK-0116).


## Local browser management (2026-12-01 corrective feature)

After building the checkout, start the resident with
`ackit-desktop start --panel` or open Settings from its tray icon. The resident
serves bundled assets on an ephemeral IPv4 loopback port only. The launch URL
contains a short-lived single-use bootstrap ticket, not a provider credential.
No management route is part of the tunneled MCP server. The local WebView
approval window remains the only positive consent mechanism.

Manage a single ordered workspace list; the first valid root is the start
directory for new connections (no separate default-directory setting).
ChatGPT integration lives under Settings → ChatGPT (Entegrasyonlar):
install or select the official `tunnel-client` (`v0.0.22`, verified), enter
the existing tunnel ID (`tunnel_...`), save the connection profile
(`local-readonly` stays valid), create/verify the upstream profile with one
action (existing valid profiles are reused, never overwritten), then enter
the Secure MCP Tunnel runtime credential in the ChatGPT section only (never
in chat, CLI arguments or logs). The overview keeps session use only
(read-only setup summary, read-grant/write/search toggles, Connect /
Disconnect). Windows can optionally seal the credential with CurrentUser
DPAPI; other platforms use a connection-only credential. Forgetting the
saved credential requires
disconnecting first, then typing the on-screen confirmation phrase exactly
(TR `ANAHTARI SİL`, EN `DELETE KEY`, DE `SCHLÜSSEL LÖSCHEN`); the server
re-checks a single-use challenge, so direct calls, replays and wrong-language
phrases are rejected. Existing credentials are never imported implicitly.
Success and info toasts are transient (warning ~5s, errors persist with a
close option); switching tabs clears them. Overview shows one Connect /
Disconnect action plus honest process-vs-live-connection labels; restart and
quit live under Settings maintenance or the tray.
Folder roots are entered as absolute directory paths on every platform
(the panel validates them the same way). The panel uses bundled HTML/CSS/JS
without new runtime dependencies. Normal resident management actions open
the browser. A running tunnel process
is not evidence of a live hosted MCP connection. Test the live connector after
explicit connect; respect rate limits and do not retry automatically.

Compatibility aliases for the connected profile: `ackit_version`,
`run_command`, `list_directory`, `read_text_file`. They reuse the version
metadata and managed local policy; remaining legacy tools require inventory
comparison or migration to their canonical ACKit equivalents.

### File and search capabilities

The local panel has independent write and search opt-ins, disabled in old
profiles by default. Connect explicitly to apply the chosen settings. Every
file mutation still uses the current policy, digest and local approval.
Connected compatibility names support bounded UTF-8 writes, edits, directory
creation, same-extension moves, completed literal search and owned-process
operations. The canonical typed tools remain the supported surface for rich
documents, task operations and additional capabilities. Generic CLI execution,
regex compatibility and legacy streaming search sessions are not restored.
The checkout's protected-write policy permits only flat example documents;
`examples/mcp-live-test.md` is a harmless seed for live connector acceptance.

### Notification sounds

Settings → Notifications offers the built-in chime, soft chime, single tone,
mute, a custom sound file upload (MP3 or WAV, picked in the panel, at most
2 MiB compressed) and a custom sound URL (MP3 or WAV over direct public
HTTPS, no redirects, query parameters or credentials). Both paths share one
offline decoder: at most five seconds and 512 KiB of PCM, other formats
rejected by signature. Preview plays the selected sound once; mute always
mutes. The resident validates and caches the sound locally. Approval prompts
never contact the source URL. An invalid or missing custom cache falls back
to the built-in chime. The native notifier is the only production presenter:
bridge requests wait on its single nonce-validated decision instead of
spawning a second window. Each approval retains its own identity and expiry;
one request shows one popup and plays one chime.

### Logs, audit log and date/time

Loglar shows level- and source-tagged local diagnostics (resident, desktop,
updater, tunnel, native helper, MCP lifecycle); Denetim kayıtları shows
permission and approval outcomes. Both support text/severity/source/event/
outcome/date-range search, 100-per-page tails with follow mode and manual
refresh, and locale-aware local-time display (UTC stored). Each page has its
own `Kayıtları temizle` action guarded like credential deletion (single-use
server challenge; typed confirmation for audit/all); only the selected owned
history is deleted, everything else (vault, permissions, tasks, evidence,
updater journal) is untouched. Settings → Appearance also offers the date/time
format (system default, 12h, 24h) and update intervals are spelled out
(`1 saat`, `6 saat`, …) instead of `1h`.

Connected legacy document aliases use the existing gated PDF/DOCX/XLSX
handlers for simple creation, read-back and plain-text DOCX edits. Unsupported
rich formatting, PDF page manipulation, XLSX range editing and PPTX are not
silently treated as text files. The canonical typed tools remain available.
