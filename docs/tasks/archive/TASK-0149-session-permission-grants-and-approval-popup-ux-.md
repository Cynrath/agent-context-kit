---
id: "TASK-0149"
title: "Session permission grants and approval popup UX fix"
status: pending
schemaVersion: 2
dependencies:
  []
createdAt: "2026-12-09"
completedAt: null
---


## Purpose

Fix the real user-accepted regression: session/timed read consent does not
suppress repeated document/file approval popups, and the approval modal does
not center on the active monitor. Canonicalize permission categories
(read / file create-edit / document create-edit / search), bind every grant
to the live connection + canonical root + category + path scope + expiry in
one authoritative session store (no env-copy mutations), keep panel and
popup on the same grant state, and center the approval window on the real
foreground monitor work area (DPI-aware, verified WebViewJS API only).

Verified baseline (HEAD `b3b3e8f`, 2026-12-09):
`packages/local-tools/src/policy/core.ts` `readGrantKind` only accepts
`READ FILE`/`LIST DIRECTORY`; `authorize` offers session/timed/persistent
only for those two. `packages/local-tools/src/policy/files.ts`
`authorize-read` authorizes managed reads as `ACKIT READ` against
`core.root`, so the canonical read grant never matches document/batch
reads. `src/mcp/managed-documents.ts` `scopedEnv` and
`src/mcp/managed-fileops.ts` `coreFor` copy `env` per call, so a modal
`session/15m/1h/24h` decision written to the copy is lost on the next
call; panel grants (child env at connect) and modal grants diverge.
`packages/desktop/src/lifecycle.ts` keeps `readGrantUntil/Session` only in
resident memory; revoking there does not clear the live MCP child env, so
revocation is UI-only. `packages/desktop/src/webview-show.ts` production
host is 560x480 topmost/show/focus with no centering; verified WebViewJS
API (`js-bindings.d.ts` on this tree) exposes `getCurrentMonitor`,
`getAvailableMonitors`, `getMonitorFromPoint`, `getPrimaryMonitor`,
`getOuterSize`, `getPosition`, `setPosition(logical?)`, `center()`,
`scaleFactor()` — no work-area (taskbar-excluded) API, so centering must
use monitor full-size as honest approximation with documented limitation.

## Scope

- `packages/local-tools/src/policy/`: canonical grant categories
  (`read`, `file-write`, `doc-write`, `search`); per-action classification
  for `READ FILE`, `LIST DIRECTORY`, `ACKIT READ` aliases (single/batch/
  structured/document/list all map to `read`), `WRITE FILE` (+
  `write_file`/`edit_block` text aliases) map to `file-write`,
  `DOCUMENT WRITE` (+ gated xlsx/docx/pdf/pptx create/edit) map to
  `doc-write`, `SEARCH` (+ `start_search`) map to `search`. Read grant
  never authorizes write/search/command. New module
  `session-grants.ts`: single authoritative file store inside the live
  approval dir (`session-grants.json`, 0600, atomic write, corrupt/
  inaccessible fail-closed); entries bind `root + category + kind
  (session/timed) + grantedAt + expiresAt + scope`; only a verified
  broker/native decision or an explicit panel/tunnel opt-in creates
  entries; MCP args/file content/outer data never create entries. Every
  operation revalidates liveness, root membership, explicit deny/block,
  expiry, path identity, digest/TOCTOU, sensitive-path/content, size,
  policy/capability and revocation. Session entries die with the
  connection (approval dir removed); timed entries never leave the
  connection. Persistent read prefs keep current semantics (re-applied
  only on a fresh explicit connect). Panel revoke (live/all) and
  per-item remove delete store entries with immediate effect for both
  resident and MCP child. Redacted audit (`category/scope/grant-kind/
  decision/expiry/revoke/outcome`, no tokens/content).
- `packages/local-tools/src/policy/files.ts`: `authorize-read` authorizes
  each concrete path as canonical `READ FILE` (directory `get_file_info`
  as `LIST DIRECTORY`), preserving digest/TOCTOU double-check; no more
  `ACKIT READ`-vs-root mismatch.
- `src/mcp/managed-documents.ts`, `src/mcp/managed-fileops.ts`: stop
  per-call env-copy grant loss; open `LocalCore` against the shared
  approval-dir store (pass-through env + root, no grant duplication);
  keep all existing digest/TOCTOU/sensitive/size guards.
- `packages/desktop/src/lifecycle.ts` + `tunnel.ts`: grant visibility
  (`readGrantUntil/Session` + new file/doc/search grant snapshots) reads
  the authoritative store; `tunnelConnect` seeds explicit panel/tunnel
  opt-ins into the store (never from MCP); `tunnelDisconnect` closes the
  session dir (grants vanish); `revokeReadGrants`/`removeReadConsent`
  delete store entries (not just memory flags). No global auto-approve;
  `enableWrite/enableSearch` stay tool-accessibility switches only.
