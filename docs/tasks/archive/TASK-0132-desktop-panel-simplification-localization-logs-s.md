---
id: "TASK-0132"
title: "Desktop panel simplification localization logs stabilization"
status: pending
schemaVersion: 2
dependencies:
  - "TASK-0122"
  - "TASK-0123"
  - "TASK-0125"
  - "TASK-0130"
createdAt: "2026-12-01"
completedAt: null
---

## Purpose

Consolidate the current browser management panel (`packages/desktop/assets/panel/*` + `web-panel.ts`/`settings-ui.ts`/`locale.ts`/`ui-prefs.ts`/`workspace-prefs.ts`/`tunnel-profile.ts`/`approval-sound.ts`/`native-approval.ts`/`lifecycle.ts`/`broker.ts`/`resident-log.ts` + shared updater store) into the simple, safe, fully localized user experience requested 2026-12-01: transient toast, single connect flow with honest process-vs-live distinction, guarded credential delete, single workspace list with first-root default, real log/audit view/clear, local MP3/WAV upload + URL + preview with single-popup/single-chime guarantee, correct TR/EN/DE strings + localized durations + 12/24h preference, and panel updater integration on the shared store. No new design system, framework, second app, CDN, or runtime FFmpeg. Existing security boundaries (loopback auth, vault, permission engine, updater quiescence) preserved. Prior live MCP evidence stays historical; child-PID-running is never reported as live-connected.

## Scope

