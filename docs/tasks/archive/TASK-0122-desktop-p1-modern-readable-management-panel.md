---
id: "TASK-0122"
title: "Desktop P1 modern readable management panel"
status: blocked
schemaVersion: 2
dependencies:
  - "TASK-0124"
createdAt: "2026-11-30"
completedAt: null
---

## Purpose

Turn the proven-visible WinForms Settings helper into a modern, readable, truly manageable native panel. Fix the user-rejected readability defects from ACKIT-DESKTOP-RUNTIME-EVIDENCE (30 Nov 2026): tiny/cramped type, tab/dark-mode mismatch, large dead space, read-only values rendered as text boxes, `Dil` shown as the language value, no real language/theme selectors, no workspace selector, no Start/Stop/Restart management actions. Keep WinForms + C# 5-compatible + GUI-subsystem + existing broker/tray architecture; no web server, Electron, WebView2, WPF, CDN or external UI dependency.

## Scope

- Fix `settings-ui.ts` language bug: `language: ui.strings["language"] ?? ui.language` shows the localized word (`Dil`) as the value. Send the real locale code (`ui.language`, e.g. `tr`) plus a display name resolved from `catalog.json` `languages`; render label `Dil` vs value `Türkçe (tr)` distinctly.
- Redesign `native/Settings.cs` layout for readability: Segoe UI 10-11pt body, 12-14pt section heads, 34-40px buttons, 8/12/16/24 spacing; ~1000x680 initial, sane minimum, DPI/resize-safe; consistent light/dark/system/high-contrast via existing `SettingsTheme`; read-only state as labels, not editable-looking text boxes; remove dead whitespace.
- Add real selectors: language (System default/Türkçe/English/Deutsch), theme (System/Light/Dark) with verifiable override (current `--theme System` parse vs actual use must match), autostart/auto-update checkboxes kept, workspace/stateDir vs authorized-root distinction shown.
- Add lifecycle management into the form without breaking fail-closed: Start (resume broker), Stop (pause fail-closed), Restart (session/consent renewal), Quit/aknowledge, plus Refresh; busy-state disabling; results via allowlisted typed actions only (no arbitrary commands); UI and broker stay independently responsive.
- Keep tray `open/permissions/audit/approvals`/double-click routing to the correct tab in the new navigation; tray and form share the same controller/stores; no behavior drift between tray and form actions.
- Preserve UTF-8 BOM contract for ps1, TR/EN/DE catalog parity, GUI-subsystem PE, digest-pinned build, ASCII-escaped stdin/stdout protocol (versioned if changed).

## Out of scope

- No push, merge, tag, release, publish, deployment, history rewrite, workflow dispatch, or pnpm/Node changes.
- No hosted tunnel, provider credentials, remote updater, telemetry, browser download, silent remote update, web panel, or new UI framework (ADR-0036 holds).
- No global hotkey changes (Ctrl+Alt+Enter stays scoped to the visible approval dialog); no real login-startup mutation for disposable test state.
- No state migration, silent moves/deletes/overwrites of user or test state; no live-install contact.
- No unrelated release/growth/marketplace tasks (TASK-0087/0092/0093 untouched); TASK-0114 stays blocked.

## Dependencies

- "TASK-0124" (parity matrix grounds which behaviors to implement; P0 stabilization code is in-tree per TASK-0120 Round-38 green gates. Gerekce Round-39: TASK-0120'nin kalan kabulu user/CI-gated oldugu icin teknik onkosul degil; final kabul TASK-0114'te.)

## Affected files / expected areas

- `packages/desktop/native/Settings.cs`, `packages/desktop/native/settings.manifest`
- `packages/desktop/src/settings-ui.ts` (snapshot language/theme/workspace fields, result type for lifecycle actions, stderr capture)
- `packages/desktop/src/lifecycle.ts` (typed lifecycle IPC, focus/tab routing support)
- `packages/desktop/src/locale.ts`, `packages/desktop/assets/locales/catalog.json` (language/theme names, new keys only if needed)
- `packages/desktop/src/ui-prefs.ts` (new: owned `ui-prefs.json` store, strict validation, atomic persist)
- `tests/unit/desktop/ui-prefs.test.ts` (new), existing locale/settings-ui/tray/lifecycle regressions extended
- `packages/desktop/README.md` (native-only + new panel docs where contract changed)
- `tests/unit/desktop/settings-ui.test.ts`, `tests/unit/desktop/lifecycle.test.ts` + layout/validate regressions
- `docs/evidence/**` for TASK-0122 (redacted, no machine paths/secrets)

## Implementation checklist

