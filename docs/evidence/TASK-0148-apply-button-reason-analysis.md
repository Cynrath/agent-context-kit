# TASK-0148 — Updater Apply-button disabled-reason analysis (v0.6.0 branch)

Date: 2026-12-09 (day precision only). Branch: `feat/v0.6.0-finalization`.
HEAD at check: `4fa20be`.

## Question (Goal §6)

When the Apply button is passive, is the reason determined from UI + real
state (same version, missing candidate, unverified artifact, policy, …)
instead of force-enabling the button without showing why?

## Method

Read `packages/desktop/assets/panel/panel.js` (`syncProductControls`,
`productCheckReason`, `renderProduct`) and `product-panel.ts` dispatch;
verified every Turkish literal against the panel-local `extra` locale map;
ran the focused updater suites on this branch.

## Findings

- Apply enablement (`syncProductControls`, panel.js:1811-1821) requires a
  staged `pendingActivation` or a verified candidate (downgrade only with
  explicit consent), no channel draft, no in-flight action — and is
  unconditionally disabled on the `development` channel.
- The disabled reason IS shown from real state in the status line
  (`renderProduct`, panel.js:1871-1896): candidate tag/commit, remote commit
  + CI verdict (`developmentObservation`), or the `noGo` code mapped through
  `productCheckReason` (`development-ci-not-green`, `development-branch-not-
  found`, `no-stable-artifact`, `no-preview-artifact`,
  `distribution-pending`, `current`). Rollback enables only with a recorded
  `previousSlot`.
- Development channel carries an explicit standing explanation
  (panel.js:1892-1894): packaging + restart verification required before a
  development activation — the button is never force-enabled.
- Localization: every updater status/reason literal resolves via `T()`
  against the panel-local `extra` map with TR/EN/DE entries
  (panel.js:124-166); no Turkish-only leak found in these paths.
- Fresh-state edge (never checked, no candidate, no failure): the status
  line shows version/channel/installation only, with no explicit
  "run a check first" hint. The `Check for updates` action is the visible
  next step, so this is a minor observation, not a defect; no code change
  made (panel.js DOM text has no unit harness — an untestable edit here
  would violate the evidence rules).

## Test evidence (this branch, exact HEAD)

- `product-update-controller` 7/7, `product-update-panel` 9/9,
  `product-update-resolver` 19/19, `product-update-store` 10/10
  → 45/45 PASS (`pnpm vitest run`, 1.61 s).

## Verdict

No force-enable path exists; disabled reasons come from real state. No code
change required. Live user acceptance (real apply/rollback on a test slot)
remains user-gated per TASK-0148 scope.
