---
id: "TASK-0147"
title: "Desktop approval popup auto-hide on idle and re-show on next request"
status: blocked
schemaVersion: 2
dependencies: []
createdAt: "2026-12-08"
completedAt: null
---

## Purpose

Fix the real user-accepted regression from 8 Dec 2026: after the last pending
approval is decided (approve/deny/cancel/timeout) the resident WebView
approval window renders `No pending approval` but stays visibly open, forcing
the user to close it manually. When the next request arrives it must re-appear
automatically with exactly one popup and one chime. Security and approval
semantics (fail-closed, exactly-once, no auto-approve) are preserved.

Verified root cause (source inspection, HEAD `1cb7d92`):
`packages/desktop/src/webview-show.ts` `settleActive`/`cancel` call
`renderIdle()` which swaps `currentHtml` to the idle document and reloads the
committed view, but never hides the OS window. `ShowHost.setVisible()` only
toggles webview visibility (`setWebviewVisibility`), never `win.hide()`, and
`lifecycle.ts` only toggles it on resident start/stop/restart — never on queue
drain. Same gap exists in `webview-approval.ts` `runWebviewApprovalLoop`
(`showHead(null)` renders idle with `surface=false`, window stays visible).

## Scope

- `packages/desktop/src/webview-show.ts`: add window-level hide/show to the
  host contract (`hideWindow`/`showWindow` backed by `BrowserWindow.hide()` /
  `show()` + existing `focus`/`setAlwaysOnTop`), hide on transition to zero
  pending (decision settle incl. `once/deny/persistent/block/session/timed`,
  `cancel()`, supersede path), re-show via existing `bringToFront()` on next
  `show()`; keep single shared window, no close/dispose, no handler/listener/
  timer leak; OS window close maps to cancel/deny (fail-closed), never approve.
- `packages/desktop/src/webview-approval.ts`: same idle-hide behavior for the
  standalone `runWebviewApprovalLoop` demo/resident loop path (render idle +
  hide; re-show on next head with existing surface path).
- `packages/desktop/src/lifecycle.ts`: wire only if needed (prefer no change;
  if changed, keep start/stop/restart `setVisible` semantics intact).
- Regression test: resident-style notifier + `createWebviewShow` with injected
  fake host asserting hide-on-drain, re-show on next request, single popup per
  id, no second decision, close/cancel fail-closed, concurrent/sequential
  ordering, stale-replay rejection.
- Docs/evidence: `docs/evidence/TASK-0147*` redacted, no personal paths/secrets.

## Out of scope

- No ChatGPT settings UI, tunnel-client install, profile migration, ID/key
  management (TASK-0148).
- No new GUI framework, C# helper, runtime C# compilation, Electron, second
  approval engine, hotkey semantic change (Ctrl+Alt+Enter stays `once`-only).
- No permission/policy bypass, auto-approve, test-only decision writer, or
  silent `persistent` grant.
- No `master` push/merge, tag/publish/release/deploy, CI dispatch, global npm
  mutation, live-tunnel second runtime, user-state mutation in tests.
- No full `pnpm test` (focused suites + affected suites only; broad matrix to CI).

## Dependencies

- None (standalone; builds on committed TASK-0146 tree at `1cb7d92`).

## Affected files / expected areas

- `packages/desktop/src/webview-show.ts`
- `packages/desktop/src/webview-approval.ts`
- `packages/desktop/src/lifecycle.ts` (only if wiring requires it)
- `tests/unit/desktop/webview-show.test.ts` (new or extended) and/or
  `tests/unit/desktop/webview-approval.test.ts` (additive, no weakening)
- `docs/evidence/TASK-0147*`, `docs/tasks/active/TASK-0147*`
- Disposable only: none committed (temp dirs removed)

## Acceptance criteria

- [x] AC-001 Last-request drain hides the OS window: after once/deny/block/
  persistent/session/timed/timeout/cancel/OS-close with zero pending left,
  the window is not visibly open (`hide` called; no `No pending approval`
  window left on screen); broker still owns pending/expiry semantics.
- [x] AC-002 Next request re-shows automatically: empty queue → new request
  triggers `bringToFront`/`show`, exactly one popup + one chime per request id,
  focus/shortcut behavior preserved; no duplicate popup/sound for same id.
- [x] AC-003 Exactly-once + fail-closed preserved: one decision per id; close/
  timeout/cancel/stale/nonce/expiry/replay/revoke never approve and never
  overwrite an already-recorded decision; broker is sole authority.
- [x] AC-004 No lifecycle leak/regression: single resident window, single
  producer, no event-handler/listener/timer/WebView instance leak on
  hide/show cycles; tray/broker/tunnel resident keep running; idle `setVisible`
  and start/stop/restart semantics unchanged.
- [x] AC-005 Gates: focused + affected suites green, `lint`/`format:check`/
  `typecheck`/`build` clean, `scan --ci` green, `doctor`/`task doctor` PASS,
  `git diff --check` clean; evidence redacted; no gate weakened.
- [!] AC-006 Real Windows GUI acceptance (user-gated): live approve → auto-hide,
  second read → re-appear → deny, close/timeout fail-closed. Fixture tests
  prove the presenter seam only; real GUI PASS needs the user's direct run.

## Test steps

1. Focused: new/updated `webview-show` idle-hide tests + existing
   `webview-approval`, `broker`, `legacy-producer`, `native-approval` suites.
2. `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`.
3. `node dist/cli/index.js scan --ci`, `doctor`, `task doctor`,
   `git diff --check`, `git status -sb`.
4. No full `pnpm test`; CI does broad verification.
5. Manual acceptance (user-gated, not claimed until done): global-npm Desktop,
   live read → approve → window auto-hides; second read → re-appears + deny;
   close/timeout → fail-closed with no approval.

## Security considerations

- Close/OS-close/timeout/cancel/stale/nonce/expiry/replay/revoke → deny path
  only; no new approve path; renderer stays untrusted; broker re-validates.
- No secret/key/log/telemetry change; diagnostics keep redacted fixed strings.
- Window hide never resolves broker state; hide is presentation-only.

## Risks

- Hiding a not-yet-created (lazy) window must be a no-op, not a throw that
  breaks settle — mitigate with guarded host-null path + tests.
- Re-show racing a superseded settle must not resurrect stale content —
  mitigate with existing `settled`/`activeId` guards + per-id tests.
- Platform `hide()` unsupported (Wayland edge) must degrade to existing
  best-effort pattern — mitigate with try/catch, never fatal.

## Rollback plan

Focused `git revert` of TASK-0147 commits (newest-first); no user state
touched; disposable test state removed.

## Completion notes

- Root cause confirmed: idle render without window hide in both
  `webview-show.ts` and `webview-approval.ts`; fixed with
  `BrowserWindow.hide()` best-effort hide-on-drain + `bringToFront` re-show.
- Tests: `webview-show` 12/12, `webview-approval` 18/18, `broker` 9/9,
  `legacy-producer` 10/10; `lint`/`format:check`/`typecheck`/`build` clean;
  `scan --ci` exit 0 (Security 100/100); `doctor`/`task doctor` PASS.
- Evidence: `docs/evidence/TASK-0147-approval-popup-lifecycle-summary.md`.
- Real Windows GUI acceptance remains user-gated (AC-006 pending); code +
  fixture evidence complete, no fake GUI PASS claimed.

## Archive closure (2026-12-22)

Maintainer-directed archive after check: this task was unfinished at archive time (see criteria above). Archived uncompleted to empty docs/tasks/active/ per maintainer instruction; record preserved verbatim. Reopen by moving back to active/ when resuming.