- Panel IA: Overview, Workspaces, Permissions, Pending approvals, Audit log, Logs, Settings (Appearance+language, Notification sound, Updates, Startup/maintenance). Remove duplicate Start/Connect buttons, card-in-card, technical profile strings from first view; advanced detail behind explicit disclosure. Settings keeps Startup/Updates; dangerous maintenance (restart/quit) secondary.
- Toast: transient bottom-right, success/info ~3s, warning ~5s, error persistent + close + Logs link; `role=status`/`aria-live`, keyboard dismiss, `prefers-reduced-motion`; cleared on tab switch; no re-show on poll/render; autosave coalesced; failure never shows success; dirty/loading/disabled + retry.
- Overview single action: Connect/Disconnect only; resident readiness ensured safely inside flow, never double-started; broker-stop vs tunnel-disconnect semantics preserved; restart/quit moved to Settings maintenance or tray, never primary. Shows connection state, pending count, short version from shared updater store (SemVer+SHA distinct in development). Update check/apply/rollback only in Settings. Honest `process running + connection unverified` when no supported roundtrip signal; no new hosted probe.
- Credential delete: secondary dangerous action only when stored; accessible modal (scope, reconnect need, remote-not-revoked, workspace/permission files untouched); requires disconnected state; second factor is typed locale phrase from same catalog (TR `ANAHTARI SİL`, EN `DELETE KEY`, DE `SCHLÜSSEL LÖSCHEN`, other locales real translations, Unicode-normalized exact match, button disabled until match, Enter/backdrop/Esc cancel); server-side single-use short-lived challenge bound to session/process + exact phrase + action + vault identity; rejects replay/expired/wrong-lang/wrong-action/stale-vault/active-tunnel/invalid-origin; deletes only owned vault file via vault API; success verified before toast; no secret in logs/DOM. Disposable-vault tests only; live UI only modal open/close/disabled.
- Workspaces single list: ordered authorized roots, add (native picker), remove, up/down reorder, first valid root = start directory (`Başlangıç dizini` badge, no second default setting). Remove separate default-CWD form/selector; read-compatible migration of old `defaultCwd`/`recentCwds` (obsolete, never auto-add subdir as new root, order preserved, case/junction canonicalization, no sort/dedupe reordering, idempotent, stale-patch safe); empty list blocks connect with visible error (no home/system fallback); invalid first root shown, never silently widened; reorder never moves live session root; active-root removal follows revocation/fail-closed + explicit warning/disconnect. Shared resolver single default; CLI `--cwd` contracts intact.
- Logs vs Audit: `Logs` = resident/desktop/updater/tunnel/native/MCP lifecycle + errors (level+source tagged); `Audit` = permission/approval outcomes + scope changes; pending approvals stay separate. UTC ISO stored, locale-timezone displayed; severity/source/event/outcome/date-range search + filters + pagination (100/page, bounded tail, incremental, follow toggle, manual refresh); visible-tab-only polling with cleanup; no full-file per poll; no DOM blowup; redacted details, textContent only, corrupt-line safe; retention/rotation bounded, same lock as clear; fail-closed on I/O errors.
- Clear: per-source `Kayıtları temizle` (dangerous secondary), modal with scope + irreversibility + audit-evidence warning; typed confirmation for audit/all (`KAYITLARI TEMİZLE`/`CLEAR RECORDS`/`PROTOKOLLE LÖSCHEN` + others from catalog); backend challenge+scope like credential delete; enum-only owned sources, server-resolved paths, symlink/junction/hardlink/root-escape + file-identity checks; atomic truncate/rotation coordinated with writers; no archive-hidden-copy; never deletes pending decisions/vault/permissions/tasks/evidence/backups/updater journal; no `git clean`/`rm -rf`; minimal `last-cleared time/scope/result` metadata only; cursor reset + disk/restart re-verify; only selected source (all-sources needs extra confirm). Disposable-state tests only.
- Sound: presets (default/soft/single/off) + `Özel ses dosyası`; file picker upload (MP3+WAV mandatory, M4A/AAC/OGG/FLAC only if safe local decode proven, else explicit reject, no extension spoofing), URL import keeps existing HTTPS guards; decode via existing native helper or verified Windows codec offline (no FFmpeg download, no third-party binary, no shell, no cloud); new dep needs license/size/packaging/offline/security note in ADR; fail-closed. Upload: authed loopback, explicit action, ≤2 MiB compressed in, PCM ≤512 KiB, ≤5 s, signature+decoder+CPU/time/memory bounds, basename-only display, no server-side path open, no playlist/video/remote-ref/malformed/oversize/polyglot; atomic normalized WAV cache, failed import keeps old sound/prefs. URL: same decoder path, only on explicit Import click (never on popup/startup/poll), keep exact adapter egress exception. Preview: single play on click, no overlap, no approval side-effects; native: one popup + one chime per broker request, `Ctrl+Alt+Enter` only for visible valid request, no double-present (legacy bridge awaits resident result), hotkey-failure state + retry; tray/popup follow panel theme/lang/sound.
- i18n/datetime: remove `Otomatik ürün kontrolü`; use `Otomatik güncelleme kontrolü` (check-only) vs `Otomatik güncelleme` (check+apply) per real updater contract; never merge check/apply/restart into one misleading toggle. Single semantic-key source from existing catalog; consolidate `data-t`/JS-dict/native duplicates minimally; full TR/EN/DE (+ catalog others) coverage incl. toasts/dialogs/modals/aria/placeholders/severities/updater/log-sound-confirmation/tray/popup/help; no untranslated `Ayarlar kaydedildi` in EN; locale switch applies to open forms + next native windows without losing prefs; `System` fallback controlled. Durations localized (`1 saat`/`1 hour`/`1 Stunde` etc., no `1h` in UI; stored numeric hours unchanged; `Intl.NumberFormat`/`PluralRules`). Date/time pref: System/language-default + 12h + 24h (localized labels; TR/DE default 24h, EN follows real locale e.g. en-US 12h/en-GB 24h, no collapsing `en` losing region); `Intl.DateTimeFormat` + locale + local tz + hourCycle; UTC stored, no hardcoded tz, no locale-string parsing for math; DST/midnight/noon fixtures.
- Updater integration: reuse TASK-0127..0131 engine/store/controller; Stable/Preview/Development + branch SHA, check/apply/rollback, opt-in, interval, auto-restart, status/error/version preserved; single Check, conditional Update+restart, conditional Rollback with disabled reasons; no duplicate overview button; source-checkout never self-overwrites (owned clone/staging or honest unsupported); no stable-asset fabrication; restart reopens panel session only with prior consent + valid credential/scope; no secrets in URLs/logs; native prepare stays maintenance-only.
- Docs/evidence/tasks: update TASK-0132 notes + related TASK-0122/0123/0125/0126/0130/0131 links, ADR addendum if new sound/log/clear contract decisions, README/usage/localization docs, redacted evidence; no machine paths/usernames/secrets/private state in tracked files.

## Out of scope

- No new design system/framework/second management app; no framework rewrite; no external font/CDN/asset.
- No master merge/push, tag/release/publish, workflow dispatch, deploy, force-push, rebase, history rewrite, old-repo deletion (NO-GO without separate explicit authorization).
- No silent permission widening; no auto-approve; no auto credential persist; no live-user-state mutation in tests (disposable fixtures only); no real credential delete / real log wipe / real root grant revoke / real release apply in verification.
- No new PPTX engine (unsupported stays explicit); no MCP-exposed updater; no broad offline-egress allowlist; no third-party transcoder binary.
- No global/legacy .NET ackit for validation; repo-built CLI only.

## Dependencies

- "TASK-0122" (native panel readability baseline; browser slice preserves tray/form/approval coherence)
- "TASK-0123" (workspace authorization semantics; first-root model builds on it)
- "TASK-0125" (tunnel lifecycle/credential/profile; single-connect + guarded delete build on it)
- "TASK-0130" (updater CLI/panel/scheduler wiring; Settings Updates reuses it)