- Panel (`assets/panel/index.html`, `panel.js`, `settings-ui.ts`) and
  popup (`webview-approval.ts`, `native-approval.ts` choice contract):
  Overview/Permissions shows per-category explicit choice (default ask,
  session, 15m, 1h, 24h) for the safe category of the pending operation;
  popup shows Deny + Once + compact duration select for that category;
  keep existing read `persistent`/`block`; no new write/search
  persistent default. Panel and popup read/write the same canonical
  grant state. TR/EN strings via existing catalog + panel-local map
  (catalog stays neutral). One request = one popup + one chime; grant-
  covered calls make no extra sound/window.
- Popup placement (`webview-show.ts` + `webview-approval.ts` loop):
  center every new show on the real current/foreground monitor using
  verified API only (`getCurrentMonitor ?? getMonitorFromPoint(cursor)
  ?? getPrimaryMonitor ?? first available ?? center()` fallback);
  compute from monitor `position + (size - outerSize)/2` in logical px
  (outer size via `getOuterSize(true)`, tolerate null/failure);
  recompute on each show and on monitor change; never move the window
  while the user is deciding; negative coords/multi-scale/taskbar noted
  as honest limits (no work-area API in WebViewJS `0.6.0`); Wayland
  forced-placement limits reported, never faked; no new C# Add-Type,
  no second GUI engine. Keep topmost/focus/single-window/idle-hide/
  close-deny-timeout-fail-closed/hotkey.

## Out of scope

- ChatGPT settings/tunnel-client install/profile import/Office visual
  acceptance (TASK-0148); PDF arrow NUL extraction; unrelated engine
  refactors; command policy/hard-deny changes; protected-path set
  changes; `master` push/merge, tags, publish, releases, workflow
  dispatch; `git add .`; touching
  `ackit-acceptance-20261209/` outputs; full `pnpm test` (CI owns the
  broad matrix).

## Dependencies

- TASK-0147 (idle hide/re-show; behavior preserved, not reimplemented).
- TASK-0148 (active; this task does not change its files unless a shared
  grant seam requires it, then minimal + noted).
- ADR-0036 (permission boundary), ADR-0041 (WebViewJS single engine).

## Affected files / expected areas

- `packages/local-tools/src/policy/core.ts`
- `packages/local-tools/src/policy/files.ts`
- `packages/local-tools/src/policy/session-grants.ts` (new)
- `packages/local-tools/src/policy/settings.ts` (only if store needs it)
- `packages/local-tools/package.json` (only if export needs it)
- `src/mcp/managed-documents.ts`, `src/mcp/managed-fileops.ts`
- `packages/desktop/src/lifecycle.ts`, `packages/desktop/src/tunnel.ts`
- `packages/desktop/src/webview-show.ts`,
  `packages/desktop/src/webview-approval.ts`,
  `packages/desktop/src/native-approval.ts`
- `packages/desktop/src/settings-ui.ts`,
  `packages/desktop/assets/panel/index.html`,
  `packages/desktop/assets/panel/panel.js`,
  `packages/desktop/assets/locales/catalog.json` (only if keys missing)
- `tests/unit/local-tools/policy-*.test.ts` (new/extended),
  `tests/unit/desktop/webview-show.test.ts`,
  `tests/unit/desktop/webview-approval.test.ts`,
  `tests/unit/desktop/panel-grant.test.ts`,
  `tests/unit/desktop/lifecycle.test.ts`,
  `tests/unit/desktop/tunnel.test.ts`
- `docs/evidence/TASK-0149*` (redacted, no secrets/absolute user paths)

## Acceptance criteria

- [x] AC-001 Canonical categories: read aliases (single/batch/doc/list)
  share one read grant; file-write, doc-write, search each have their
  own session/timed grant; read grant never authorizes write/search/
  command; write/search capability switches alone never auto-approve;
  no new write/search persistent default; move/delete/command/vault/
  config/protected paths never covered by file/doc grants.
  Proof: slices 1–4 evidence (`TASK-0149-session-grants-centering`,
  `per-category-revoke`, `grant-isolation-matrix`, `bridge-persistence`
  summaries) + `docs/evidence/TASK-0149-user-acceptance-20261209.md`
  (user-observed 12/12 across the four categories, no cross-category
  leak: 2 reads, 2 file edits, 2 doc edits, 2 searches, 4 re-reads).
