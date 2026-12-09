# TASK-0149 — user-reported live acceptance (2026-12-09, day precision)

Source: user report + live MCP tool results from 2026-12-09 (as relayed in
the session prompt). Recorded here as user-reported acceptance, not as an
independently reproduced agent observation. Candidate scope: the `a3b54c8`
slice-5 working tree (ahead of origin `0fc2d9f`); do not copy this PASS to a
new commit automatically — unaffected behaviors are not re-tested, changed
behaviors need fresh evidence.

## Reported live grants matrix (12/12 PASS, user-observed)

With the tunnel open, the user applied session grants per category from the
panel and observed live enforcement without reconnect:

- 2 reads, 2 file edits, 2 document edits, 2 searches, 4 re-reads = 12/12
  PASS (all covered calls succeeded under grant; no repeated approval).
- The user explicitly confirmed **no popup and no sound** arrived for any of
  the 12 covered calls.
- Grant-duration changes applied live while the connection stayed open
  (observed).

## Approval popup (reported)

- Earlier slice: single chime, one real approval popup, one-time approval
  via Ctrl+Alt+Enter while another window was focused, then auto-hide.
- A Ret (deny) request returned `APPROVAL_DENIED` over live MCP and no
  content was returned.

## Explicitly NOT confirmed (stay open)

- Real modal centering on the active/foreground monitor, DPI / multi-monitor
  geometry, work-area (taskbar) handling.
- Timed-grant expiry firing live, live revoke effect, reconnect/stop grant
  cleanup, cross-category leak absence, scope-change behavior, store
  corruption fail-closed.
- `X`/timeout/close-deny paths and Wayland / non-Windows placement.
- No fake OS/GUI PASS is recorded; Windows/macOS/Linux differences stay
  unverified where not observed.

## Handling

- Usable as supporting evidence in TASK-0149 (and related tasks) for the
  covered 12/12 live-grant behavior only.
- Centering, expiry, live revoke, reconnect cleanup, and any OS/GUI-specific
  criteria close only on their own real proof — not on this note.