## Affected files / expected areas

- `packages/desktop/assets/panel/{index.html,panel.css,panel.js}` (IA, toast, single-connect, workspace list, logs/audit views, sound upload/preview, duration/datetime rendering, update cards)
- `packages/desktop/src/{web-panel.ts,settings-ui.ts,locale.ts,ui-prefs.ts,workspace-prefs.ts,tunnel-profile.ts,approval-sound.ts,native-approval.ts,lifecycle.ts,broker.ts,resident-log.ts,vault.ts,update-state.ts,product-update/*}` (typed actions, challenges, resolvers, stores, scheduler handoff)
- `packages/desktop/assets/locales/catalog.json` (semantic keys, confirmation phrases, durations, sound/updater/log strings TR/EN/DE + others)
- `packages/desktop/native/Approval.cs`, `packages/desktop/src/autostart.ts` (theme/lang/sound/hotkey follow, single popup)
- `tests/unit/desktop/*`, `tests/integration/**/*panel*|*workspace*|*sound*|*locale*|*log*|*update*` (focused + regression)
- `docs/decisions/ADR-0039*` addendum (only if sound/log/clear/updater-UX decisions need recording)
- `packages/desktop/README.md`, `docs/reference/update-channels.md`, localization/usage docs
- `docs/evidence/TASK-0132*` (redacted runtime/browser evidence, counts, HEAD)

## Implementation checklist

- [~] Phase 0 — baseline + plan commit: HEAD/diff/tasks/ADR/gates measured, TASK-0132 fully planned, `task doctor` clean, plan committed before implementation; ui-prefs Pick<> local fix preserved (not re-applied blindly); untracked `examples/mcp-live-created.txt` untouched
- [ ] Phase 1 — panel simplification + toast + i18n/datetime + first-root model; focused tests
- [ ] Phase 2 — credential guarded delete + log/audit view/clear backend + UI; focused security/contract/browser tests
- [ ] Phase 3 — sound upload/URL/preview + native single-popup/hotkey; focused platform/security/fixture tests
- [ ] Phase 4 — updater panel integration + prior failure root-causes (TS2322 + 5 FAIL + smoke blocks); affected full suite + final gates; single live Windows/panel acceptance bundle

## Acceptance criteria

- [ ] AC-01 Toast transient, tab-cleared, no poll repeats, no false success; keyboard + reduced-motion + responsive verified
- [ ] AC-02 Single connect flow; no duplicate lifecycle buttons; process-vs-live distinction honest; pending/updater guards kept
- [ ] AC-03 Guarded credential delete (typed locale phrase + server challenge); wrong/expired/replay/direct/active-tunnel rejected; disposable-vault true delete; real credential intact
- [ ] AC-04 Single root list, first-root default, persistence/reorder/migration/revocation/empty-list/cross-root tests green; no widening
- [ ] AC-05 Logs + Audit live with search/filter/detail/pagination/rotation/redaction green; errors/warnings/approvals sourced
- [ ] AC-06 Clear truly deletes owned history (confirm + path/link/concurrency + restart + new-write tests green); audit metadata only; other state intact
- [ ] AC-07 Local MP3/WAV upload + HTTPS URL + preset + mute + persistence + offline playback; corrupt/oversize/timeout/failed-replace tests; one request = one popup + one chime; no non-URL egress
- [ ] AC-08 Full locale coverage + localized durations + locale date/time + 12/24 pref; dark/light/DPI/responsive + a11y browser checks
- [ ] AC-09 Updater channels/opt-in/idle/check/apply/rollback/restart contract intact via shared store; CLI/Desktop/MCP version coherence + fixture/packaged smoke green; no real publish
- [ ] AC-10 Prior build/CI/test debts root-caused or declared external; docs/evidence/ADR/README/usage current; exact-head verifications honest; no retirement GO without native/connector acceptance

## Test steps