- [x] AC-002 Single authoritative store: modal session/timed decisions
  survive new `LocalCore`/env per call; panel pre-grants and modal
  grants converge on the same entries; stale/forged decisions, env-copy
  grants, MCP-arg/content grants all fail closed; corrupt/inaccessible
  store fails closed; concurrent/revoke/reconnect/timeout/restart/root-
  change behave safely; disconnect deletes session grants; timed grants
  never cross connections; persistent read prefs re-apply only on fresh
  explicit connect.
  Proof: isolation-matrix slice (timed expiry, root + connection
  isolation, fail-closed store) + bridge-persistence slice (one grant
  across 6 fresh cores) + live-grants slice (expiry + disconnect/
  reconnect + race) + user report (durations applied live, old grant
  not applied, no popup/sound on covered calls).
- [x] AC-003 Panel/popup parity + audit: Overview/Permissions shows
  per-category choice + remaining time; popup offers Deny/Once/compact
  durations for the relevant safe category only; panel revoke (single +
  all) takes effect immediately in MCP; audit lines carry
  category/scope/grant-kind/decision/expiry/revoke/outcome with no
  tokens/content; existing `persistent`/`block` preserved.
  Proof: slice 2 (per-row + revoke-all, immediate effect) + slice 5
  (four draft selects, draft-vs-effective line, snapshot never
  overwrites drafts) + user report (panel-applied session grants
  enforced without reconnect).
- [ ] AC-004 Popup placement: each new approval centers on the active/
  foreground monitor (verified API chain, DPI-aware logical coords);
  no jump while deciding; single window/single chime/idle-hide/close-
  deny-timeout/hotkey preserved; no extra window/sound for grant-
  covered calls; Wayland limits honestly reported; no new runtime C#.
- [x] AC-005 Gates: focused + affected suites green, `lint`/
  `format:check`/`typecheck`/`build` clean, `scan --ci` no new HIGH vs
  baseline (pre-existing ACKIT003 stays open and reported), `doctor`/
  `task doctor` PASS, `git diff --check` clean; one real-tarball
  `smoke:package` PASS (single kept candidate + SHA256 reported);
  no weakened gates, no invented APIs.
  Proof (this round, final tree): `lint` 0 (1 pre-existing warning),
  `format:check` 0, `typecheck` 0, `build` 0, `scan --ci` exit 0
  (Security 100/100), `doctor`/`task doctor` PASS, `diff --check`
  clean, `pnpm run smoke:package` PASS (v0.5.5); kept candidate
  `ackit-candidate-20261209-144845/cynrath-agent-context-kit-0.5.5.tgz`
  SHA256 `1E6C7BDD…BD539`. Full `pnpm test` matrix left to exact-head
  CI (reported honestly).
- [ ] AC-006 Real-user acceptance stays user-gated (not claimed here):
  read approval, single chime, Ctrl+Alt+Enter from another window,
  auto-hide after last request, deny path, 18/18 real MCP doc create/
  edit/re-read, Office visual sign-off. Positioning math + API contract
  are focused-tested; real-monitor centering PASS needs the user's
  direct observation.

## Test steps

1. Focused: new/updated `policy` session-grant + canonical-category
   tests (read aliases, write/doc/search isolation, env-copy loss,
   stale/forged, expiry, revoke, disconnect, scope/root isolation,
   protected/digest/TOCTOU regressions); `managed` bridge tests with
   separate calls + new core/env; `panel-grant` per-category snapshot
   + revoke; `webview-show/approval` centering math + fallback +
   no-move-while-deciding; `lifecycle/tunnel` grant snapshot/revoke
   sync; `broker/legacy-producer/native-approval` regressions.
2. `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`,
   `node dist/cli/index.js scan --ci`, `doctor`, `task doctor`,
   `git diff --check`.
3. Single `pnpm run smoke:package` (real tarball, SHA kept, SHA256
   recorded); no full `pnpm test` (CI owns broad matrix).
4. Manual (user-gated, not claimed): global-npm Desktop, live read →
   session grant → consecutive text/doc/batch/list with no popup; modal
   session/timed → new core/env calls; 6-file create/edit/re-read;
   out-of-scope op → popup/deny; deny/expiry/block/revoke/disconnect/
   reconnect; multi-monitor centering observation.

## Security considerations

- Broker nonce/expiry/choice revalidation stays authoritative; session
  store is an optimization, never a second authority. Only verified
  user decisions seed grants. Fail closed on every doubt. No secret/
  path/token/content in logs/evidence/snapshots. Existing command
  policy, hard-deny, sensitive-content, symlink/nlink, size, digest
  and capability gates unchanged and re-tested.

## Risks

- File-store races across concurrent MCP calls → atomic write + lock
  + revalidation after decision; bounded retries, fail closed.
- Approval-dir lifetime vs grant visibility → store lives inside the
  owned session dir; disconnect removes it; missing dir = no grant.
