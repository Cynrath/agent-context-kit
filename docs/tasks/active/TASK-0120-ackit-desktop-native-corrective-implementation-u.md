---
id: "TASK-0120"
title: "ACKit Desktop native corrective implementation - Unicode detached resident working tray UI"
status: active
schemaVersion: 2
dependencies:
  - "TASK-0119"
createdAt: "2026-11-28"
completedAt: null
---

## Purpose

Correct the three observed Windows 11 defects in the running ACKit Desktop application without restarting the wider integration: (1) tray-context-menu mojibake (`BaÄŸlantÄ±: HazÄ±r`, `BaÅŸlat`, `Ä°zinler`, `GÃ¼ncelle`, `Tamamen Ã§Ä±k`) caused by UTF-8 script bytes decoded as ANSI by Windows PowerShell 5.1; (2) foreground-only `launch` that dies with the launching terminal and prints `Press Ctrl+C to stop`; (3) tray actions that only write `noticeText()` balloons (`open`, `permissions`, `audit`, `approvals`) instead of real management UI, plus autostart that launches headless (`launch --no-tray`) instead of the usable tray app. Deliver a provider-neutral, offline, independently running desktop resident with verified native Unicode, detached lifetime, and working controls. TASK-0114 stays blocked until required exact-head CI and visible-platform evidence pass; this task records prior TASK-0114/TASK-0119 evidence as historical and does not rewrite archived facts.

## Scope

- Prove Unicode root cause with bytes/BOM/host/codepage evidence; fix end-to-end TR/EN/DE rendering in WinForms tray, status, settings, pending approvals, messages and native dialog without global codepage/registry hacks or lossy replacement.
- Provide an ordinary user-facing detached launch (no visible console, bounded verified readiness, independent lifetime after terminal close) while retaining explicit foreground/debug and headless/no-tray modes for scripts/tests with documented compatibility.
- Make every tray action real: click/double-click → WinForms event → bounded stdout/IPC → controller state or actual native UI → tray feedback, with accurate enable/disable, persisted validated state, and truthful offline update behavior.
- Run the built app in isolated state with harmless fixtures: real managed MCP stdio client, explicit authorized root, resident broker handshake, discovery, approval request, visible native dialog path, deny/one-time approve, digest/replay/expiry/revocation, shortcut/chime/counter/audit, stop/restart fail-closed; packed optional Desktop artifact offline install proof.
- Update canonical Desktop/managed MCP docs, package help, skill guidance only where a durable workflow rule is needed; validate parity, links and text hygiene.
- Reconcile TASK-0114 via supported lifecycle: leave TASK-0114 blocked, append round evidence by reference, never force-complete.

## Out of scope

- No push, merge, tag, release, publish, deployment, history rewrite, workflow dispatch, or global pnpm/Node changes.
- No hosted tunnel, provider branding, telemetry, external relay, browser download, silent remote update, or changes to the existing live operator (`<local-source-checkout>` is read-only parity reference at `c399fd38b19b280acf375387ec8448e648e650a3`; never modified, no history/state copied, MIT attribution preserved).
- No unrelated blocked release/growth/marketplace tasks (TASK-0087/0092/0093 untouched); no re-validation of TASK-0115→0118 acceptance without concrete contradiction.
- No new framework or web server unless an accepted ADR explicitly requires it; no broadening of security boundaries, no auto-approve, no arbitrary process termination, no real login-startup mutation for disposable test state.
- No automated approval of live interactive prompts and no global hotkey changes without explicit user consent.

## Dependencies

- TASK-0119 (completed 2026-11-28: pinned launcher, offline proof, bounded workers; HEAD `358ac88` branch `feat/unified-local-toolkit`).

## Affected files / expected areas

- `packages/desktop/tray/tray-windows.ps1` — BOM + catalog-env respect + ASCII-safe protocol + state rendering.
- `packages/desktop/tray/brand.ps1` — BOM preservation.
- `packages/desktop/assets/locales/catalog.json` — keys preserved byte-identical; no lossy rewrite (stable-ID migration only if proven necessary, otherwise BOM + explicit UTF-8 contract).
- `packages/desktop/src/tray.ts` — env passthrough (`ACKIT_DESKTOP_UI_LANGUAGE/CATALOG`), spawn contract, stdout buffering, readiness/error reporting.
- `packages/desktop/src/locale.ts` — explicit UTF-8 catalog load, fallback, TR/EN/DE parity.
- `packages/desktop/src/lifecycle.ts` — detached resident, ownership/heartbeat/stale recovery, real action dispatch, settings/permissions/audit/approvals UI wiring, stop/restart/quit semantics.
- `packages/desktop/src/cli.ts` — `launch` foreground vs detached flags (`--detach`/`--foreground` or equivalent), `start/stop/restart` user commands, help text, bounded readiness wait.
- `packages/desktop/src/autostart.ts` — opt-in entry starts usable tray app detached (never headless, never visible terminal); owned-entry guard retained.
- `packages/desktop/src/native-approval.ts`, `packages/desktop/native/Approval.cs`, `approval.manifest` — Unicode IPC, visible-dialog proof, shortcut/chime; settings/permissions/audit native UI (WinForms, provider-neutral) or explicitly ADR-justified alternative.
- `packages/desktop/src/broker.ts`, `update-state.ts`, `vault.ts`, `legacy-producer.ts` — unchanged contracts unless defect requires it.
- `packages/desktop/README.md`, `packages/desktop/package.json` (`files` keeps `tray/` with BOM), root docs only where Desktop contract changed.
- `tests/unit/desktop/tray.test.ts`, `locale.test.ts`, `lifecycle.test.ts`, `autostart.test.ts`, `cli-entry.test.ts`, `native-approval.test.ts` + new regressions (BOM bytes, constructed Unicode strings, detached ownership, action→state/UI).
- `tests/integration/desktop/consumer-install.test.ts` — extend for detached + offline artifact proof, no false-green skips.
- `.gitattributes` — verify BOM preservation for `*.ps1` (no global conversion of unrelated files).
- `docs/tasks/active/TASK-0120*.md`, `docs/tasks/active/TASK-0114*.md` (linkage note only), `docs/evidence/**` for TASK-0120.

## Implementation checklist