1. Baseline: `git status --short --branch`, `git diff`, `git diff --cached`, `git log -8 --oneline`, remote redacted, `package.json` version, `node dist/cli/index.js --version/doctor/task doctor`, `examples/mcp-live-created.txt` untracked check; `pnpm typecheck` + focused desktop suites to recapture TS2322 + 5 FAIL on current HEAD.
2. Phase 1: panel DOM/browser tests (toast timing/clear/coalesce/keyboard; single-connect buttons; first-root reorder/migration/empty/revoke/stale-patch); locale catalog tests (no missing keys, durations, 12/24, DST/midnight/noon, tr-TR/en-US/en-GB/de-DE).
3. Phase 2: challenge tests (wrong/expired/replay/wrong-lang/wrong-action/stale-vault/active-tunnel/invalid-origin; token never logged); vault delete (disposable true delete, other DPAPI entries intact); logs tests (seeded search/filter/pagination, 10k bounded read, corrupt line, path/link attacks, clear+restart+new-write, other-source intact).
4. Phase 3: sound fixtures (real tiny synthetic MP3/WAV decode + header/readback + playback path on Windows; bad/oversize/fake/no-decoder/timeout/invalid-URL/failed-replace/mute/custom/persist/restart/panel-closed; one-request-one-popup-one-chime, no approval side-effects).
5. Phase 4: updater contract (channels/opt-in/idle/check/apply/rollback/restart, shared store, CLI JSON/redaction/exit codes, panel durable-state/concurrency, scheduler persist/defer/off/backoff/cancel/consent, quiescence/handoff); full affected suite + `lint/format/typecheck/build/test/smoke:cli/smoke:action/smoke:package/egress/hygiene/config-check/doctor/task-doctor/skills/instructions/scan --ci/diff-check/status`; single consolidated live Windows/panel run (version+SHA, git status/read, one native ask/deny, sound/hotkey, theme/lang follow).

## Security considerations

- Loopback-only authed panel (exact Host/Origin, capability session, CSP, typed allowlist); no MCP updater/sound/log tools; no arbitrary paths/commands.
- Typed-phrase + single-use challenge for credential delete and audit/all clear; tokens never logged; owned-files-only deletes; symlink/junction/hardlink/root-escape + file-identity enforced; writers vs clear coordinated; fail-closed on I/O.
- Secrets (keys, tokens, env, auth headers, clipboard, file contents, full argv/diff, URL creds/query) never in logs/snapshots/DOM/evidence/exports; redacted IDs/relative paths only.
- Permission engine unchanged (no auto-allow, no widening); tunnel restore needs explicit reconnect consent; approvals never reused across restart; no ambient egress except explicit updater-check/sound-import adapters.

## Risks

- Scope breadth tempts parallel `[~]` items or uncommitted plan → enforce single `[~]`, plan-commit-first, focused slices.
- Live-gated steps (native popup, real tunnel, connector) blocked without user session → record as `[!]`/NO-GO, never mock-PASS; batch live actions into one acceptance run.
- Sound decode platform gaps → fail-closed explicit error, no format lie; ADR documents any new dep.
- Full-suite flakiness masking regressions → one consolidated final run + affected-only reruns, durations recorded.

## Rollback plan

- Focused `git revert` newest-first of TASK-0132 commits only; related TASK-0122/0123/0125/0130/0131 untouched; disposable fixture/state dirs removed; `task doctor` + `git status --short --branch` clean; master/remote/tag/release refs untouched; no user-state restore needed (tests never mutate real state).

## Completion notes