- [x] Phase 1 — permissions editor layout fix: reproduced the bounds/clipping collapse headlessly, fixed Dock/AutoSize/column structure, extended `ValidateLayout()` with real geometry assertions + regression tests (no new selectors yet).
- [x] Phase 2 — language/theme selectors + persistence (System/TR/EN/DE + catalog languages), tray/form/approval coherence.
- [x] Phase 3 — lifecycle controls (Start/Stop/Restart/Quit/Refresh) + busy-state + typed actions; focus/tab routing; audit/approvals live lists.
- [ ] Phase 4 — gates + user-gated visible walkthrough (DPI/resize/keyboard); no fabricated proof.

## Acceptance criteria

- [ ] AC-001 Readability: visible form uses system font at readable sizes, consistent theme, no clipped/overlapped/tiny text at 100/125/150/200% DPI, 1280x720 and 1920x1080 usable areas, resize-safe, keyboard tab-order + mnemonics + screen-reader names + Enter/Escape verified; read-only state shown as labels.
- [ ] AC-002 Language/theme: label vs value separated (`Dil` label never equals value); selecting tr/en/de + System persists via validated stores, affects tray + form + approval dialog after restart; unknown values rejected; `--theme` override verifiably honored; TR/EN/DE parity intact.
- [ ] AC-003 Lifecycle: Start/Stop/Restart/Quit/Refresh in the form perform the same controller transitions as tray actions (stop fail-closed, restart renews session/consent, quit cleans owned resident+tray); busy disables correctly; progress/result shown without requiring save-close round-trip.
- [ ] AC-004 Routing: tray open/double-click/permissions/audit/approvals land on the correct section; second click focuses + restores + selects the requested tab (no infinite `already open` lock); unsaved form content is never silently lost.
- [ ] AC-005 Gates: focused regressions green first, then frozen install, lint, format, typecheck, build, full suite, CLI/package/action smokes, hygiene, egress, doctor/task-doctor/skills/instructions/scan --ci, `git diff --check` clean; no fabricated visible proof.

## Test steps

1. Unit: snapshot language/theme fields (code vs display), invalid locale/theme rejection, ASCII protocol, save/apply, lifecycle typed-action allowlist, focus/tab second-open behavior with fake child + focus seam.
2. Native: `--validate` all sections on tr/en/de fixtures; GUI-subsystem PE check; no-console-subsystem spawn assertion; heartbeat alive while modal open.
3. Headless matrix: 10x open/close + repeated focus/tab switches; stop/start/restart/quit state transitions; language/theme persist + restart re-read; permission CRUD + deny precedence via shared store.
4. Visible (user-gated, NOT claimed until observed): readable form screenshot (redacted/dummy fixture), DPI/resize/contrast/keyboard walkthrough, tray↔form parity clicks, approval live list + deny/once with benign fixture.
5. Final gates per AC-005 with exit codes, counts, HEAD, platform recorded.

## Security considerations

- Exact argv, no `shell:true`/`Invoke-Expression`, `windowsHide` correct per subsystem (GUI helper never forces a console; background hosts stay hidden); session files 0600 + symlink-checked.
- UI sends only allowlisted typed actions; broker consent/nonce/expiry/single-use + fail-closed preserved; no auto-approve, no `allow *`, no shell bypass.
- Audit redacted + bounded; no secrets/tokens/full paths/raw payloads in logs, evidence, or exports.

## Risks

- WinForms layout churn breaking C# 5 build or `--validate` → keep diffs small, build + validate after each layout pass.
- Focus/tab IPC scope creep (named pipes/messages) → prefer owned-process focus + documented tab behavior first; versioned protocol only if proven needed.
- Theme/DPI matrix flakiness → bound timeouts, isolated state dirs, no real autostart mutation.

## Rollback plan

- Focused `git revert` newest-first of TASK-0122 commits; remove disposable state dirs; `task doctor` + `git status --short --branch` clean; TASK-0120 linkage unchanged; master/source/live-install/remote refs untouched.

## Completion notes