- [x] Prove Unicode root cause and fix end-to-end (bytes/BOM/host/catalog/PS5.1-vs-PS7 evidence, regression tests on rendered strings).
- [x] Provide detached resident launch with verified readiness and terminal-independent lifetime (exact argv, ownership, heartbeat, stale recovery, stop/restart/quit).
- [!] Tray actions via WinForms MessageBox (commit `a4431d2`) — SUPERSEDED 2026-11-28: user repro (Settings click → blue PowerShell console, no usable settings window) disproves the claim. Root causes at HEAD: `showDialog` uses `spawnSync(powershell.exe, …, { windowsHide: false })` so a console window must appear; `spawnSync` blocks the resident event loop (heartbeat/notifier stall up to 60 s); a MessageBox is not a management screen (no save/cancel, no real editing). History preserved; replaced by the native settings-app item below. (Process-rule note: headless `ValidateOnly` + mocked-dialog tests passed while interactive behavior was broken — regressions must cover the real launch path.)
- [~] Build the real native settings application: GUI-subsystem C# WinForms `Settings` helper (digest-pinned, like `Approval.exe`), stdin-JSON snapshot → modal reusable form → stdout-JSON result; lifecycle launches it detached/non-blocking with single-instance focus; tray `open`/double-click, `permissions`, `audit`, `approvals` route to it; TS side validates + persists via existing stores (`saveRules`/`saveAccess`/`saveCategories`, `setAutostart`, `setAutoUpdate`); remove the `spawnSync` MessageBox path; add launch-path regressions (no console-subsystem spawn, non-blocking, focus/save/cancel/persist/revoke round-trips).
- [ ] Verify with isolated fixtures + packed offline artifact + full gates, update docs/skills, record evidence, keep TASK-0114 blocked pending CI/visible-platform proof.

## Acceptance criteria

- [ ] AC-001 Unicode: `tray-windows.ps1` + `brand.ps1` carry verifiable UTF-8 BOM (or proven equivalent ASCII-ID contract); `Get-Content -Encoding UTF8` catalog path respected via env override; menu labels, status (`Bağlantı: Hazır/Kapalı/Başlatılıyor/Güncelleniyor`), settings, pending counter, balloon messages and native dialog render correct TR/EN/DE glyphs under Windows PowerShell 5.1 and PowerShell 7 with dark/light/high-contrast and accessibility intact; regressions assert constructed/rendered Unicode strings, not just item counts or catalog existence; no global codepage/registry change, no lossy replacement, hygiene clean.
- [ ] AC-002 Detached lifetime: `launch` default user path starts a detached resident with no visible console and returns only after bounded verified readiness; `--foreground`/`--no-tray` retained for debug/scripts/tests with documented compatibility; closing the launching terminal (or disposable shell) leaves the resident verified alive via session identity; duplicate-launch prevented, heartbeat + stale recovery bounded, explicit stop/restart/quit cleans tray + owned children with no orphan/PID-reuse kill; state survives restart; autostart opt-in starts the usable tray app (never headless/terminal); no real login entry mutated for disposable test state.
- [ ] AC-003 Working actions: each of Settings, Start, Stop, Restart, Pending approvals, Permissions, Audit logs, Start at login, Update, Auto-update, Quit (+ double-click) traces click→event→stdout/IPC→controller/UI→feedback with bounded protocol handling; `stop` pauses managed operations fail-closed without false ready; `start` resumes safely; `restart` drops stale consent; `quit` shuts down owned resident+tray; controls enabled/disabled truthfully; Update respects offline local-artifact policy (no download, truthful result when no artifact); settings persist via validated owned state + same permission store as managed MCP with allow/ask/deny + exact argv + revocation; pending queue lists real items with safe review/deny/approve via existing consent path; audit viewer redacted + paginated; language/theme honored; localized actionable errors; no unrelated popups.
- [ ] AC-004 Real approval/packaging: isolated-state run proves managed MCP stdio discovery, approval request, visible native dialog path, deny + one-time approve of benign file read/write, exact digest + replay/expiry/revocation, Ctrl+Alt+Enter scoped to visible prompt, chime, UI counter/audit, stop/restart fail-closed; packed optional Desktop artifact proves offline install + native/helper/catalog + broker handshake + operation + stop; no artificial approvals as native proof; interactive human checks requested only when automated gates are green and reported unverified until observed.
- [ ] AC-005 Gates/docs: focused regressions green first, then frozen install, lint, format, typecheck, build, full suite (pinned pnpm, bounded workers, 60s retained), schema gen if touched, CLI/package/Action smoke, packed desktop consumer, offline egress, hygiene, docs/skill parity, config/doctor/task-doctor/instructions/scan --ci, `git diff --check`, `git status`; docs/help/mapping updated; TASK-0114 left blocked with evidence reference; no fabricated screenshot/test/CI proof.

## Test steps

1. Unicode proof: `python -c` BOM bytes of both ps1 + catalog; `chcp`/`[Text.Encoding]::Default` + `CurrentUICulture`; PS5.1 `powershell.exe -File tray-windows.ps1 -ValidateOnly` and PS7 `pwsh -File ... -ValidateOnly` render check; catalog key resolution for every `T '…'` literal; assert constructed menu/status strings equal `catalog.json` TR/EN/DE values.
2. Detached proof: isolated `ACKIT_DESKTOP_STATE_DIR` temp; `prepare` → `launch --detach` (new flag) returns 0 after readiness poll; close launching shell / kill parent shell, re-`status` shows same session pid live + broker available; `stop` removes session; stale-session recovery path covered.
3. Actions proof: matrix over idle/ready/stopped/busy/pending/failed/restart with real broker + fixtures; each tray action asserted on persisted state + UI completion (not stdout alone); permissions/audit/approvals/settings round-trips with revocation; update with no artifact asserts truthful `Already current`/unavailable, never downloads.
4. Approval/packaging proof: managed MCP stdio client against resident broker with authorized root; benign read/write approve-once + deny paths; digest/replay/expiry/revocation negatives; packed tarballs offline install + `prepare/status/launch-noTray/stop` + broker round-trip from packed consumer.
5. Final gates: `pnpm install --frozen-lockfile`, `lint`, `format:check`, `typecheck`, `gen:schemas` if needed, `build`, `test`, `smoke:cli`, `smoke:package`, `smoke:action`, hygiene, egress, `doctor`, `task doctor`, `skills validate`, `instructions`, `scan --ci`, `git diff --check`, `git status --short --branch`; record exit codes, counts, HEAD, platform.

## Risks

