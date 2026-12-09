# TASK-0135 Phase 2a evidence (local only, NOT pushed)

Date: 2026-12-03. Local working tree on top of `f234d5e` (remote CI
`47085215248` still running on `f234d5e`; this slice is committed locally
only so the running matrix is not cancelled by same-PR concurrency).
Windows x64, Node 26. Isolated fixtures only; no live user grants mutated.

## Change (panel read-grant duration picker + session visibility)

- `packages/desktop/src/lifecycle.ts`: `tunnelConnect` accepts
  `readGrant?: off|session|15m|30m|1h|24h` (legacy `autoApproveRead`
  boolean = 30m alias when absent); invalid values fail closed at the
  panel action (`PanelFault`) and again in the controller (`Error`).
  Resident tracks `readGrantUntil` + `readGrantSession`, clears both on
  failure/disconnect, passes both to `connectTunnel` (adapter already
  enforces approvalDir/root scope + 24h bound). One `readGrantSnapshot()`
  source feeds controller status (new `DesktopUiState` fields) and the
  browser panel snapshot.
- `assets/panel/index.html` + `panel.js`: connect checkbox →
  `read-grant` select (off/30m/session/15m/1h/24h, default off);
  duration-agnostic confirm; session row in `statusView`; reset to off
  after connect; declined confirm sends nothing.
- `assets/locales/catalog.json` TR/EN/DE: `30 dakika`,
  `Oturum boyunca etkin`, `Okuma izni süresi`, duration-agnostic confirm
  (`24 saat`/`15 dakika`/`1 saat`/`Oturum boyunca` reused).
- Biome formatting applied to panel.js/index.html (mechanical only).

## Tests (all exit 0)

- New `lifecycle` grant test: invalid `readGrant` rejected before any
  spawn; session → snapshot flag + child env
  `ACKIT_LOCAL_AUTO_READ_SESSION=1` (no UNTIL); 1h → bounded UNTIL in
  snapshot + child env; disconnect clears both; legacy boolean → ~30m.
- New `tests/unit/desktop/panel-grant.test.ts` 4/4 (vm sandbox):
  form options, session/timed/off/expired display, payload + confirm +
  reset, declined confirm.
- Affected desktop set 127/127 (lifecycle, panel-grant, settings-ui,
  tunnel, web-panel, locale, locale-time, broker, panel-toast,
  panel-logs, panel-sound).
- `pnpm typecheck` (root, strict) clean; `pnpm biome check` clean;
  `node --check panel.js` + catalog JSON parse valid.

## Not claimed

- Remote CI on this slice (will ride the next consolidated push as FULL;
  classifier: this slice touches `packages/**` + `tests/**` → FULL).
- Live user walkthrough of the new picker (user-gated tour).
- Rule-schema extension (exe/CWD/scope/expiry/last-used), multi-revoke,
  unified audit view (still AC-003/AC-004 open).
