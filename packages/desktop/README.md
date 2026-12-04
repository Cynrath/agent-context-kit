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

- `prepare` builds `dist/native/approval-<digest>.exe` and
  `dist/native/settings-<digest>.exe` (both Windows GUI subsystem,
  validated) and records `native.json`; re-running is a no-op while the
  checkout digest matches.
- `status` reports preparation, staleness, broker liveness, pending
  approvals, autostart and the last local update result. After the tray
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
- `launch` (foreground) opens the private broker, starts the native approval
  producer loop and heartbeats liveness; `stop` (or Ctrl+C) closes the broker,
  sweeps owned requests and removes only the owned session file.
- Tray `Settings` (and double-click), `Permissions`, `Audit log` and
  `Pending approvals` open the native WinForms settings window
  (`settings-<digest>.exe`, GUI subsystem — no console window, no browser,
  no web port by design). Tabs: Settings (product/version, state, broker,
  native helper, language/theme selectors, autostart/auto-update toggles),
  Permissions (editable allow/ask/deny rules with exact patterns, add/delete,
  validated on save), Pending approvals (list with safe approve-once/deny
  per request through the same consent path as the approval popup), Audit
  (bounded event list). The Settings tab also hosts working management
  controls (Start/Stop/Restart/Refresh/Quit) that dispatch through the same
  controller as the tray (a form Stop pauses the broker but keeps the form
  alive for further edits; Quit closes everything), plus live status and a
  result line; opening a second tray action focuses the owned window and
  routes it to the requested tab without losing unsaved content. Saving
  persists atomically through the resident and reports real errors; Cancel
  discards. `Start`/`Stop`/`Restart` change the
  resident state fail-closed; `Update` re-prepares local artifacts only (no
  network); login-startup entry (opt-in `autostart on`) launches the usable
  tray app detached (`start`), never headless and never a visible terminal.
- UI language defaults to the stored preference (`ui-prefs.json` in the state
  directory: `"system"` follows the OS, otherwise a catalog code; theme
  `System`/`Light`/`Dark` likewise). The Settings tab selectors persist
  through the resident with validation; tray, approval dialogs and localized
  reports follow immediately with no resident restart. The explicit
  `ACKIT_DESKTOP_UI_LANGUAGE=tr|en|de` environment override still wins for
  scripts/tests; unknown values are rejected and fall back to detection. The
  theme follows the OS registry unless set to `Light`/`Dark`; the next form
  open renders a saved theme (same words as the reference product, so no
  new catalog keys were needed).
- Approval requests created under the broker directory pop the native
  window when a visible session exists; headless requests fail closed
  (`deny`) and are recorded in the bounded audit (`audit` command).
- Secure MCP Tunnel is an explicit opt-in transport, never automatic. The
  resident owns at most one first-party `tunnel-client` child
  (`LOCAL_MCP_TUNNEL_CLIENT` env, else the provider install location, home
  bins, `PATH`; missing binary fails with an actionable error — the client
  is never downloaded). Transport state (`stopped`/`starting`/`running`/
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
  tray helper, the settings form and the approval dialogs; stored-preference
  saves apply immediately with no resident restart.

## Product updates (shared engine, user-controlled)

`ackit update ...` (root CLI) and the local panel (Settings → Startup and
updates) drive the same engine and durable store (`product-update.json` +
journal, separate from the legacy local-prepare files):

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
- Compatibility: `ackit-desktop update/rollback/auto-update` and the native
  settings form keep their legacy local-prepare meaning (no network, ever).
  The panel checkbox/buttons and the tray update items are product updates.
  The offline-egress gate carries one narrow ADR-0039 exception for the
  updater's GitHub/registry transport module only.
- v1 artifact layout: `ackit-<version>-<os>-<arch>.tar.gz` (strict USTAR;
  the payload must contain `packages/desktop/dist/cli.js`). Current
  published releases ship no platform tarballs, so `check` honestly reports
  `no-stable-artifact` until release automation produces them. No tag,
  release, or publish is created by updater work.

## Layout

- `native/` — digest-pinned C# approval + settings sources + manifests (Windows only).
- `tray/` — platform tray hosts (Windows PowerShell, macOS Swift, Linux GJS).
- `scripts/prepare-native.mjs` — preparation entrypoint (after `build`).
- `assets/locales/catalog.json` — offline UI strings (tr/en/de, ACKit brand).
- `src/` — `native-build`, `native-approval`, `settings-ui`, `broker`,
  `vault`, `tray`, `autostart`, `update-state`, `lifecycle`, `cli`
  (all strict TypeScript).

Verification: `tests/unit/desktop/` (headless-deterministic; visible-window
confirmation still requires an interactive session and is recorded as the
remaining platform evidence in TASK-0116).


## Local browser management (2026-12-01 corrective feature)

After building the checkout and preparing native helpers, start the resident with
`ackit-desktop start --panel` or open Settings from its tray icon. The resident
serves bundled assets on an ephemeral IPv4 loopback port only. The launch URL
contains a short-lived single-use bootstrap ticket, not a provider credential.
No management route is part of the tunneled MCP server. Native security prompts
remain the only positive consent mechanism.

Manage a single ordered workspace list; the first valid root is the start
directory for new connections (no separate default-directory setting).
Choose it in the tunnel profile. Enter the existing Secure MCP Tunnel runtime
credential in the local panel (never in chat, CLI arguments or logs). Windows
can optionally seal it with CurrentUser DPAPI; other platforms use a
connection-only credential. Forgetting the saved credential requires
disconnecting first, then typing the on-screen confirmation phrase exactly
(TR `ANAHTARI SİL`, EN `DELETE KEY`, DE `SCHLÜSSEL LÖSCHEN`); the server
re-checks a single-use challenge, so direct calls, replays and wrong-language
phrases are rejected. Existing credentials are never imported implicitly.
Success and info toasts are transient (warning ~5s, errors persist with a
close option); switching tabs clears them. Overview shows one Connect /
Disconnect action plus honest process-vs-live-connection labels; restart and
quit live under Settings maintenance or the tray.
The native Windows folder picker is available; on other platforms enter an
absolute directory path. The panel uses bundled HTML/CSS/JS without new runtime
dependencies. The old native settings form is retained as an injected test seam;
normal resident management actions open the browser. A running tunnel process
is not evidence of a live hosted MCP connection. Test the live connector after
explicit connect; respect rate limits and do not retry automatically.

Compatibility aliases for the connected profile: `ackit_version`,
`run_command`, `list_directory`, `read_text_file`. They reuse the version
metadata and managed local policy; remaining legacy tools require inventory
comparison or migration to their canonical ACKit equivalents.

### File and search capabilities

The local panel has independent write and search opt-ins, disabled in old
profiles by default. Connect explicitly to apply the chosen settings. Every
file mutation still uses the current policy, digest and native approval.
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