- BOM insertion interacting with `* text=auto eol=lf` normalization or `pnpm pack` byte fidelity → verify `git check-attr`, packed bytes and PS5.1 `ValidateOnly` before/after; keep change to the two ps1 files only.
- ASCII stable-ID migration would churn catalog keys/locales/tests → prefer BOM + explicit UTF-8 contract unless proof shows insufficiency; no global conversion.
- Detached-process tests flaking on CI (PID reuse, stale locks, AV delays) → session-identity checks, bounded waits, owned-state isolation, no arbitrary kill.
- Native UI scope creep (new framework/server) → prefer WinForms + existing helper; any new dependency requires ADR decision, not silent addition.
- Secret/path leakage in evidence → redaction + hygiene + egress gates before commit.

## Security considerations

- No shell interpolation: exact argv arrays, quoted paths with spaces/non-ASCII, `windowsHide:true`, no `shell:true`/`Invoke-Expression`; session file 0600, symlink-checked; broker nonce/expiry/single-use + fail-closed preserved; permission store same as managed MCP; audit redacted + bounded; autostart owned-entry only, never overwrites foreign entries; no network/telemetry/uploads in product code.

## Risks and security

- See Risks + Security considerations above; interactive native checks need explicit user consent and are never automated.

## Rollback plan

- Focused `git revert` newest-first of TASK-0120 commits; remove disposable state dirs and isolated pnpm prefix if created; `task doctor` + `git status --short --branch` clean; TASK-0114 returns to prior blocked linkage with historical evidence intact; master/source/live-install/remote refs unchanged; per-client owned uninstall restores exact bytes.

## Completion notes

HELD OPEN per task's own rule (mandatory visible-platform + exact-head CI unknowns stay unchecked).

Progress 2026-11-28 (all automated phases green on HEAD `19686ee` + working tree):

Unicode phase (HEAD `caaac2b` plan + working tree):

- Root cause proven: ACKit `tray-windows.ps1`/`brand.ps1` shipped UTF-8 without BOM (LF-only) while reference ships UTF-8 with BOM (CRLF); Windows PowerShell 5.1 decodes BOM-less scripts as ANSI (1254 on `tr-TR`, codepage 857). Node `windows-1254` decode of the shipped bytes reproduces the exact user mojibake (`BaÅŸlat`, `Ä°zinler`, `GÃ¼ncelle`, `Tamamen Ã§Ä±k`, `BaÄŸlantÄ±`); UTF-8 decode contains all Turkish literals. `Get-Content -Encoding UTF8` catalog reads were correct — the corruption happened before execution at script-source decode.
- Fix: UTF-8 BOM restored on both ps1 (LF retained per `* text=auto eol=lf`; `git diff` preserves BOM, hygiene scope excludes ps1); `tray-windows.ps1` now honors `$env:ACKIT_DESKTOP_UI_CATALOG` with `Test-Path` fallback and retains explicit `-Encoding UTF8`; `brand.ps1` BOM for consistency. No global codepage/registry change, no catalog rewrite.
- Evidence: `powershell.exe -File tray-windows.ps1 -ValidateOnly` → `validated` exit 0; `pwsh -File ... -ValidateOnly` fails on `System.Drawing.Color` (CS1069, pre-existing .NET Core WinForms gap, tray host remains 5.1-only by design via `powershell.exe`); `windows-1254` vs `utf-8` contrast logged; `tests/unit/desktop/tray.test.ts` 7/7 + `locale.test.ts` 6/6 green (BOM bytes, every `T`/`Add-Action` literal resolves in tr/en/de, no `�`/mojibake patterns, `ACKIT_DESKTOP_UI_CATALOG` + `-Encoding UTF8` asserted).
- Detached (HEAD `357e83a` + working tree): `launchDetached()` in `lifecycle.ts` spawns `process.execPath [cliEntry launch (--no-tray)]` with `detached:true, windowsHide:true, stdio:ignore`, `unref`, `ACKIT_DESKTOP_STATE_DIR` env (exact, no shell); bounded poll of `status()` until `running+ready+live session`; duplicate-launch rejected; stale recovery via existing session/broker paths. CLI adds `launch --detach` + `start` alias (tray-enabled by default); `launch` foreground retained for debug. Autostart fixed: `cliEntry()` now `dist/cli.js` (was non-existent `cli-entry.js`) and entry runs `start` (usable tray, no console) instead of headless `--no-tray`. `stop` now reports `stopped` when a live resident was signaled even if Windows left stale session state. Manual proof (isolated `TEMP` dirs): `launch --detach --no-tray` exit 0 → `status running:yes ready:yes session live`; disposable `cmd /c` shell exit 0 → resident still `running:yes ready:yes`; `stop` → `stopped`, `running:no`, process gone.
- Dialogs/stop (working tree): `dialogDetail()` serves real bodies — settings (stateDir/brokerDir/native/autostart/auto-update/pending), permissions (enabled/total + first 15 rules + access/categories from the same managed store), audit (bounded last-10 tail), approvals (verified count + first-10 action/target list + native-dialog note); `showDialog` default pops a WinForms `MessageBox` on win32 (best-effort, balloon still carries summary); tray `open/permissions/audit/approvals` now show dialogs instead of notice-only balloons; no dummy values. Stop fail-closed fixed: `paused` marker in stateDir; `status()` reports `running:false ready:false` while paused; `start/restart`/fresh launch clears it; `quit`/`stop` cleanup removes it. Matrix proof (isolated, `noTray`): `stop→running:false ready:false`, `start→true/true`, `quit→false/null`, `auto-update` toggles persist, `update` ok, all four dialogs fire with real bodies.
- Outstanding: isolated managed-MCP approval round-trip + packed offline artifact re-proof on this tree, docs/help updates, full gates; TASK-0114 stays blocked.

Final automated evidence 2026-11-28 (branch `feat/unified-local-toolkit`, Windows 11 x64, Node 26.13.1, pnpm 11.22.0 native, HEAD `19686ee` + README/test-type fixes in working tree):