Phase 1 done 2026-11-30 (base `cbcbb79` + working tree, Windows 11 x64, Node 26.13.1, pnpm 11.22.0): disposable off-screen probe (removed afterwards) measured the old `Settings.cs` layout with the real message pump — Permissions info box (`Dock.Bottom` + `BringToFront`) overlays the list+editor grid (same rect), approvals decision buttons at negative Y (off-screen), editor columns style-less. Old construction-only `--validate` on the stale digest exe still exits 0 (`validated`), proving the old gate could not catch this class. Fix: permissions grid owns all three rows (list/editor/info, no overlay), explicit editor column styles (pattern Percent-fill + 4x AutoSize, Dock.Top/GrowAndShrink), approvals deciders strip Dock.Top/GrowAndShrink, buttons/boxes promoted to fields; `ValidateLayout()` now shows the form far off-screen (no taskbar entry, nothing user-visible), pumps messages per tab, and asserts sizes/non-overlap/no-cover/onscreen/tab-order + distinct TabIndex (C# 5, ASCII-only, exit 3 fail-closed without a window station; `--validate` stdout stays exactly `validated`, `shown` line suppressed during validation only). Passing-after: manual 12-combo matrix (System/Light/Dark x 4 tabs) all exit 0 `validated`; focused `tests/unit/desktop` 13 files 99 passed + 2 skipped; `typecheck`/`build`/`lint`/`format:check` 0; `prepare-native` exit 0, new digest recorded by build. Remaining: Phase 2 selectors, Phase 3 lifecycle controls, Phase 4 user-gated visible DPI/resize/keyboard walkthrough; AC-002..004 open.

Phase 2 done 2026-11-30 (same branch/platform; process note: implementation started while the item was still marked `[ ]`, corrected to `[~]` before verification per Rule 9 — no history edited to hide it). New `src/ui-prefs.ts`: owned `ui-prefs.json` (0600, atomic tmp+rename, symlink/size-guarded sync read, strict validator, fail-closed defaults). `settings-ui.ts`: snapshot carries `languageSetting` (`"system"`|code) + `theme`; save validates via the single validator (unknown → `preferences:` problem, absent fields keep current for older helpers) and refreshes the resident global so tray/approval/reports follow with no restart. `launchSettingsForm` forwards the stored theme to `--theme` argv; `tray.startTray` + `lifecycle.launch` re-resolve prefs at startup. `Settings.cs`: real language ComboBox (system endonym + catalog endonyms) and theme ComboBox (System/Light/Dark, reference parity, no catalog churn); result carries both; `ValidateLayout` asserts combo presence/counts/selection/size. Verification: new `ui-prefs.test.ts` 6/6; locale +2 (precedence env > stored > OS, unknown falls through); settings-ui +4 (snapshot fields, persist+reject, theme argv); affected suites (ui-prefs/locale/settings-ui/tray/lifecycle) 72/72; full desktop unit 14 files 111 passed + 2 skipped; `typecheck`/`build`/`lint`/`format:check` 0; `prepare-native` exit 0 (digest `d4001e43…`); manual 12-combo `--validate` all exit 0 with exact `validated` output. Remaining: Phase 3 lifecycle controls, Phase 4 user-gated visible walkthrough; AC-003..004 open, AC-002 partially evidenced.

Phase 3 done 2026-11-30 (same branch/platform): bidirectional form protocol over the existing pipes — resident keeps stdin open after the snapshot (digest-pinned pair only; old ReadToEnd readers cannot occur with the new exe), routes `{"request":{id,op}}` lines to the same tray controller (`act` wired in lifecycle `openSettings`; refresh answered locally with a fresh snapshot), answers `{"response":{...}}`; unknown ops/undispatched requests get ok:false (never silent); torn protocol lines are dropped without poisoning the save result; second tray open also sends `{"navigate":{"tab"}}` so the owned window lands on the requested tab with unsaved content intact. `Settings.cs`: Start/Durdur/Yeniden Başlat/Yenile/Tamamen Çık buttons (existing catalog keys, no churn) + status label, busy-disable, background worker + 15 s bounded wait, stdin reader thread (BeginListen after snapshot read; ValidateLayout path unaffected), refresh replaces lists/status labels, `ValidateLayout` asserts buttons/tags/geometry. One real defect caught by the suite and fixed: torn `{"request"` lines poisoned the result (now dropped); one test-double gap fixed (lifecycle fake lacked stdin.write — product try/catch already tolerated it). Verification: settings-ui 27/27 (5 new), lifecycle+tray 35/35; `typecheck`/`build`/`lint`/`format:check` 0; `prepare-native` exit 0 (digest `5c11623b…`); manual 12-combo `--validate` all exit 0 exact `validated`. Remaining: Phase 4 user-gated visible walkthrough; AC-004 routing evidenced headlessly, visible confirmation open.

Round-40 graph-fix 2026-11-30: this task is parked as blocked — NOT completed, no AC ticked (Phase 1-3 implementation evidence above stays). Blocker (genuine): Phase 4 visible DPI/resize/keyboard walkthrough + final AC closures need the user session (same class of gate as TASK-0120). Local implementation (layout, selectors, lifecycle IPC) is done and green; implementation continues in TASK-0125 under revised deps while final acceptance stays with TASK-0114.

### 2026-12-01 corrective implementation plan — visible UX regression

User-observed at `338ed85`: lifecycle actions are enabled regardless of running state, the permissions editor can be below the visible viewport, and the legacy folder browser is difficult to navigate. Correct these within the existing native C# 5/WinForms artifact (no new runtime or dependency); evaluate a separate Windows App SDK/WinUI migration only with an offline packaging plan. The Windows Shell common item dialog must provide filesystem folder selection, an editable address bar, owned modal behavior, and a stable per-purpose client GUID for OS-managed recent location memory. Keep selection separate from authorization. Implement state-driven start/stop/restart/connect/disconnect enablement, high-contrast-safe green/red action styling and an actually scrollable permissions view. Test geometry and initial/transition button states in native `--validate`; run focused desktop tests, build, lint/typecheck, and real Windows checks before marking any AC verified. Risks: COM interop, DPI, focus, stale profile selection. Rollback: revert the corrective feature commits only. User explicitly authorized normal fast-forward commits to `feat/unified-local-toolkit` via GitHub on 2026-12-01; no master, release, deployment or history rewrite. Local ACKit CLI/Windows checks unavailable from the GitHub-only editing surface; report as unverified, keep task blocked and do not claim a GO. Automatic field-specific persistence and full Fluent redesign remain open and must preserve explicit authorization and fail-closed consent.

Implementation candidate: native Shell common-item folder picker (no new package); state-based lifecycle/transport buttons and color styling; scrollable permissions page with rule editor preceding its list; native validation extended for running/stopped/connected/busy transitions. Actual Windows compile/GUI and required gates not run on this GitHub-only surface. Acceptance remains open. Full Fluent/WinUI redesign and auto-save are not included in this corrective slice.

### Save/authorization correction — 2026-12-01

User repro: Save closes the dialog before persistence succeeds and loses the draft. Corrective slice: use existing bidirectional form IPC for acknowledged live settings saves; keep dialog open on failure and surface errors in the form; don't apply the same save again on close. Ordinary appearance preference selections should persist immediately using field-specific patches. No framework migration in this corrective slice. Verify locally and in CI; do not mark completed on static inspection.

Implementation candidate: live save IPC with success/failure acknowledgement; form no longer closes before persistence. Failed drafts stay visible. Language/theme, explicit default-cwd selection and startup toggles use immediate scoped saves; remaining editors use the acknowledged Save action. Added live save failure/retry regression. No Windows/CI pass claimed.

## 2026-12-01 browser management correction

Superseding UI implementation slice authorized by the user: replace settings navigation default with a resident-owned local browser panel, preserve native approval/tray and legacy native settings test seam. Local bundled HTML/CSS/JS without adding a runtime or build dependency for this first cut. Responsive navigation, status-driven actions, field-level saves, authorized workspace selection/history, rules/categories, approvals/audit views, credentials only in the tunnel form. Security: exact loopback Host/Origin, capability authentication, no external assets, no generic command execution; native confirmation retained by explicit local user action. Add endpoint-negative and lifecycle regressions. Keep all acceptance criteria open until real GUI/native/live verification. GitHub-only editing cannot execute local ACKit CLI; do not manufacture evidence.

Implementation candidate: bundled responsive browser panel, local auth ticket/host/origin boundary, root and rule editors, automatic field patches, status, audit, native Windows picker, locale/theme and credential UI. No external dependency or CDN. Native positive approvals retained. Browser JS syntax inspected successfully; actual browser, Windows build, format/lint and CI still need verification.

### Live approval and document correction — 2026-12-01

User reports identical simultaneous approval windows, double chime and competing Ctrl+Alt+Enter registration. Source confirms both legacy bridge and resident notifier present the same broker request. Correction: resident notifier is the sole production presenter; bridges await nonce-validated broker result and cancel their outstanding requests on stop. Preserve explicit deny and expiry. Add sound preference (off/default/soft/single) persisted via local panel, honor current theme and sound at next native prompt, validate older preference documents, no external audio files. Test single presentation, cancel/revoke, preference persistence and native shortcut/sound on Windows. CI currently fails lint; inspect and correct relevant issues, no claim of test pass until executed.

### URL notification sound — explicit follow-up

User requests a custom sound URL in addition to presets/mute. Add URL import via an authenticated local panel action, strict public HTTPS/PCM WAV validation, bounded download, atomically cached local sound; only explicit import causes a request. No startup/prompt egress. Keep the former sound on a failed import; persist successful source and custom selection. Test URL/address rejection, WAV validation, cache and preference compatibility; verify on Windows after build. No actual URL supplied by user yet.

Implementation candidate: single resident approval presenter; bridges await its broker result and cancel pending requests on stop. Native hotkey retry and connected disclosure updated. Added presets, mute, authenticated public HTTPS WAV import and offline validated cache. Added offline cache/URL and one-window regressions. Windows runtime, real audio URL, CI and native presentation count still require verification.

## Archive closure (2026-12-22)

Maintainer-directed archive after check: this task was unfinished at archive time (see criteria above). Archived uncompleted to empty docs/tasks/active/ per maintainer instruction; record preserved verbatim. Reopen by moving back to active/ when resuming.