- Round-01 baseline (2026-12-01, Windows, Node 26.13.1): HEAD `930b072` (plan commit on `feat/unified-local-toolkit`, remote `ca01d1a` ahead 1); `package.json` 0.5.5; `task doctor` OK; `doctor` OK; untracked `examples/mcp-live-created.txt` preserved untouched; live tunnel child running, child-PID never reported as live-connected.
- TS2322 root cause (recaptured, not pre-existing dismissal): `tests/unit/desktop/product-update-panel.test.ts` + `product-update-scheduler.test.ts` fakes drifted from `ProductStatus`/`CheckResult`/`ProductCandidate`/`ProductUpdateState` (missing `version:1`, `draft/prerelease/os/arch`, full `ObservedRelease`, `setChannel`/`setAuto` returning void). Fixed by aligning fakes to real controller/store types, no gate weakening. `pnpm typecheck` PASS (exit 0), `pnpm build` PASS (exit 0), focused `product-update-panel 6/6 + scheduler 5/5` PASS.
- `packages/desktop/src/ui-prefs.ts` `Pick<UiPrefs,"approvalSound">` local fix verified correct and preserved in working tree (no blind re-apply).
- Phase-1 combined (toast + single-connect + first-root + i18n/datetime) implemented via team tasks task-1/2/3, all completed. Tree: `index.html` (toast region, no default-CWD card, maintenance section, time-format select), `panel.css` (toast + responsive + reduced-motion), `panel.js` (toast manager, honest process labels, ordered workspaces + reorder, localized durations via `renderIntervalOptions`, `fmtTime`, `timeFormat` localStorage), `web-panel.ts` (contract comment + template-literal lint fix, no behavior change), `locale.ts` (region-preserving `detectSystemLocale`/`resolveDateTimeLocale`/`resolveHourCycle`, `formatHours/Minutes/Seconds`, `formatBytes`, `formatTimestamp`), `catalog.json` (184→280 keys/language, check-only vs check+apply labels, durations, 12/24h, typed confirmations, no tunnel/chatgpt/openai substrings), `ui-prefs.ts` (optional `timeFormat`, backward-compatible), `workspace-prefs.ts` (`resolveStartDirectory`, order-preserving dedupe, legacy reader), `settings-ui.ts` (`startDir` snapshot, order-preserving save, `categories:`/`rules:` field-prefixed early validation fixing the 19/20 failure, tunnel-profile compat).
- Root causes fixed this round (not dismissed): (a) TS2322 fakes (above); (b) workspace-settings 19/20 `settings: INVALID_ARGUMENT` — early categories/rules validation returned generic `settings:` prefix, test expects `/categories/i`. Split into field-specific `rules:`/`categories:` early returns, no mutation on failure. Now `workspace-settings 20/20`, `settings-ui 30/30`, `panel-toast 11/11` → 61/61 joint PASS; `locale 9/9`, `ui-prefs 7/7`, `web-panel 1/1`, `product-update-panel 6/6` also green. `pnpm typecheck` PASS, `pnpm build` PASS, `git diff --check` clean. Touched-file `biome check/format` clean (manual template-literal fixes in `panel.js`/`web-panel.ts`).
- Lint debt honestly recorded: full `pnpm lint` still red on HEAD and tree (21 hits incl. untouched `folder-picker.ts`, `native-approval.ts`, `src/mcp/workspace.ts`, CSS `!important` for `[hidden]`/reduced-motion kept intentionally for a11y, `noDescendingSpecificity`). Not introduced by this slice; full-lint green deferred to final stabilization with evidence, no gate weakened (no suppressions).
- Phase-2 combined (task-4 guarded credential delete + task-5 logs/audit view + real clear) implemented, verified, ready to commit. `vault.ts` (+25 `sealedIdentity`, no secret touch); `lifecycle.ts` (credential challenge block + logs/audit block kept separate: `forget-credential-challenge`/`forget-credential` guarded, `logs-read`/`audit-read`/`logs-clear-challenge`/`logs-clear` + `lastCleared` snapshot); `resident-log.ts` (+758 bounded reads, `withLogLock`, single-use 120s challenges, enum-only `clearLogs` + `logs-cleared.json` metadata); `broker.ts` (+163 shared audit lock, `parseAuditLine`/`readAuditEntries` redacted); panel (credential modal + Logs page + restructured Audit: filters, 100/page, follow toggle, manual refresh, visible-tab-only polling, textContent-only, typed confirmations, cursor reset). Tests disposable-only: new `credential-delete 10/10`, `logs-audit 13/13`, `panel-logs 8/8`; regressions `resident-log 3/3`, `broker 6/6`, `panel-toast 11/11`, `lifecycle 25/25`, `settings-ui 30/30 + workspace-settings 20/20 = 50/50` PASS. `pnpm typecheck` PASS, `git diff --check` clean. Root `audit-read from/to` TS2322 (agent-5 in-progress code) fixed in-slice; no task-4 files touched by fix. Live-UI scope respected (modal open/close/disabled only, no real vault wipe).
- Phase-2 committed as `405aa54` (11 files, +3413/-16). Tree HEAD now equals origin at `405aa54` (auto-synced); working tree holds Phase-3 only.
- Phase-3 combined (task-6 sound + task-7 native) implemented, verified, ready to commit. Sound: shared `validateAndNormalize` (WAV structural + MP3 bundled WASM mpg123, ≤2MiB in/≤512KiB PCM/≤5s, others rejected by signature); `upload-sound` (basename+base64, explicit only) + `preview-sound` (one-shot bytes, mute→none, invalid→unavailable, no broker touch); panel file picker (`accept .wav,.mp3`, client pre-check) + URL row + single-`Audio` preview (no overlap, mute-no-fetch, explicit-click-only URL); cache `{url|fileName, wave}` backward-compatible, failed import keeps old cache+prefs; `web-panel.ts` `MAX_BODY` 64KiB→4MiB justified (base64 ≈2.8MiB over authed loopback, handlers re-validate). Native: `onHotkey(id,ready)` scoped forwarding, stale-event drop, one `show()` per broker id (distinct ids never deduped), one chime per shown window, `Ctrl+Alt+Enter` gated to visible+valid+correct; legacy bridge already awaits nonce-validated result + cancels on stop (verified read-only). Dep: `@audio/decode-mp3@1.3.1` intentional (+36 lock lines); ADR-0040 `docs/decisions/ADR-0040-desktop-sound-import.md` records MIT license ×3, ~343KiB store (WASM core ~79KiB), bundled-only dynamic import on MP3 path, egress PASS, THIRD-PARTY-NOTICES updated; no framework/CDN/runtime-download. Tests (no real internet/audio): `approval-sound 15/15 + panel-sound 8/8 + native-single-popup 8/8 + native-approval 4 (1 skip, live visible-popup passed)` → 34+1skip PASS; `typecheck`/`build` PASS, `diff --check` clean, `check-offline-egress` PASS, `task doctor` OK. Live Windows (agent-7): `prepare` exit 0, `--validate`/`--theme Dark --validate`/`--validate-shown` exit 0 (`deny` + `NATIVE_SHOWN` + `NATIVE_HOTKEY_READY`).
- Phase-3 committed as `1e74274` (15 files, +1848/-56).
- Phase-4 (task-8 updater/prefs closure) implemented, verified, ready to commit. `timeFormat` now server-persisted (`settings-ui` snapshot/result + `lifecycle` allowlist, mirroring `approvalSound`; panel prefers `state.timeFormat`, localStorage fallback cache, optimistic render + `patch()` toast + re-sync on reject). Index re-exports new locale helpers + `TimeFormat`. Updater verified: overview has no updater buttons; Settings single Check/Apply-restart/conditional-Rollback via shared store/controller with disabled reasons. Tests: new `locale-time 10/10` (catalog incl `Settings saved.`, check-only vs check+apply, durations no-`1h`, region/hourCycle, DST/midnight/noon tr-TR/en-US/en-GB/de-DE) + `ui-prefs 9/9` (+2 timeFormat) + `settings-ui 32/32` (+2) + `locale 9/9`; neighbors `workspace-settings 20/20`, `product-update-panel 6/6`, `scheduler 5/5`, `panel-toast 11/11`, `lifecycle 25/25`, `web-panel 1/1` green. `typecheck` PASS, `diff --check` clean, touched-file biome clean (panel.js hits pre-existing untouched lines).
- Phase-4 committed as `8391351` (8 files, +349/-13).
- Final hardening batch (this round): 4 safe lint fixes in own code
  (`web-panel.ts` issue-URL template, `panel.js` optional-chain ×3) +
  `biome format` on `panel.js` (both files now `biome check` clean) +
  `packages/desktop/README.md` usage (workspaces first-root, guarded
  forget with typed phrase, transient toasts, single-connect overview,
  sound upload/URL + one-popup-one-chime, logs/audit + clear, time
  format, spelled-out intervals) + evidence `docs/evidence/
  TASK-0132-final-gates.md`. Re-covered by focused re-runs
  (panel suites 28/28, `panel-sound`+`panel-logs` 16/16).