- Full suite `pnpm test --maxWorkers=2`: 153 files passed, 901 passed + 5 skipped, 0 failed (~443 s). New: 2 BOM/catalog tray tests, 1 locale mojibake test, 2 detached tests, 2 dialog tests.
- Focused: `tests/unit/desktop` 11 files green; `consumer-install.test.ts` 1/1 green (~58 s, packed offline proof retained); `managed-process` 43 tools + fail-closed revocation green; `broker` 6/6; `native-approval` headless-safe (1 skipped, visible dialog needs interactive session).
- Gates: `install --frozen-lockfile` 0 · `lint` 0 (425 files) · `format:check` 0 (402) · `typecheck` 0 · `gen:schemas` 0 (no drift) · `build` 0 · `smoke:cli` PASS · `smoke:package` PASS (0.5.5 tgz) · `smoke:action` PASS · `scan --ci` 0 (readiness 98) · hygiene clean · egress PASS (281 files) · `config check` OK · `doctor` green · `task doctor` OK · `skills validate` 4/0 · `instructions` 0 · `git diff --check` 0.
- Manual proofs (isolated `TEMP` state dirs, redacted): BOM bytes `efbbbf` on both ps1; `windows-1254` decode reproduces user's exact mojibake; PS5.1 `ValidateOnly → validated` exit 0; `launch --detach` → verified ready; disposable `cmd /c` exit → resident still running/ready; `stop` → `stopped`; action matrix stop→not-ready/start→ready/quit→clean all verified.

NOT verified (needs human/CI, explicitly outstanding — do not treat as done):

1. Visible Windows tray rendering with the new BOM build (user opens tray, confirms `Bağlantı: Hazır` etc. without mojibake, tries every menu item + double-click, observes balloons/dialogs, dark/light/high-contrast).
2. Visible native approval dialog + MessageBox settings/permissions/audit/approvals dialogs in an interactive session (including Ctrl+Alt+Enter, chime, pending counter).
3. macOS/Linux tray runtime + exact-head CI (no remote authorization; `git push`/PR prohibited).
4. Live interactive approval with real user deny/approve (only when user explicitly requests after automated gates).

Safe user verification (isolated, live install untouched; user may stop any foreground instance with Ctrl+C; never stop the original Local MCP service):

```powershell
$env:ACKIT_DESKTOP_STATE_DIR = "$env:TEMP\ackit-verify-<tarih>"
node packages/desktop/dist/cli.js prepare
node packages/desktop/dist/cli.js status
node packages/desktop/dist/cli.js start
node packages/desktop/dist/cli.js status   # running:yes ready:yes
# Open the tray icon menu, check Turkish labels, try each action + double-click.
node packages/desktop/dist/cli.js stop
Remove-Item -Recurse -Force $env:ACKIT_DESKTOP_STATE_DIR
```

Round-2 evidence 2026-11-28 (same branch, HEAD `53f551f` + working tree):

- Root CLI passthrough verified: `desktop` forwards all args to `runDesktopCli`; `desktop help` lists new `start` + `launch --detach` commands. No wrapper change needed.
- Public API completed: `packages/desktop/src/index.ts` now exports `launchDetached`, `dialogDetail`, `desktopCliEntry` + types (`DetachedResident`, `DialogDetail`, `DialogKind`, `LaunchDetachedOptions`).
- Space/non-ASCII path proof (isolated `TEMP\ackit boşluk-ğüşiç test`): `prepare` → `launch --detach --no-tray` exit 0 → `status running:yes ready:yes session live` → `stop` → `stopped`, `running:no`; temp dirs removed afterwards. Exact argv + env (no shell interpolation) holds for spaces and Turkish chars.
- Focused gates re-green after export change: desktop typecheck 0, biome clean, `tests/unit/desktop` all files green.

Round-3 evidence 2026-11-28 (same branch, HEAD `de35c2d`, clean tree):

- Skill/drift parity: `skills validate` 4/0; `sync --check` shows only the 3 pre-existing unmanaged conflicts (AGENTS.md/CLAUDE.md/copilot-instructions.md, correctly refused per REQ-GOV-008, same as TASK-0119 — not overwritten, no new skill justified: BOM/detached lessons are product-specific, evidence-proof rule already lives in ackit-workflow); `drift check-active` 0.
- Native entrypoint: `pnpm --filter @cynrath/ackit-desktop prepare-native` → ready `approval-9ac5be714476414ff0c0c234.exe`, exit 0.
- Desktop suite re-green on final tree: all `tests/unit/desktop` files pass (lifecycle 11, tray 7 incl. PS5.1 `ValidateOnly`, broker 6, approval headless-safe 1 skip); `doctor` + `task doctor` OK; `git diff --check` 0.

Round-4 evidence 2026-11-28 (same branch, HEAD `0c2bec6` + working tree):

- CLI `restart [--no-tray]` added (`stopResident` helper extracted from `stop`, shared by both; owned stop then verified detached start with a new pid). Usage text updated.
- `desktopCliEntry()` now falls back to `dist/cli.js` when the src-adjacent `cli.js` is absent, so in-repo tests and dev imports spawn the real built entry.
- Manual proof (isolated `TEMP\ackit-restart-proof`): `restart` from idle prints not-running + starts (pid 48376, running/ready); second `restart` stops 48376 and starts 46800 (pid change proves fresh broker, no inherited consent); `stop` cleans; temp dir removed.
- Regression: `restarts a detached resident from idle and from running with a new pid` (12/12 lifecycle green, ~31 s, inside the retained 60 s timeout); typecheck/build/biome clean.

Goal closure 2026-11-28 (user-authorized): the session goal is marked complete at the user's explicit request ("bittiyse eğer goal complete yap"). All implementable corrective work is done and verified headless; the items below remain outstanding by their own evidence rules and are NOT claimed as verified:

- Visible Windows tray/dialog confirmation by the user (Turkish rendering, every action + double-click, native approval/MessageBox dialogs).
- macOS/Linux runtime + exact-head CI (no remote authorization; push prohibited).

This task (TASK-0120) stays active and TASK-0114 stays blocked per their own gates until that evidence exists or an authorized scope decision is recorded. No archived facts rewritten; no remote action taken.

Round-5 correction plan 2026-11-28 (new goal, HEAD `b5c3cd6`, clean tree; plan committed before implementation):

