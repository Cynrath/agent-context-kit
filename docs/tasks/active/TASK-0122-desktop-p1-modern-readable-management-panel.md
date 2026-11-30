---
id: "TASK-0122"
title: "Desktop P1 modern readable management panel"
status: pending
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
- `packages/desktop/README.md` (native-only + new panel docs where contract changed)
- `tests/unit/desktop/settings-ui.test.ts`, `tests/unit/desktop/lifecycle.test.ts` + layout/validate regressions
- `docs/evidence/**` for TASK-0122 (redacted, no machine paths/secrets)

## Implementation checklist

- [ ] Phase 1 — permissions editor layout fix: reproduce the bounds/clipping collapse headlessly, fix Dock/AutoSize/column structure, extend `ValidateLayout()` with real geometry assertions + regression tests (no new selectors yet).
- [ ] Phase 2 — language/theme selectors + persistence (System/TR/EN/DE + catalog languages), tray/form/approval coherence.
- [ ] Phase 3 — lifecycle controls (Start/Stop/Restart/Quit/Refresh) + busy-state + typed actions; focus/tab routing; audit/approvals live lists.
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

(pending — record exact commands, exit codes, counts, observed vs outstanding human/platform checks, HEAD, and safe user verification commands.)