- Full gates: `pnpm test` 1190 passed / 3 failed / 5 skipped (180 files;
  all 3 map to documented pre-existing items — managed-broker decline
  60s timeout with identical pristine signature, full-load tarball/
  consumer slots green in isolation via `pnpm test` lifecycle,
  pre-existing BEL in untouched TASK-0125 doc). `typecheck`/`build`
  PASS, `diff --check` clean, egress PASS, `smoke:cli`/`smoke:package`
  (`0.5.5` isolated consumer)/`smoke:action` PASS, `config check`/
  `doctor`/`task doctor`/`skills validate` green, `scan --ci` 98/100
  PASS (Security 100/100; one HIGH = pre-existing duplicate historical
  doc). `pnpm lint` 16 errors (was 21; all remaining are pre-existing
  untouched lines or intentional a11y `!important`; no suppressions).
- Remaining: single live Windows/panel acceptance run (checklist in
  evidence file). GO/NO-GO: NO-GO (live/native acceptance outstanding;
  no retirement GO). No master/tag/release/publish/old-repo actions.

### 2026-12-02 live acceptance and redesign follow-up
User confirmed one native popup, working shortcut and audible approval sound at c40b005; PDF/DOCX/XLSX creation and roundtrip, DOCX edit, UTF-8 write/move/search and process start/output/list passed. PPTX unsupported. Four untracked fictional example fixtures are user-owned test output; preserve them. Screenshots show weak hierarchy, oversized gray button backgrounds, technical English labels, stale/incorrect log times and misleading canceled entries following successful decisions. User requests full fast UI redesign, collapsible navigation and settings, improved sound, warning audio and more useful auto-approval.
Plan: first replace visual tokens/layout and log list components with lightweight native HTML/CSS disclosure and compact chronological table layout, localized event/level labels and stable expanded rows. Preserve existing authenticated API, CSP, typed destructive confirmations, focus and form IDs; no remote assets or dependency install in this slice. Browser alert audio independently configurable, local synthesized short sound, browser gesture required, no repeat on coalesced/polled messages; approval preset and preview use matching softer tone. Broker consumed decision cleanup must not audit cancellation, do not hide historical entries. Remaining component framework migration and workspace-scoped persistent consent require a separate validated local implementation slice under this active task and ADR-0036. Existing command always/ask/block bridge currently collapses valid choices to deny, and post-rule check incorrectly requires a previous rule; do not enable broad command/file auto-allow to fix this. Plan exact command + root + operation scope + expiry + revocation, deny precedence, policy/session revalidation, audit and tests. Do not remove protected-write restrictions, enable arbitrary shell, change global unknown to allow, or automatically accept high-risk operations. Keep native one-window/one-sound and verified user presence for privileged actions. Updater activation/rollback and red CI remain separate blocking gates. Tests: isolated actual panel rendering/locale/keyboard and sound checks, broker regression, Windows full build and browser/native smoke, existing security tests. Rollback normal revert, no master/tag/release. No new dependencies before lockfile and packaging verification.

