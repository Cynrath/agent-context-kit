# §4 Desktop/popup implementation reconciliation (no state change)

Date: 2026-12-09 (day precision only). Branch: `feat/v0.6.0-finalization`.
HEAD at check: `7e7c8c8` (+`master ba10541` merge content).

## Purpose (user round-11 direction)

Focus remaining real development on the complete Desktop design + compact
popup. Finding: both are already implemented on this branch; what remains
is user-gated live acceptance + final exact-head CI. No new redesign scope
exists in any active task, and panel/popup edits without visual proof
would violate the evidence rules — so no code is changed here.

## Verified present (code pointers, this branch)

- Approval popup (compact, single window): `webview-approval.ts` renders
  Deny + Once-primary + duration choices from the broker contract
  (:228-285, locale strings :46-51 TR `Reddet`/`Bir kez izin ver`/session/
  15m/1h/24h); Enter/ESC + global Ctrl+Alt+Enter → `once` (:180, :228-232);
  close/timeout/crash/expiry resolve to deny via the broker (:7-9);
  renderer privilege-zero, broker re-validates id/nonce/choice (:375-408).
- Idle hide / re-show (0147): host contract `hideWindow`/`bringToFront`
  (`webview-show.ts:82-84`, backed by `win.hide()` :193-195); hide on
  queue drain (:371) with re-surface on next request (:460); hide never
  resolves broker state (:387).
- Centering (0149): `CenterableWindow` contract using only verified
  WebViewJS APIs (`getCurrentMonitor`, `getMonitorFromPoint`,
  `getPrimaryMonitor`, `getAvailableMonitors`, `getOuterSize`,
  `setPosition`, `center`, `scaleFactor`) (`webview-approval.ts:656-680`).
- Permissions UI (0149/0152): per-category draft + single confirm, revoke
  paths, read-only overview summary (panel.js + lifecycle ops; suites
  green per task evidence).
- Updater panel (0130): check/apply/apply-restart/rollback/channel/
  branches/auto dispatch (`product-panel.ts`), reason display in status
  line (0148 round-10 evidence).
- Native C# helpers: deleted (0141 scope landed via PR #47); panel +
  approval are the single UI paths.

## Genuinely open (user-gated, not implementable headlessly)

- Real-monitor centering observation, multi-monitor/DPI behavior.
- Popup visual density/readability sign-off (light/dark themes).
- Live approval round-trips (read → session grant → covered calls silent;
  deny/timeout/close fail-closed; single popup + single chime).
- Updater live apply/rollback on an isolated slot.
- Final exact-head CI for the v0.6.0 PR.

## Recommendation for the final PR report

Present the above as the single batched live-acceptance checklist with
concrete steps (the existing per-task user checklists in 0126/0133/0147/
0149/0151 evidence already enumerate them); do not mark any of it PASS
without the user's direct observation.