- Panel/popup string drift → single choice contract + catalog/panel
  map tests; TR/EN verified, other locales fallback.
- Monitor API nulls/headless → guarded fallback to `center()` then
  show-only; never throw presentation into approval.

## Rollback plan

Focused `git revert` of TASK-0149 commits (newest-first); disposable
test state removed; no user state/vault/profile auto-delete; kept
tarball candidate untouched by revert.

## Completion notes

- Slice 1 (2026-12-09, base `b3b3e8f`, commit `9723d5b`): authoritative
  session-grant store + canonical categories in policy core/files,
  resident seed/revoke/panel merge, popup centering on verified WebViewJS
  API. Focused 54/54 + affected 60/60 PASS; gates clean; `scan --ci`
  only pre-existing HIGH `ACKIT003`. Evidence:
  `docs/evidence/TASK-0149-session-grants-centering-slice-summary.md`.
- Correction (slice 2, no history rewrite): slice-1 evidence wrongly
  listed `artifacts/release-0.5.5/*.tgz` + SHA256 as the smoke candidate.
  Those are November published-release artifacts, untouched. `smoke:package`
  packs to an ephemeral script-cleaned temp dir and keeps no candidate;
  smoke PASS is reported without a kept-candidate hash.
- Slice 2 (2026-12-09, base `9723d5b` + working tree): per-category live
  grant state (`file/doc/search` + read) in `DesktopUiState`/memory/
  snapshot/status, `revoke-grant {category}` + `revoke-all-grants`
  controller ops + panel actions, Overview live rows with per-row revoke
  + revoke-all button, `revokeReadGrants` narrowed to read-only.
  Focused 59/59 + affected 65/65 PASS; `lint`/`format:check`/`typecheck`/
  `build` clean; `scan --ci` only pre-existing HIGH; `doctor`/`task
  doctor` PASS; `git diff --check` clean; `smoke:package` PASS
  (ephemeral, no kept candidate). Evidence:
  `docs/evidence/TASK-0149-per-category-revoke-slice-summary.md`.
- Task stays pending: full real-MCP verification matrix + real-user
  acceptance (incl. visual monitor centering) remain. No false
  completion claimed.
- Slice 3 (2026-12-09, base `a9ed259` + working tree, tests only):
  isolation matrix added (`session-grants` 4→6: timed expiry, search≠write,
  move/create grant-free choices, root + connection isolation). Focused
  61/61 + affected 65/65 PASS; gates clean; `scan --ci` only pre-existing
  HIGH; `smoke:package` PASS (ephemeral). Evidence:
  `docs/evidence/TASK-0149-grant-isolation-matrix-slice-summary.md`.
- Slice 4 (2026-12-09, base `3b7dbd4` + working tree, tests only): bridge
  persistence proof (`session-grants` 6→7: one modal file-write grant
  covers 6 create/edit/re-read cycles across fresh cores/env copies).
  Focused 62/62 + affected 65/65 PASS; gates clean; `scan --ci` only
  pre-existing HIGH; `smoke:package` PASS (ephemeral). Evidence:
  `docs/evidence/TASK-0149-bridge-persistence-slice-summary.md`.
- Slice 5 (2026-12-09, base `0fc2d9f` + working tree): open-connection
  live grants without restart (`set-grant` op + `setLiveGrant`,
  generation/capability/policy/root gates, store-authoritative; panel
  four draft selects + Apply, draft-vs-effective line, snapshot never
  overwrites drafts, TR/EN/DE strings). Focused 16/16 + affected 86/86
  PASS; gates clean; `scan --ci` only pre-existing HIGH `ACKIT003`;
  `smoke:package` PASS (ephemeral). Evidence:
  `docs/evidence/TASK-0149-live-grants-slice-summary.md`. Task stays
  pending: real-user acceptance still user-gated.
- Round-06 (2026-12-09, HEAD `538977c` + working tree): AC-001/002/003
  ticked on the evidence above (no re-test: this round changed only
  `webview-approval.ts` reporter gating, `pdf.ts` glyph coverage, and
  unrelated scanner/egress/smoke files — grant/policy/store/panel paths
  byte-identical, verified via `git diff --stat`). AC-004 stays open:
  centering math + fallback focused-tested, but real-monitor centering
  needs the user's direct observation. AC-005 stays open until the final
  consolidated gates + single kept-candidate `smoke:package` on the
  closing HEAD. AC-006 stays user-gated. Evidence:
  `docs/evidence/TASK-0149-user-acceptance-20261209.md`.

## Archive closure (2026-12-22)

Maintainer-directed archive after check: this task was unfinished at archive time (see criteria above). Archived uncompleted to empty docs/tasks/active/ per maintainer instruction; record preserved verbatim. Reopen by moving back to active/ when resuming.

