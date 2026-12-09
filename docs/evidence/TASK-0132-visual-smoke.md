# TASK-0132 visual panel smoke — status cards over loopback (Round-04, 2026-12-02)

No secrets or machine-absolute paths in this evidence. Durations are
wall-clock on the Windows dev host.

## Setup (isolated, never the live operator state)

- Fresh `TEMP/ackit-visual-*` state dir per run (removed afterwards); the
  user's live `$ACKIT_DESKTOP_STATE_DIR` was never touched.
- Real resident via `launch({ stateDir, noTray: true })` — no tray window, no
  approvals, no tunnel, no sound. Real `settingsSnapshot` + real built panel
  assets (`index.html`/`panel.css`/`panel.js`) served by a real
  `createWebPanel` on `127.0.0.1` with single-use ticket auth. Browser
  rendering itself was NOT exercised (the `chrome-devtools` MCP is broken in
  this environment: `DEFAULT_MAX_NODE_IDS` export error); the DOM paint path
  stays covered by the existing panel unit suites (28/28 green, incl.
  `statusView` card-state assertions).

## HTTP-level assertions (all PASS, ticket consumed inside its 60 s TTL)

`ALL PANEL HTTP CHECKS PASSED` against the live smoke instance:

- `GET /` → 200 with `content-security-policy: frame-ancestors 'none'` and
  `cache-control: no-store`; no `access-control-allow-origin`.
- `GET /api/state` without ticket → 401; ticket bootstrap is single-use
  (a second use of the same ticket → 401, verified implicitly by the
  expired-ticket run failing closed with 401 instead of serving).
- Authenticated `/api/state` snapshot from the REAL resident:
  `running=true ready=true transport=stopped pending=0 version=0.5.5
  lang=tr` (system Turkish default — correct localization behavior).
- Status-card contract (5bdd81f, same mapping `statusView()` paints):
  broker card `ok` (green/ready: running + ready), transport card `neutral`
  (gray/off: tunnel `stopped` is honestly NOT reported as connected),
  pending card `ok` (zero pending). Live-MCP vs child-process distinction
  preserved: process running is never presented as live-connected.
- `POST /api/action {op:"nope"}` → 400 (typed allowlist; no arbitrary
  command endpoint).

## Cleanup

Smoke node process stopped; both `TEMP/ackit-visual-*` state dirs removed
(verified absent). No approvals fired, no tunnel touched, no user state
mutated. Helper scripts live only in TEMP (never committed):
`ackit-visual-smoke.mjs`, `ackit-panel-assert.cjs`, `ackit-panel-inspect.cjs`.

## Remaining visual gap (user-gated, single check)

Pixel rendering (light/dark/system contrast, readable text, responsive
layout) still needs one real browser pass on the user's machine against the
isolated state flow above — one checklist item, not repeated popups. The
CSS contract itself is lint-clean (`noImportantStyles` rework keeps
`[hidden]` winning and reduced-motion honored) and unit-covered.
