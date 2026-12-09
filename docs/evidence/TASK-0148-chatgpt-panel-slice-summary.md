# TASK-0148 Evidence — panel slice (redacted, no secrets)

## Scope of this slice

Settings → ChatGPT panel surface + Overview slimming + snapshot/action
wiring + nav-diagnostic status fix. Backend slice (manifest, resolver,
installer, tunnelId, ADR-0042) is recorded in
`TASK-0148-chatgpt-backend-slice-summary.md`.

## UI changes

- `packages/desktop/assets/panel/index.html`:
  - New `Entegrasyonlar → ChatGPT` nav group + `page-chatgpt` section with
    four cards: client (status/detail/message + Install/Check/Re-detect +
    external-path select), tunnel configuration (profile, tunnel ID, root,
    cwd, Save + validity line), credential + secure storage (masked input,
    vault remember, guarded forget, connect), setup/first-use doc links
    (tunnels, runtime API keys, ChatGPT connectors; plain anchors, open only
    on user click in a new tab).
  - Overview Secure MCP Tunnel card retitled to `ChatGPT bağlantısı` and
    slimmed to session use: read-only readiness/profile/root/cwd summary,
    session toggles (read-grant, write/search), Connect/Disconnect,
    `ChatGPT ayarlarını aç` deeplink. Persistent client install, tunnel-ID
    entry, profile editing, and credential fields moved to ChatGPT settings
    (no duplicate key control).
- `packages/desktop/assets/panel/panel.js`:
  - `chatgptReadiness()` (missing/incompatible/invalid-profile block Connect
    with a setup hint; unverified allows with a warning), `renderChatgpt()`
    (client pill/detail/message, form sync, validity line), overview summary
    rendering, `publicStatusText()` nav-line filter (defense in depth),
    `chatgptProfileValue()` (tunnelId included), overview Connect without a
    key field (vault/keyless via backend; stored profile reused), ChatGPT
    Connect with the typed form in the same explicit action (typed-but-
    unsaved profile/key never silently ignored), client Install/Check/
    Re-detect/Select + Save + Create-profile actions, guarded event wiring
    (`on()` no-ops when an id is absent).
  - Provider-specific strings live in the panel-local `extra` map (EN/DE;
    TR is the key); the shared locale catalog keeps its provider-neutral
    contract (`locale.test.ts` green).
- `packages/desktop/src/lifecycle.ts`:
  - `isInternalStatusDiagnostic()` (exported, unit-tested): `nav allow:` /
    `nav deny:` / `webview url` / renderer probes never reach the tray/panel
    connection status.
  - Cached ChatGPT snapshot (`client` + `profile` + `profileValid`, 5-minute
    `--version` probe cache so the 2.5 s panel poll never spawns per tick;
    `client-check` bypasses it).
  - New local-only panel ops: `client-check`, `client-select`
    (validated + persisted user-selected record), `client-install`
    (allowlisted fetch + atomic activation; refused while connected).
  - `connect` op accepts a missing `profile` (reuses stored ChatGPT profile)
    and a missing `remember` (defaults false); typed credential + vault
    semantics unchanged.

## Regression tests (this round)

- New `tests/unit/desktop/panel-chatgpt.test.ts` (4): readiness gating +
    setup hint, client card without key leak, nav-line stripping, static
    page/ids/links presence + no overview credential field.
- New `tests/unit/desktop/status-diagnostic.test.ts` (2): filter matrix.
- Updated `tests/unit/desktop/panel-toast.test.ts` (real-contract update):
    readiness-gated Connect, setup-profile fallback, invalid-profile case.
- `scripts/package-smoke.mjs`: asserts the vendored manifest (pinned
    `v0.0.22`) + `page-chatgpt` closure.

## Init orchestration (round 4)

- `packages/desktop/src/tunnel.ts`: `buildMcpCommand()` exported (shared
  upstream `--mcp.command` quoting for connect + init).
- `packages/desktop/src/tunnel-client.ts`: `ensureTunnelProfile()` —
  explicit-only upstream setup: `doctor --profile` gates the `init`
  create path (`--sample sample_mcp_stdio_local`, the field-verified
  sample; existing valid profiles reused, never overwritten); secret-free
  (env key reference only); raw output never retained (redacted
  `classifyProfileDiagnostic` categories + exit code only).
- `packages/desktop/src/lifecycle.ts`: new local-only `profile-init` op
  (requires disconnected; stored profile must be valid with root +
  tunnelId; resolves client + canonical MCP entry; bypasses the probe
  cache afterwards).
- Panel: `Profili oluştur` button (`cg-init`, disabled while connected)
  with created/verified toasts; strings in the panel-local map.
- `packages/desktop/README.md`: install + Settings → ChatGPT flow updated
  (managed install, tunnel ID, profile create/verify, overview session
  scope). No THIRD-PARTY-NOTICES change (client is user-fetched, not
  bundled; archive licenses are preserved next to the binary at install).