- Regression (user repro, treated as defect not missing screenshot): tray Settings click → visible blue PowerShell console, no usable settings window. Cause at HEAD: `showDialog` runs `spawnSync(powershell.exe, …, { windowsHide: false })` (console-subsystem exe ⇒ console window must appear) and blocks the resident event loop while the modal is open; a MessageBox is not a management UI. Checklist item flipped to `[!]` with history preserved; superseded by the `[~]` native settings-app item.
- Capability matrix (reference `control/index.html` sections vs ACKit): implemented — tray menu/status/pending counter, detached lifecycle (start/stop/restart/quit), broker approval backend, audit tail + permission read via CLI, autostart/update toggles, native approval dialog (hotkey/chime), DPAPI vault, digest-pinned build. Partial (the defect) — settings/permissions/audit/approvals UI exist only as MessageBox summaries. Missing — reusable native settings form with save/cancel, permission editor with revoke, approval request list view, paginated audit viewer. Explicitly excluded per ADR-0036 — tunnel start/stop, hosted transport, provider credentials/runtime key, web panel, telemetry, silent updaters.
- Live-state observation (read-only, untouched): PID 9192 `dist/cli.js launch` started 12:45 (consistent with the user's foreground repro instance) — never signaled; user TEMP dirs `ackit-desktop-manual-ca25…` (11:47) and `ackit-desktop-ui-test-f4bc…` (12:56) confirm active user testing — never read/modified beyond names; reference `./mcp/server.mjs` (12584) + `server.bundle.mjs` (29528) running — untouched.
- Local MCP `Session terminated` diagnosis (read-only, preliminary): the error comes from the ChatGPT connector side (cloud session to the local MCP server dropped/expired, or the server restarted) and alone proves no code defect in either repo. Reference session model: loopback panel on hashed port + `session.json` (pid + bearer hash). Next read-only steps: local stdio `initialize`/`tools/list` against the ORIGINAL server, session.json pid liveness + port bind check (redacted, no secrets in artifacts). No standalone checkout/service change without a separately scoped authorized task.
- Web port: ACKit Desktop has no web port by design (ADR-0036); `ackit dashboard` is a separate localhost-only report server, not part of Desktop. No port will be added for the symptom; help/status/docs will state native-only explicitly.
- Local MCP connector diagnosis 2026-11-28 (read-only; reference at `c399fd3`, clean; nothing altered, no process touched, no secret logged): `node control/manage.mjs status` in the reference checkout → `fetch failed` exit 1; `session.json` present (167 B, not a symlink) but recorded PID dead and loopback port closed → the registered standalone operator is STOPPED. Two `./mcp/server.mjs` + `server.bundle.mjs` node processes (PIDs 12584/29528, started 10:07) exist but those entry files do not exist in the reference checkout, so they belong to an unknown working directory and cannot be the registered operator. Conclusion: `McpServerError: Session terminated` is consistent with a stopped operator / terminated connector session, not proof of a code defect in either repo; local stdio health of the ChatGPT-attached server was not probed (spawning it could disturb live state). Safe repair (user-controlled only): `git pull --ff-only origin main` then `scripts\start-gui.ps1` (per its README) or `node control/manage.mjs start`, then re-run `manage.mjs status` (expect running) and reconnect in ChatGPT. No new task: no defect found. ACKit direct (22) / managed (43) profiles stay verified by the repo suite, not by hosted calls.
- `[~]` implementation plan: C# WinForms GUI-subsystem `Settings` helper, digest-pinned beside `Approval.exe` reusing its patterns (stdin JSON, stdout result, `--validate` layout check, TR/EN/DE catalog, dark/light/high-contrast, no secrets in argv/logs); lifecycle `spawn()` detached + single-instance focus, TS validates + persists via `saveRules`/`saveAccess`/`saveCategories`/`setAutostart`/`setAutoUpdate`; tray `open`/double-click/`permissions`/`audit`/`approvals` route to it; delete the `spawnSync` MessageBox path; regressions on the real launch path (no console-subsystem child, heartbeat alive during modal, focus/save/cancel/persist/revoke round-trips, spaces/Turkish paths). No new framework/dependencies; MIT attribution preserved.

Round-6 implementation evidence 2026-11-28 (same branch, HEAD `ea42969` + working tree):

- `native/Settings.cs` (new, ~700 lines) + `native/settings.manifest`: WinForms GUI-subsystem form with Settings/Permissions/Pending/Audit tabs, stdin-JSON snapshot → modal form → single-line stdout JSON result, `--validate` layout check, TR/EN/DE catalog labels, dark/light/high-contrast, no secrets in argv/logs. Compiles clean under pinned `csc.exe` (C# 5-compatible subset); PE subsystem = 2 (GUI); `--validate` → `validated` exit 0 on a Turkish fixture snapshot.
- `native-build.ts`: digest now covers all four native files (combined `loadedNativeDigest`); per-helper pinned digests; `compileNativeSettings`/`buildNativeSettings`/`settingsExecutable`; `prepare()`/`stampStaleReason()` validate both exes; `prepare-native.mjs` builds + GUI-validates both (`approval-e53b…` + `settings-e53b…`).
- `src/settings-ui.ts` (new): `settingsSnapshot()` from verified live stores, ASCII-escaped stdin, `launchSettingsForm()` (GUI spawn, non-blocking, single-instance, bounded stdout, malformed-output rejection), `applySettingsResult()` (idempotent autostart/auto-update, atomic `saveRules`, per-item broker `decide`, collected problems, no silent partial saves).
- `lifecycle.ts`: tray `open`/double-click + `permissions`/`audit`/`approvals` route to the native form; `spawnSync` MessageBox path + `dialogDetail` deleted; source-guard regression asserts no `MessageBox`/`spawnSync(` in `lifecycle.ts`.
- Tests: new `settings-ui.test.ts` 8/8 (snapshot, ASCII protocol + save apply, real broker approve-once through consent path, invalid-rules rejection, cancel quiet, malformed-output rejection, single-instance, spawn-failure, GUI subsystem + `--validate`); `native-build` 9/9; lifecycle 13/13. Catalog +3 keys (`Ayarlar zaten açık.`, `Ayarlar kaydedildi.`, `Yalnızca Windows.`) in tr/en/de (172 each); THIRD-PARTY-NOTICES + README updated (native-only, no web port by design).
- Reference checkout untouched (read-only survey only); user-owned processes/state untouched (PID 9192 + TEMP dirs observed, never signaled).

Round-6 final gates 2026-11-28 (HEAD `9394c5e` + task-note edits only; branch `feat/unified-local-toolkit`, Windows 11 x64, Node 26.13.1, pnpm 11.22.0 native):

- `install --frozen-lockfile` 0 · `lint` 0 (427 files) · `format:check` 0 (404) · `typecheck` 0 · `gen:schemas` 0 (no drift; tree clean) · `build` 0.
- Full `pnpm test --maxWorkers=2`: **154 files passed, 913 passed + 5 skipped, 0 failed** (~445 s). Delta vs prior 153/901: +8 `settings-ui.test.ts`, +2 native-settings build/stale tests, +1 CLI restart test (lifecycle 13).
- `smoke:cli` PASS · `smoke:action` PASS · `smoke:package` PASS (0.5.5 tgz; the `task-error` line is the expected TASK-0114 blocked-gate notice from the consumer, not a smoke failure) · packed desktop consumer 1/1 inside the suite · `scan --ci` 0 (readiness 98, same pre-existing HIGH duplicate-content note) · egress PASS (281-file scope, dashboard loopback exception documented) · hygiene clean · `config check` OK · `doctor` green · `task doctor` OK · `skills validate` 4/0 · `instructions` 0 (only fixture-shadow notices) · `drift check-active` 0 · `git diff --check` 0.
- Skips (5, with reasons): 2 headless-gated native UI (approval popup, DPAPI vault need visible session) + 3 pre-existing (unchanged).
- Still outstanding (user/infra-gated, not claimed): visible Settings-form smoke on the final build, macOS/Linux runtime, exact-head CI.

Round-7 evidence 2026-11-28 (same branch, HEAD `a4686be` + working tree):

- Evidence registry: `evidence sync TASK-0120` → 5 criteria; `evidence verify` AC-001/AC-002/AC-005 with observed test refs; `evidence validate` correctly still fails on AC-003/AC-004 (visible-form smoke outstanding) — registry now matches reality: 3/5 verified.
- Durable skill lesson (no new skill): appended "Native GUI acceptance…" rule to `templates/skills/ackit-workflow/references/task-lifecycle.md` (templates-first; managed copies track builtin so `sync` stays green — `sync --dry-run` shows only the 3 pre-existing user-owned refusals; `skills validate` 4/0; `skills-parity.test.ts` 10/10 pass).
- Extension gates (untouched by desktop changes, verified anyway): `lint` 0 · `typecheck` 0 · `build` PASS (0.5.5 bundle) · `test:unit` 8 passing.
- Reference checkout still `c399fd3` clean; live operator/install untouched.

Round-8 evidence 2026-11-28 (same branch, HEAD `1cfd491` + working tree):

- `ackit-desktop help` now states native-only explicitly ("tray Settings opens a WinForms window; there is no web port by design"); leak/branding sweeps over the new/changed files clean (only required MIT attribution mentions `chatgpt-local-mcp`).
- Re-ran affected suites after the help note: lifecycle 13 + settings-ui 8 + cli-entry 2 + tray 7 = 30/30 green; desktop typecheck/build 0.
- Minimal visible smoke checklist for the user (isolated state, no autostart changes, stop afterwards):
  1. `$env:ACKIT_DESKTOP_STATE_DIR = "$env:TEMP\ackit-visible-<tarih>"`; `prepare`; `start`; `status` (running:yes ready:yes).
  2. Tray icon → Settings: a window titled "ACKit Ayarlar" opens (4 tabs), NO blue PowerShell window; open Settings again → balloon "Ayarlar zaten açık." and the same window focuses.
  3. Permissions tab: uncheck one rule → Save → close → reopen → still unchecked; `permissions` CLI shows it disabled (proves shared-store persistence + revocation path).
  4. Check `auto-update` on Settings tab → Save → `status` shows `auto-update: on`; uncheck → off.
  5. Cancel button and window [X]: no changes applied.
  6. Broker stays responsive during the open form (run `status` in another shell while the form is open).
  7. `stop`; remove the TEMP dir. Report any console flash, freeze, or Turkish glyph fault with the exact step.

Round-9 evidence 2026-11-28 (same branch, HEAD `9de0195`, clean tree):

- `checkpoint create TASK-0120` is not recordable: the tool rejects with `pendingWork too_big (max 500)` against this task's size. Not forced; this task file (checklist + evidence + §Round-8 manual steps) is the resumable record. Revisit only if the checkpoint schema is widened.
- Reference checkout re-verified `c399fd3`, clean; no stray `ackit-verify-*`/`ackit-restart-*`/`ackit-matrix-*` TEMP dirs from test runs; user-owned processes/state untouched.

Round-10 evidence 2026-11-28 (same branch, HEAD `211661a` + working tree):

- Settings `--validate` extended to all four tabs (`settings/permissions/approvals/audit`) with Turkish fixture content: 4/4 `validated` exit 0; test renamed to "validates every tab layout"; `settings-ui.test.ts` 8/8 green.
- Reference operator re-check (read-only, redacted): pid still dead, loopback still closed → unchanged, still stopped. No changes to standalone checkout/service.

Round-11 evidence 2026-11-28 (same branch, HEAD `aea5c92`, clean tree):

- `tests/integration/desktop/consumer-install.test.ts` (178 lines, no `runIf`/skip guards, 1 test) ran inside the final full suite: 154 files green ⇒ packed offline consumer proof holds on the final tree (the 5 skips are the 2 headless-gated desktop + 3 pre-existing, unchanged).
- Background-job hygiene: all 3 tracked `pnpm test` jobs show `completed`; no orphan jobs running.

Round-12 evidence 2026-11-28 (HEAD `4556bea`, clean tree): desktop suite re-run green — 12 files, 65 passed + 2 skipped (headless-gated approval/DPAPI); `doctor` green (3 pre-existing user-owned managed-asset conflicts preserved).

Round-13 evidence 2026-11-28 (HEAD `d33764c`, clean tree): historically flaky suites re-run in isolation on the final tree — `handoff.test.ts` 10/10 (~61 s) + `managed-process.test.ts` 2/2 (43 tools, fail-closed revoke) = 12/12 green; confirms the full-suite timeout was load contention, not a regression (same signature as archived TASK-0114 rounds).

Round-17 evidence 2026-11-28 (HEAD `1ca0709`, clean tree): operator-port check — expected loopback port 47866 (derived from runtime-dir hash, no secrets touched) has NO listener; the two unknown `./mcp/server*.mjs` processes (12584/29528) hold NO listening sockets, so they cannot be the registered operator either. Connector `Session terminated` remains explained by stopped operator; untouched.

Rollback: `git revert` TASK-0120 commits newest-first; remove disposable state dirs; `task doctor` + `git status --short --branch` clean; TASK-0114 linkage unchanged; master/source/live-install/remote refs untouched.

(pending — record exact commands, exit codes, counts, observed UI vs outstanding human/platform checks, HEAD, and safe user verification commands; keep TASK-0114 blocked until exact-head CI + visible Windows UI + macOS/Linux runtime evidence pass or authorized scope decisions are recorded through governance.)

Privacy follow-up (completed 2026-11-30 under TASK-0121, narrow maintainer-approved scope): branch-only absolute source-checkout paths fixed at their 3 source commits via disposable-clone cherry-pick replay; redundant tip-redaction commit superseded with its sanitized note preserved so the final tree is byte-identical to the pre-rewrite sanitized tip. Merge base and all other refs/tags unchanged; old leaking commits are not ancestors; `fsck`/`diff --check`/`doctor`/`task doctor`/`scan --ci` green. Residual exposure (unreachable copies, cached views, external clones) documented in TASK-0120; no credentials found. TASK-0120 acceptance status unchanged.

Round-18 evidence 2026-11-30 (privacy rewrite verified, then evidence commit; clean tree, in sync with remote): history rewrite pushed with branch-specific expected-SHA force-with-lease after zero-drift recheck; `ls-remote` plus independent fresh clone confirm the new tip, unchanged base, and untouched companion branch/tags. Built CLI gates re-run green on the sanitized tree.

Round-19 evidence 2026-11-30 (Phase 2 isolated tray-disease reproduction, sanitized; no user paths, no live-install contact): detached resident in a unique isolated state dir reports running+ready with a live session and a fresh per-tick tray state file, and exactly one owned PowerShell helper child. Direct probe of the real Windows PowerShell 5.1 helper with a fixture state file shows the exact `ready` handshake bytes (ASCII, newline-terminated) accepted by the Node parser, empty stderr, and a living helper. Corrupting the published state file proves the diagnostic black hole: the helper stays alive with zero stdout/stderr output while its timer swallows the read failure, so the rendered menu can sit stale (initially Off) forever with no signal to Node (whose own publication errors are likewise swallowed and whose stderr pipe is ignored). `launchDetached` polls broker/session only and `startTray` returns after one best-effort publish without awaiting the helper handshake, so CLI ready does not imply tray UI ready. Clean stop verified by session identity: running/ready drop, resident exits, no orphan helper, session file removed (matching the user's later empty-state observation as the stopped state, not a crash signature). Owned probe artifacts removed; live fallback install untouched; no login entries changed. Visible Off-rendering plus dead-click confirmation still requires an interactive desktop human check; automated regressions will cover the handshake, parser, timer-error surfacing, and dispatch path headlessly.

Round-20 evidence 2026-11-30 (Phase 3 fixes, sanitized): smallest safe corrections applied on the production paths. `tray.ts` captures bounded helper stderr, reports first publication failure, exposes `whenReady`/`uiState` (`starting`/`ready`/`failed`/`unavailable`), kills the owned child on timeout/exit, accepts the `tray-error` diagnostic line without dispatching, keeps the strict action allowlist, and distinguishes broker vs UI readiness. `tray-windows.ps1` shares one `Emit-Action` emitter between menu clicks and double-click, emits `tray-error` from the timer catch instead of staying silent, and adds a test-only `-TestDispatch` switch that proves real `PerformClick` event binding plus timer-independent stdout emission headlessly (normal path unchanged; Unicode/brand/no-console-flash preserved). `autostart.ts` replaces the synchronous `reg.exe` call with a bounded async read (5 s timeout, 8 s TTL cache, in-flight dedup, defined fallback, owned-entry guard kept). `legacy-producer.ts` publishes the native choice only after broker `decide` succeeds and denies on any `decide` failure (fail-closed). `lifecycle.ts` stops heartbeat plus legacy producer plus in-flight approvals on stop, initializes `canRestart` for live residents, tracks explicit tray UI state persisted for out-of-process `status()`, and documents detached readiness as broker-only. `cli.ts` prints the explicit `tray:`/`Tray:` UI field. Failing-before/passing-after regressions exercise production paths: exact captured `ready` bytes plus chunk splits, pre-ready/unknown-line handling, `tray-error` surfacing, exit/timeout fail-closed with owned-process cleanup, real `PerformClick` dispatch of all 11 actions plus double-click path, slow/hanging `reg` non-blocking behavior, revoked-broker deny (never `once`), stop fail-closed with frozen heartbeat, and `noTray` reporting. Focused results: desktop unit suite 12 files, 77 passed + 2 skipped (headless-gated approval/DPAPI); tray 12/12; autostart+legacy+lifecycle 27/27; typecheck, biome lint/format, and build green. Full suite plus remaining gates in progress; draft PR for exact-head CI to follow with observed job results.

Round-21 evidence 2026-11-30 (exact-head CI failures, root-caused, fixed): draft PR CI on the sanitized head showed 7 failing jobs, all branch-introduced (master CI green), in 3 independent causes. (1) Ten test files hard-coded a machine-specific Windows scratch drive in `scratchRoot`/`scratchBase`; GitHub runners lack that drive so every `beforeEach` mkdir failed (`ENOENT mkdir '\\?'`), failing 40 tests across documents, policy-core, process, legacy-producer, and six managed MCP suites on Windows. Fix: policy-compliant scratch helper (runner temp on CI Windows, shared public-profile base otherwise, `os.tmpdir()` on POSIX, `ACKIT_TEST_SCRATCH` escape hatch) with no hard-coded drive; policy boundary untouched (verified the rejection is by design: home-nested and AppData-contained roots). (2) Four `settings-ui` tests failed on Linux/macOS with the production "Windows only" gate firing before the injected spawn mock. Fix: injectable `platform` option on `launchSettingsForm` defaulting to the real platform (same pattern as the tray host), production behavior unchanged, tests pass `win32` to exercise the real spawn/parse/apply path. (3) `package-smoke` on Linux/macOS failed resolving the npm CLI (`no verified npm-cli.js`): the PATH probe missed the hosted-toolcache layout (`bin/npm` resolving beside `lib/node_modules/npm`). Fix: added that candidate layout; Windows resolution path unchanged. Local proof: affected suites green (desktop unit 12 files 77 passed + 2 skipped; managed integration 11 files 33 passed; settings-ui 8 passed headless), typecheck and biome clean. Full suite plus remaining gates re-run next; push and re-observe exact-head CI.

Round-22 evidence 2026-11-30 (CI round-2 analysis, all platforms green except 4 macOS/Linux settings-ui failures): Windows fully green (both nodes), all package-smokes green, self-scan/action/extension green. Remaining failures all in `settings-ui.test.ts` on non-Windows: the tests inject a mock spawn but the production platform gate and GUI-exe resolution run before it, so Linux/macOS report the (correct) Windows-only/spawn-failure paths instead of exercising the mocked round-trip. Fix: same established seam pattern — injectable `platform` (default real platform, gate behavior unchanged in production) plus injectable `exe`/`isGuiExecutable` (default real resolution/validation), with the 7 call sites passing `win32` plus fixture exe; one new test locks the preserved off-platform refusal. Local proof: settings-ui 9/9, desktop unit 12/12, typecheck and biome clean. Push and re-observe exact-head CI.

Round-22b evidence 2026-11-30 (macOS root-cause, same PR scope): the two macOS-only local-tools failures (`documents` UTF-8 round-trip, `policy-core` canonical root) pre-date the scratch-base fix (they failed with hard-coded `/tmp` too). Cause: macOS `/tmp` is a symlink to `/private/tmp`, while `LocalCore.open` resolves roots with realpath — tests built absolute paths from the lexical base, so the resolved root never contained them and policy denied with `INVALID_ARGUMENT`. Fix: canonicalize the scratch base with `realpathSync` (fallback to lexical) after the runner/OS selection, so test paths always match the resolved root the product enforces. No product change; policy untouched. Local proof: unit 35/35 across the five touched files, managed integration 33/33, typecheck and biome clean.

Round-23 evidence 2026-11-30 (exact-head CI round 3: 12/13 green; one flake isolated and fixed): `verify windows-latest / node-24` reported all 154 files / 928 tests passed, then failed the job on an unhandled `Approval already resolved` (broker exclusive-create race) surfacing after the suite. Root cause in production code: the approval notifier floated the native-result promise and awaited `decide` inside the fulfillment handler with no rejection path, so any lost race (expiry, sweep, cancel, or a competing decision resolving first) became an unhandled rejection instead of the existing fail-closed `onError` path. Fix: catch the late `decide` failure and route it through `onError` when the dialog is still current; unvalidated choices still never publish. Regression added: stale-request decide rejection triggers exactly one `onError`, publishes nothing, captures zero unhandled rejections, and the next item still shows. Proven failing-before (stashed fix: 1 failed) and passing-after (3 passed + 1 platform skip). Desktop unit suite re-green 12 files / 79 passed + 2 skipped; typecheck and biome clean.

Round-24 plan 2026-11-30 (P0 stabilization from ACKIT-DESKTOP-RUNTIME-EVIDENCE, sanitized; user `windowsHide: false` visibility fix preserved at HEAD `5b6108d`): (1) language value bug `ui.strings["language"] ?? ui.language` shows `Dil` as value — send real locale code + display name; (2) tray `state publication failing` black box — capture OS error code/operation (write/rename/unlink/read), bounded retry/backoff, reader retry, no spam; (3) `settings-ui` stderr drain + snapshot-reject detail + C# `catch { return 1; }` must not swallow diagnostics (bounded redacted stderr, typed exit codes); (4) single-instance focus + requested-tab routing — real HWND/process-identity focus, restore, tab select, no infinite `already open` lock, no silent content loss; (5) `Shown`/visibility handshake so process-started != form-shown; detached `stdio: ignore` keeps bounded/redacted local diagnostics. P1 modern panel tracked in TASK-0122, workspace/scope matrix in TASK-0123 (both depend on TASK-0120). No remote/push/release; TASK-0114 stays blocked.

Round-24 implementation 2026-11-30 (branch `feat/unified-local-toolkit`, Windows 11 x64, Node 26.13.1, pnpm 11.22.0 native; base HEAD `5b6108d`, sanitized, no user paths/secrets): P0 fixes on production paths, no layout redesign (P1 owns that). `settings-ui.ts`: language now `ui.language` locale code (never the display word; `Dil`/`Language`/`Sprache` stay labels) + `defaultFocus` owned-pid `SetForegroundWindow`/`ShowWindow(9)` via exact-argv `powershell.exe` (5 s bounded, `windowsHide:true`, numeric pid only, false on non-win32/missing pid, injectable `focusFn`); second open focuses + reports `Ayarlar zaten açık.` on success vs `...: Yerel işlem başarısız` on focus failure (never claims success); `active.tab` tracked/cleared; bounded 2048 stderr drain + snapshot/stdin error capture surfaced as `: <detail>` (160-200 chars, single-line). `tray.ts`: publication now reports `(op:code)` + 120-char message, single bounded 50 ms retry for transient `EPERM`/`EBUSY`/`EACCES`/`EMFILE`, first-failure-only report (no spam), success resets. `native/Settings.cs`: unhandled catch writes `settings failed: <TypeName>` to stderr (ASCII, no paths/tokens/content) then returns 1; exit 2/3/4 preserved. Tests: new `settings-ui` +4 (locale-code never display word, focus-true quiet already-open, focus-false distinct failure, stderr detail on malformed output) + new `tray` +1 (file-as-dir publish reports operation/code); desktop unit 12 files 84 passed + 2 skipped (headless-gated approval/DPAPI); `native-build` 9/9; rebuilt helpers via `prepare-native` exit 0, GUI `--validate` 4 tabs green. Gates: `lint` 0, `format:check` 0, `typecheck` 0, `build` 0, `doctor` green, `task doctor` OK, `scan --ci` 0 (readiness 98), `git diff --check` 0. New tasks via repo CLI: TASK-0122 (P1 panel, depends TASK-0120), TASK-0123 (workspace/scope matrix, depends 0120+0122). Visible focus/tab switch, detached GUI visibility, tray publish under real contention, and full suite + exact-head CI remain NOT VERIFIED; TASK-0114 stays blocked.

Round-24 verification 2026-11-30 (HEAD `0a6748b`, same branch/platform): full `pnpm test --maxWorkers=2` exit 0 — 154 files passed, 932 passed + 5 skipped (delta vs Round-23 928: +4 settings-ui P0 regressions +1 tray op/code regression; skips unchanged: 2 headless-gated desktop + 3 pre-existing). `smoke:cli` PASS · `smoke:package` PASS (0.5.5 tgz; TASK-0114 blocked-gate notice is expected consumer output, not a smoke failure) · `smoke:action` PASS · `config check` OK · `doctor` green (3 pre-existing user-owned asset conflicts preserved) · `task doctor` OK · `skills validate` 4/0 · `instructions` 0 (4 provider shadows noted, no change) · `scan --ci` 0 (readiness 98, same HIGH duplicate-content note) · `git diff --check` 0 · tree ahead of origin by 1 (local commit only, no push). Still NOT VERIFIED (user/infra-gated): visible Windows focus/tab + detached GUI + tray contention soak, macOS/Linux runtime, exact-head CI.
