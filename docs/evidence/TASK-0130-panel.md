# TASK-0130 panel/scheduler slice evidence (Round-02, 2026-12-01)

Scope: CLI/resident/panel on the shared controller, idle scheduler,
restart handoff. No live resident restart observed yet (user-gated);
handoff failure-atomicity is proven by test. No secrets or
machine-absolute paths in this evidence.

## What was built

- `product-update/product-panel.ts`: typed snapshot + allowlisted
  dispatch (`product-check/apply/apply-restart/rollback/channel/auto`),
  downgrade consent flag, quiescence deferral, background handoff
  (panel observes readiness via polling, as with `quit`).
- `product-update/scheduler.ts`: resident-owned ticks, interval
  persistence, `onCandidate` staging hook, bounded consecutive failures
  then manual required, no automatic 429 retry; in-flight serialization
  fixed (flag set synchronously — a test-caught race).
- `lifecycle.ts`: shared controller + scheduler ownership, quiescence
  (busy/approvals/tunnel/paused → defer), `restartIntoSlot` handoff with
  `--takeover` spawn + 60s health proof + `ctrl.stop()`, panel snapshot
  (`productUpdate`) + 6 panel actions, tray `update`/`auto-update` mapped
  to product check/toggle, `status()` exposes product prefs + slots.
- `cli.ts` (desktop): `--takeover <pid>` on launch/start with bounded
  predecessor wait; compat text clarifies local-prepare vs product;
  `status` prints product channel/slots/last check.
- Panel assets: Updates card (channel/branch/interval/auto-restart,
  check / update-and-restart / roll-back, redacted status line, local-
  prepare pointer) + `extra` TR/EN/DE keys; poller merges `productUpdate`.
- Compat kept: `ackit-desktop update/rollback/auto-update` and the native
  form stay local-prepare (no network); panel/tray/`ackit update` are the
  product surface. Old `auto-update.enabled=true` never becomes remote
  consent (separate stores, tested).

## Tests

- product-panel dispatch: 6/6 (snapshot, check memory, pending apply,
  background restart, quiescence defer, validation, busy marking).
- lifecycle + tray: 40/40 (scheduler ownership caused no regressions).
- web-panel + settings-ui + update-state + cli-entry: green.
- workspace-settings: 1 pre-existing failure (proven on pristine HEAD
  in Round-01, untouched files).
- CLI contract: 7/7 (status/channel/auto/offline/bundle-import/legacy).

## Gates

- `tsc -p tsconfig.build.json`: exit 0; desktop `tsc`: only the 2
  pre-existing `ui-prefs.ts` errors.
- `biome check` on touched files: clean.
- `check-offline-egress.mjs`: PASS.
- Full `pnpm test` + smokes + live restart: TASK-0131.
