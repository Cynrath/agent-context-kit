# TASK-0147 Evidence (redacted, no secrets)

## Root cause

- `packages/desktop/src/webview-show.ts` `settleActive`/`cancel()` called
  `renderIdle()` which swapped `currentHtml` to the idle document and reloaded
  the committed view, but never hid the OS window. `ShowHost.setVisible()`
  only toggles webview visibility (`setWebviewVisibility`), never
  `win.hide()`, and `lifecycle.ts` only toggles it on resident start/stop/
  restart — never on queue drain.
- Same gap in `packages/desktop/src/webview-approval.ts`
  `runWebviewApprovalLoop`: `showHead(null)` rendered idle with
  `surface=false` (no bring-to-front) but left the window visibly open; a
  fresh resident also opened an empty idle window on start.

## Fix

- `webview-show.ts`: new `ShowHost.hideWindow()` backed by
  `BrowserWindow.hide()` (best-effort, Wayland-safe); `renderIdle()` now hides
  the OS window in `finally` after swapping to idle + reload. Next `show()`
  re-surfaces via existing `bringToFront()` (`win.show()` + focus +
  alwaysOn-top). Hiding is presentation-only; broker state untouched.
- `webview-approval.ts`: new `hideWindow()` helper (`retained.win.hide()`);
  `render(..., surface=false)` hides instead of leaving idle visible;
  initial `win.hide()` after `app.run()` so a fresh loop starts hidden and
  only surfaces on the first real request.
- No close/dispose, no second producer, no handler/listener/timer leak; OS
  close still maps to cancel/deny fail-closed (no new approve path); hotkey
  semantics unchanged (`once`-only, focused window).

## Regression tests

- Updated `tests/unit/desktop/webview-show.test.ts` fake host with `hides`
  counter; 2 new tests:
  - settle hides + next request re-shows (fronts 1→2, hides 1→2);
  - cancel hides without broker resolution.
- Focused results (this session):
  - `webview-show` 12/12 PASS
  - `webview-approval` 18/18 PASS
  - `broker` 9/9 PASS
  - `legacy-producer` 10/10 PASS

## Gates (this session; focused only, no full `pnpm test` per instruction)

- `pnpm lint` clean, `pnpm format:check` clean, `pnpm typecheck` clean,
  `pnpm build` clean.
- `node dist/cli/index.js scan --ci` exit 0 (Security 100/100, Readiness 98;
  only pre-existing duplicate-historical-doc HIGH).
- `doctor` PASS, `task doctor` integrity OK, `git diff --check` clean.
- Broad verification left to GitHub CI per instruction.

## Manual acceptance (user-gated, NOT claimed)

- Windows global-npm Desktop, live read → approve → window auto-hides;
  second read → re-appears → deny; close/timeout → fail-closed, no approval.
- Record real GUI PASS only after the user runs the above on the built
  candidate; Linux/macOS native GUI never claimed from headless tests.