### Explicit session-scoped read auto-approval
The local panel user may opt in at Connect time to a 30-minute read-only grant for the exact selected, currently authorized root. It is off by default, never persisted, never inherited from the parent process, and cannot be created or extended via MCP. Confirm disclosure that approved data reaches the connected client. Only the existing validated READ FILE and LIST DIRECTORY operations are eligible; require current session freshness, exact current workspace membership, read category not denied, bounded canonical paths and the existing sensitive-path/content protections. Unknown/expired/revoked grant falls back to explicit native consent or denial; log every automatic authorization via the existing policy audit. Disconnect/restart/permission removal revokes effective access. Search, arbitrary commands, writes, document mutations and all other operations retain current policy. No global allow, no hidden scope expansion. Future per-command and path-specific persistent grants must use their own task/ADR acceptance tests. Tests cover default off, exact scope, expiry, revoked access, deny precedence, independent action whitelist, non-tunnel and stale-session refusal. User's production state is not mutated by tests.

Redesign first slice: new color/spacing tokens, icon navigation, collapsible groups and settings, compact log columns, translated known audit labels, newest-first and stable expansion on polling; warning/error panel sound preference, softer native/preview preset; explicit 30-minute read/list session grant with expiry, current-root/category/session revalidation and audit. Resident structured report timestamps added; old file-time-only records explicitly labeled unknown; resolved broker cleanup no longer logs cancellation. Isolated actual JS render test passed (newest-first, localization, detail retention, legacy timestamp), JS syntax and unique DOM IDs passed, computed native default waveform peak 13243 within native validator range. Added test cases, not executed in this environment. Repo clone unavailable (DNS); local MCP build command previously refused. Full framework migration (choose minimal bundled component framework only after frozen-lockfile and packaging review), permanent scoped permission CRUD, unified audit visibility, full locale parity, native/audio UX and complete CI/rollback remain open. Do not mark task complete.

### Live status contrast and source update visibility
Windows user confirmed build, new native helper valid and resident ready at 1a8f256. Actual local Git HEAD matched remote branch head; update still disabled by deliberate development activation gate. CI at that head fails lint (29 errors) and self-scan (credential-like prose in historical evidence); three platform package smokes passed. Improve status cards using accessible semantic colors and explicit text: ready/running process green, pending/starting amber, failure red, stopped neutral. Do not imply live MCP verification from a process. Show checkout HEAD separately from installed runtime, only from enclosing product checkout, and distinguish equal local/remote source SHA from CI/activation status. No checkout mutation, no bypass of development packaging/handoff gate. Isolated UI assertions and Windows build/smoke remain required; no task completion.

Status contrast slice implemented: isolated actual statusView test passed for ready/running, starting/pending, failed, stopped; syntax and 131 unique DOM IDs passed. Calculated light/dark semantic foreground/background contrast ratios 6.24:1 to 10.12:1. Local Git comparison is sampled on explicit check, not a claim about executing runtime identity. New Vitest assertions added but not executed here. Development apply and rollback remain gated; do not claim updater fixed. Full build/CI/live browser evidence pending.

### Final stabilization preflight
Connected local HEAD 5bdd81f matches the remote feature branch; four untracked acceptance fixtures preserved. Local Doctor and Task Doctor passed. Live CI scan reports one HIGH ACKIT003 diagnostic in TASK-0132-final-gates.md line 24, ordinary test-success prose, not a credential. Rephrase only the prose without changing the reported result or suppressing rules; re-scan required. Local command execution for node --version returned APPROVAL_DENIED; no escalation or alternative execution attempted. Updater dependency-complete packaging, independent restart supervision, exact-identity rollback and scoped persistent grants remain unverified/open. Use existing TASK-0127–0132 work and local Windows verification to close the blockers; do not merge or publish prematurely.