- Tests: `ensureTunnelProfile` reuse/create-exact-argv/redacted-failure/
  no-spawn-on-invalid-validation matrix added (`tunnel-client` 17/17).
- Gates re-run after the round-4 delta: affected suites 132/132 (incl.
  lifecycle 25/25), `lint`/`format:check`/`typecheck`/`build` clean,
  `scan --ci` exit 0, `doctor` PASS, `git diff --check` clean; single
  `smoke:package` PASS; new kept candidate below (supersedes the round-3
  tarball, same disposable dir).

## Reuse guard (round 6)

- `installTunnelClient` reuses a present, pinned-version client without any
  download (`reused: true`); check and install stay separate user actions,
  and reinstalling over the same version is an explicit no-op verify
  instead of a redundant ~30 MB fetch. Rollback on failure keeps the
  previous working install (staged + atomic activation).
- Panel `Kur` toasts `İstemci doğrulandı` on reuse, `İstemci kuruldu` on a
  real install. Fixture installs use a sterile lookup env so a
  machine-local client can never leak into assertions; the reuse test
  asserts zero additional fetches, and the rollback test asserts a failed
  replacement keeps the previous install resolving
  (`tunnel-client` 19/19).

## Real-acceptance fixes (round 8, user-reported Windows/npm findings)

- Version parsing accepts the official `0.0.22+<build>` spelling with or
  without a leading `v`; prerelease/dirty suffixes and partial cores still
  resolve to null (fail-closed, never the pinned release).
- Upstream detection scans every platform profile home (override, then
  Roaming + Local AppData on Windows, XDG/`~/.config` on POSIX), tolerates
  quoting/trailing comments, never logs file content; absent vs unreadable
  are distinguished so a corrupt/foreign file is never overwritten.
- `ensureTunnelProfile` carries the runtime key only in the child env
  (typed or vault, never argv/disk/logs); missing key is its own actionable
  error; init runs only for a provably absent profile with no contradictory
  doctor signal; existing files are never recreated. `profile-init`
  compares managed vs upstream tunnel ID first and refuses silent
  divergence. Panel offers one-way import (`cg-import`) only when no
  managed ID is set; conflicts require explicit clear.

## Gates (this round)

- Focused suites: panel-chatgpt 6/6 (import flow), panel-toast 14,
    panel-grant 4, credential-delete 10, status-diagnostic 2,
    tunnel-client 33/33 (incl. +metadata versions, upstream scan matrix,
    key/mismatch/no-recreate guards), tunnel-profile 8, settings-ui 9 —
    all green; `lint`/`format:check`/`typecheck` clean (zero warnings);
    `scan --ci` exit 0; `doctor` + `task doctor` PASS; `git diff --check`
    clean. No full `pnpm test` (broad matrix to CI).
- `smoke:package`: single run PASS on the working tree
    (`package smoke OK — cynrath-agent-context-kit-0.5.5.tgz (v0.5.5)`),
    including the vendored-manifest + `page-chatgpt` closure assertions.
- Kept candidate tarball (post-commit pack at HEAD `25607a0`, not deleted):
    `<disposable-temp>/ackit-pack-TASK-0148-20261208/cynrath-agent-context-kit-0.5.5.tgz`,
    SHA256 `d728b3386cdf1cbf6fbc59af55bafaa08aa00bd7421c81ea2acf50a0d6a4e1c9`
    (closure verified: manifest + `page-chatgpt`/`cg-init`/`cg-import` present;
    supersedes earlier round tarballs in the same disposable dir).
- No live tunnel/key/user-state touched; no product-code network (research
    fetches only); creds/IDs/paths redacted from evidence.

## Manual acceptance script (user-gated, NOT yet run)

Prerequisite: kept candidate installed globally by the user (see report
push/accept block); live tunnel, key, and tunnel ID entered only in the
local ChatGPT settings page.

1. Clean-setup path (or existing setup): open Settings → ChatGPT; confirm
   client state reads `ready` (`v0.0.22`, ackit-managed) or run Install;
   enter the tunnel ID; Save; run `Profili oluştur` and confirm
   `Profil doğrulandı` (re-run confirms `Profil doğrulandı` again =
   reuse, no overwrite).
2. Popup lifecycle: from ChatGPT send a live `ackit_text_read`; approve
   once in the native window → window hides by itself (no `No pending
   approval` left open); send a second read → window re-appears once with
   one chime → deny → hides again; closing the window / timeout never
   approves (fail-closed); `Ctrl+Alt+Enter` grants `once` only on the
   visible request.
3. Overview: readiness line, Connect gating (disconnect, clear the tunnel
   ID, save → Connect disabled with the ChatGPT hint), `ChatGPT ayarlarını
   aç` deeplink; `Okuma izni süresi: Kapalı` reads as auto-read off.
4. Record: popup open/hide counts per request, chime count, decision
   outcomes, and any deviation — GUI PASS only on this direct evidence.