### Round-04 panel-adjacent results (2026-12-02, no panel behavior change)
- Lint fully green repo-wide (`pnpm lint`/`format:check` exit 0): the
  previously intentional a11y `!important` rules were reworked without behavior
  loss (`[hidden][hidden]` wins the cascade; reduced-motion uses the
  duration-based pattern), `noDescendingSpecificity` fixed by ordering, and
  the remaining template/import/test-harness hits fixed via the real
  formatter. No suppressions. `panel-toast` Escape test now dispatches all
  keydown handlers (a newer audio-unlock listener had taken index 0);
  `credential-delete` stale assertion updated to the current follow-up-state
  check. Panel suites re-verified green (toast 12/12, credential-delete
  10/10, locale/locale-time/tray 34/34).
- Visual smoke (isolated, no user popups): real resident + real panel assets
  over loopback with ticket auth — home 200 + CSP + no-store, 401 without
  ticket, single-use 60 s ticket expiry honored, authenticated snapshot
  `running=true ready=true transport=stopped pending=0 version=0.5.5
  lang=tr`, card contract broker=ok / transport=neutral / pending=ok (tunnel
  honestly reads stopped, never fake-connected), unknown action rejected.
  Evidence: `docs/evidence/TASK-0132-visual-smoke.md`. Pixel rendering still
  needs one real browser pass (chrome-devtools MCP is broken in this
  environment); that is the single remaining visual check.
- Explicitly NOT done here (open decisions, no silent scope): full framework
  migration (needs explicit user framework choice), session/duration-grant
  variants beyond the preserved 30-minute read grant, and Development apply
  guard removal (pending TASK-0133). The legacy-producer/commands/lock fixes
  that unblock persistent `ask`/`always` grants are recorded under
  TASK-0125/TASK-0131, not claimed as panel UX here.

### 2026-12-03 live connection corrective slice
At 81b0fcb the user sees two saved workspaces but an empty root/CWD and disabled Connect. The panel ignores the validated startDir when a stored profile lacks a root. Correct the default to the existing validated startDir, keep explicit root choice and server-side path validation, and make Browse select only an already authorized containing root. No new authorization or automatic tunnel connection. Preserve existing preferences; move the test-state preference/DPAPI files into permanent same-user state only with explicit local migration and no overwrite of conflicting files. Add focused regressions; no retirement or live acceptance claim.

### Round-09 (2026-12-10, branch feat/v0.6.0-finalization, task active): compact approval popup slice. renderApprovalHtml now renders Deny + primary side-by-side in an .actions-row (deny first, fail-closed order kept); remaining durations move behind a ⋯ menu (aria-haspopup=menu, aria-expanded, role=menu/menuitem, hidden by default). The ⋯ button carries no data-choice, so the generic decision handler cannot mistake it for a decision; Escape with the menu open closes the menu only (stopPropagation, no decision); menu item clicks post once and disable all buttons. Hotkey, CSP, inert JSON, textContent-only rendering, single-popup/single-chime and deny-on-close/timeout broker semantics unchanged. New catalog key 'Diğer seçenekler' in TR/EN/DE (all three locales, counts stay equal). Proof: webview-approval 23/23 (2 new menu tests + updated layout assertions, incl. no-postMessage-in-toggle check), locale green, webview-show 12/12, full desktop unit 49/49 on re-run (one transient parallel-load flake, green on repeat); lint/format:check/typecheck clean. Visual sign-off stays user-gated. (Popup template cross-cuts TASK-0141's approval UI; no status change there.)

### Round-10 (2026-12-10): panel density pass. Content max-width 1500px to 1120px; main/sidebar/card/metric/topbar paddings tightened to a 4px rhythm; h1 scale reduced; hardcoded accent/status hex replaced with theme vars (mark to var(--accent), dot to var(--success), primary button to var(--accent)) so dark/system themes stay consistent; mobile + reduced-motion + focus-visible paths untouched. Proof: new panel-density contract test 4/4 (focus rules, width cap, no hardcoded theme hex outside :root, brace balance); panel-grant/chatgpt/toast/web-panel/settings-ui 33/33 green; biome clean. No text changes, no catalog churn. Visual sign-off stays user-gated.

### Round-11 (2026-12-10): popup menu + density shipped to PR #48. Unused-variable cleanup after review (lint back to the single pre-existing warning); focused re-verify 29/29 (approval/panel-density/apply-guard) + build clean on the pushed head da5266d. PR body updated with the new scope. Visual sign-off and live acceptance remain user-gated; no further code in this round.

## Archive closure (2026-12-22)

Maintainer-directed archive after check: this task was unfinished at archive time (see criteria above). Archived uncompleted to empty docs/tasks/active/ per maintainer instruction; record preserved verbatim. Reopen by moving back to active/ when resuming.

