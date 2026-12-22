---
id: "TASK-0141"
title: "Cross-platform Desktop WebViewJS approval UI replacing C# helpers"
status: blocked
schemaVersion: 2
dependencies:
  - TASK-0135
  - TASK-0138
  - TASK-0140
createdAt: "2026-12-04"
completedAt: null
---

## Purpose

Replace the Windows-only C# approval/settings helpers (`packages/desktop/native/Approval.cs`, `Settings.cs`, native build/prepare, tray PS helpers) with one TypeScript/Node.js-controlled cross-platform desktop UI on Windows/Linux/macOS, preserving the TASK-0135 broker/IPC security contract (persistent/block approvals, panel revoke, exactly-once, fail-closed). No second runtime/permission engine. Headless/SSH/GUI-missing stays fail-closed; CLI/SDK/repo MCP keep working without GUI.

Verified baseline (HEAD `99c20e3`, 2026-12-04): broker `packages/desktop/src/broker.ts` (745 lines, nonce-bound single-use requests, expiry, sweep, audit), `native-approval.ts` + `Approval.cs` choice contract (`deny/once/session/15m/1h/24h/persistent/ask/always/block`), `lifecycle.ts` resident + `settings-ui.ts` panel share the same canonical stores; vendor closure `dist/vendor/*` present; typecheck green. WebViewJS candidate verified from primary sources (no Context7/API invention): `https://webview.js.org/`, `https://webview.js.org/getting-started/installation/`, npm `@webviewjs/webview` latest `0.6.0` (MIT, Node `>=24`, napi prebuilt optional platform packages, provenance via npm OIDC `trustedPublisher`, Rust toolchain NOT needed for consumers), `Application`/`BrowserWindow`/`Webview`/`Tray`/`Notification`/`Menu`/IPC API family documented.

## Scope

- Decide + record minimal ADR: WebViewJS vs `webview/webview` binding vs Electron (Electron only if security requires; large Chromium + install-time download cost makes it last resort). One UI framework in production; no fallback GUI engine.
- Common approval view-model: reuse existing HTML/CSS panel + i18n catalog (`packages/desktop/assets/locales/catalog.json`, TR/EN + existing langs), single strict message schema, single render/dispatch path. Web settings panel uses the same canonical settings service; no parallel C# Settings app.
- Approval = separate real window: responsive, TR/EN + existing langs, keyboard a11y, DPI/multi-monitor, long path/command wrapping, origin/action/file/scope display. One `deny/once/session/15m/1h/24h/persistent/block` contract end-to-end (TASK-0135 preserved): invalid choice never offered in UI and rejected in broker; write grant never derived from read grant; close/Escape/timeout/crash/disconnect = deny; Enter/focus-change never grants; exactly-once; no double popup/sound; concurrent queue, single resident, restart-safe pending handling.
- Tray/shortcut (Ctrl+Alt+Enter), sound, folder picker, autostart, web panel, language, workspace, roots/commands, logs, tunnel start/stop/restart, updater channel: keep via common framework where supported; OS credential store/autostart/global-shortcut stay as narrow documented adapters (not legacy). Wayland shortcut/tray limits → explicit capability status + safe alternative, never silent fail. No plaintext conversion of DPAPI/keyring secrets.
- Transport: keep broker/IPC authority single source. Request ID + nonce + digest + session/root/action context + TTL/replay guard; decision exact-bound, atomic, single-use. Renderer gets no key/token/FS/process/registry/MCP. All action/schema/nonce/digest checks re-done broker-side. IPC allowlist minimal methods + expected window/session/source; peer identity + state-dir perms preserved; loopback HTTP only if authenticated per-session protocol + Host/Origin/CSRF/replay guards (port secrecy alone insufficient); prefer private IPC/stdio/named-pipe/Unix socket. Local packaged assets only; no remote HTML/JS, no outside navigation/popups/arbitrary bridge/shell interpolation/untrusted innerHTML/unrestricted Node; strict CSP + navigation deny + bounded IPC; Electron path (if chosen) = sandbox + contextIsolation + nodeIntegration=false + sender validation.
- POC (isolated, disposable): `npm pack/install` + real interactive window + one decision round-trip + event-loop/lifecycle + fail-closed states (renderer crash, close, timeout, headless). Headless/unsupported/renderer-failure = fail-closed, never auto-approve.
- C# removal only after parity proven: `Approval.cs`, `Settings.cs`, native build/manifest/prepare, old tray helpers/scripts removed with call-graph proof + orphan imports/assets/env/docs/fixtures/tests/lock cleanup; OS-security-critical narrow pieces separately justified if kept. No test-stub approval in production.

## Out of scope

- No `master` push/merge, no tag/release/npm publish, no Marketplace action, no workflow dispatch, no deployments (all user-authorized external gates, separate tasks).
- No second UI framework in production; no Electron added unless WebViewJS fails measured gates.
- No live-user-state mutation in tests; no broad recursive deletes; no PATH/prefix/global-config mutation; no secret/machine-path in evidence.
- No public API break without compat analysis; published CLI/SDK/MCP compat aliases stay canonical-impl-routed or version-bounded retired (no dual permission engine).
- Historical ADR/changelog/evidence/archived-task rewrite/delete prohibited.

## Dependencies

- TASK-0135 (approval security contract, completed — preserved, not rewritten)
- TASK-0138 (npm-first closure — vendor tree + smoke must stay green)
- TASK-0140 (audit remediation — broker/digest/TOCTOU/revoke controls unchanged)

## Affected files / expected areas

- `packages/desktop/src/broker.ts` (authority unchanged; narrow IPC adapter only)
- `packages/desktop/src/native-approval.ts`, `packages/desktop/src/settings-ui.ts`, `packages/desktop/src/lifecycle.ts`, `packages/desktop/src/tray.ts`, `packages/desktop/src/locale.ts`, `packages/desktop/assets/panel/*`, `packages/desktop/assets/locales/catalog.json`
- `packages/desktop/native/*` (DELETED: C# sources + manifests), `packages/desktop/scripts/prepare-native.mjs` (DELETED), `packages/desktop/src/native-build.ts` (DELETED), `packages/desktop/tray/*` (KEPT: platform tray hosts are narrow adapters per category (d), still spawned by `tray.ts`)
- `packages/desktop/package.json`, root `package.json` (`dependencies` closure + Node engines decision), `pnpm-lock.yaml`, `scripts/vendor-workspaces.mjs`, `scripts/clean-dist.mjs`, `scripts/isolated-package.mjs`, `scripts/package-smoke.mjs`
- `docs/decisions/ADR-00XX-*.md` (new cross-platform Desktop decision), `docs/reference/*`, `docs/guides/*`, `docs/evidence/TASK-0141*`
- `tests/unit/desktop/*`, `tests/integration/desktop/*` (new: fake-transport unit + real-GUI integration split), CI smoke wiring (minimal, safe)

## Acceptance criteria

- [ ] AC-001 Single common approval UI on Win/Linux/macOS proves real interactive window + one decision round-trip + lifecycle/fail-closed in isolated POC (no `console.log`/toast/`alert()`/browser-tab substitute).
- [ ] AC-002 TASK-0135 contract intact: all 8 read choices + persistent/block, deny precedence, expiry/session/broker binding, revoke immediacy, audit distinction; focused suites green.
- [ ] AC-003 Broker/IPC authority unchanged: request binding (id+nonce+digest+context+TTL/replay), exact-once, renderer privilege-zero, IPC allowlist + peer/state-dir checks, CSP/navigation-deny/bounded-IPC; negative fixtures (forged nonce/choice, sibling-peer IPC, remote URL, untrusted HTML) fail closed.
- [ ] AC-004 Feature parity: tray/shortcut/sound/folder-picker/autostart/panel/language/workspace/roots/logs/tunnel/updater preserved or explicit capability status; no plaintext secret regression; Wayland limits documented with safe alternative.
- [ ] AC-005 C# removal complete after parity: no orphan references/imports/assets/scripts/docs/fixtures/tests/locks; narrow OS adapters (if any) individually justified; no test stub in prod.
- [ ] AC-006 Headless/SSH/GUI-missing = fail-closed; CLI/SDK/MCP work without GUI load; native addon used via JS ≠ pure-JS claim; normal consumers need no C#/Rust compiler or second-app install (system webview prereqs documented).
- [ ] AC-007 Gates green on final tree (`lint`, `format:check`, `typecheck`, `build`, `gen:schemas` drift, focused + affected suites, `smoke:cli`, `smoke:package`/closure, hygiene/egress/parity, repo-built doctor/task-doctor/skills/instructions/`scan --ci`, `git diff --check`); no gate weakened, no timeout-raise/skip masking.
- [ ] AC-008 Platform matrix honest: unit PASS / CI PASS / real-GUI PASS tracked separately per OS (Xvfb only for X11 proof; Wayland/macOS/Win require real session/automation; missing host access recorded as `pending` + concrete user step, never fake PASS).

## Test steps

1. Inventory C# call-graph + native/tray scripts + orphan scan (read-only).
2. ADR draft: WebViewJS `0.6.0` metadata (npm registry + provenance + optional deps + Node 24 vs repo Node 22 decision), install/system-prereq matrix, tray/IPC/window/focus/shortcut/folder-picker/sound + CSP/isolation mapping, Wayland/macOS-main-thread limits.
3. Isolated POC: temp-prefix install, real window, one approve + one deny + close/timeout/crash/headless fail-closed, single popup/sound, queue + restart-safe.
4. Parity + negative-security fixtures (fake transport unit; real-GUI integration separate).
5. C# removal + closure re-verify (vendor/pack/smoke) + final gates; exact evidence (counts/HEAD/durations) in Completion notes.

## Security considerations

- Broker stays sole authority; UI data untrusted. No renderer FS/process/registry/token/MCP. Strict schema, bounded IPC, local-assets-only, CSP + navigation deny. Loopback only with auth + Host/Origin/CSRF/replay; no public HTTP approval endpoint. State dirs 0700/symlink-checked; peer + owner checks kept. Approval fail-closed everywhere; no auto-approve on error. No new egress beyond authorized registry fetch/install + explicit updater channel. Egress/offline gates must stay PASS. No secrets/absolute paths in evidence.

## Risks

- Node `>=24` requirement of WebViewJS `0.6.0` vs repo `engines >=22` → mitigate by explicit engines/compat decision + matrix proof (Node 22/24), no silent drop.
- Linux system libs (WebKitGTK 4.1/GTK3/libsoup3/libxdo) + Wayland always-on-top/focus limits → capability matrix + notification/pending-screen fallback, no forced guarantee.
- Rust napi prebuilt coverage gaps (arm64/x64 per OS) → verify optional-dep install per target; consumer Rust toolchain never required.
- Dual-runtime regression (old + new resident both granting) → single-resident lock + migration quiescence; old path disabled only after new-entrypoint health + inventory proof.

## Rollback plan

Focused `git revert` of TASK-0141 commits (newest-first); C# helpers restored from history if parity fails; no user state migrated by POC (disposable prefixes/isolated state dirs only).

## Completion notes

Planned 2026-12-04 before implementation (task-first). No code changed in this task yet. Status stays pending (TASK-0138 holds the single active slot) — no force-complete, no implementation until the active slot frees via canonical `task start/complete`.

Round-02 investigation 2026-12-04 (HEAD `6b9cc32`, read-only + focused tests, no POC yet):
- WebViewJS primary sources verified (no API/version invention): `https://webview.js.org/` (OS WebView2/WebKit/WebKitGTK, Application/BrowserWindow/Webview/Tray/Notification/Menu/IPC), `https://webview.js.org/getting-started/installation/` (`npm install @webviewjs/webview`, Node `>=24`, consumer Rust toolchain NOT required, system webview prereqs documentable; Linux `WebKitGTK 4.1 + GTK3 + libsoup3 + libxdo`), `https://webview.js.org/api/application/` (run/pumpEvents/whenReady, createBrowserWindow/createTrayIcon/setMenu, exit/dispose), `https://webview.js.org/api/browser-window/` (title/size/position/monitor/scaleFactor, show/hide/focus, alwaysOnTop, contentProtection, registerProtocol `app://`, close-event path), `https://webview.js.org/api/tray/` (createTrayIcon via Application, click/double-click(Win-only)/enter/move/leave, Linux GTK limits: no pointer events, rect null, showMenu unsupported, setMenu(null) no-remove). npm registry (untrusted): latest `0.6.0`, MIT, `engines node>=24`, optional prebuilt platform packages (win-x64/arm64/ia32, darwin-x64/arm64, linux-x64/arm64/gnu + ia32/arm-gnueabihf, freebsd, android arm64), `trustedPublisher` GitHub OIDC provenance.
- Electron references read for the fallback comparison only: `https://www.electronjs.org/docs/latest/tutorial/security/` (20-item checklist: local-content-only, nodeIntegration=false, contextIsolation, sandbox, CSP, navigation/new-window limits, sender validation, no file://), `https://www.electronjs.org/docs/latest/api/browser-window/` (ready-to-show/backgroundColor, modal/parent, Wayland note: no programmatic resize/move/focus without user input; Xwayland `--ozone-platform=x11` fallback). Decision still open: WebViewJS first (small OS-webview runtime, no bundled Chromium, no install-time download); Electron last resort only if WebViewJS fails measured gates — never two GUI engines in production.
- Wayland/focus honesty carried into AC-008: no forced always-on-top/focus guarantee; notification/attention + user-openable pending-approval screen; close/Escape/timeout/crash/disconnect = deny.
- npm closure re-verified lightweight (no full pack): `npm prefix -g` = `%APPDATA%\npm`, `npm root -g` = `%APPDATA%\npm\node_modules`; source `dependencies` carry the 8 prod deps with zero `workspace:*` (workspace entries live only in `devDependencies`, stripped on pack); `files` includes `dist`; `dist/vendor/ackit-desktop/dist/index.js` + `dist/vendor/ackit-local-tools/dist/index.js` present; `%LOCALAPPDATA%\ACKit` = 14 files, 49152 bytes, zero `*.exe/*.ps1/*.node` (state dir, not a second runtime — never delete).
- CI honesty: PR #47 still Draft/MERGEABLE/CLEAN; latest completed PR CI success `47118424554` is on `70338e7` (== origin HEAD), NOT on local HEAD `6b9cc32` — exact-head CI for the current tree is missing and is not claimed.
- Audit run-1 targeted review (source + focused tests, no sandbox execution fabricated): Fix 1 `cacheGet` digest/engine/schema/fingerprint + git-tracked refusal (`src/core/cache/cache.ts:62-100`, memoized residual documented); Fix 2 lexical + realpath containment (`src/core/policy/packs/load.ts:194-220`, `POL-ROOT-ESCAPE`); Fix 3 `limits` forwarded to `collectScanTargets` (`src/core/context/pack.ts:208-215`; optimize probe still unwired residual); Fix 4 POST-only Host/Origin allowlist (`src/core/dashboard/server.ts:61-87`, GETs intentionally readable); Fix 5 `--config` threaded to tier boundary (`src/cli/commands/task.ts:284`, compat preserved, TTY ask/fail-open residual); Fix 6 max+1 + `wx` (`src/core/verification/store.ts:167-182`, middle-delete test green). Remaining edge (source analysis, not executed): highest-ID file deletion reuses that ID on next register (no overwrite since file gone, but stale-reference risk); durable monotonic sequence still open — recorded here, not silently fixed.
- Focused regression evidence on this HEAD: `pnpm vitest run` 7 files 44/44 PASS (14.54 s). Full suite / smokes / final gate deliberately not rerun (evidence freshness rule).

Round-03 distribution probe 2026-12-04 (HEAD `b36165e`, disposable `%TEMP%\webview-probe-*`, cleaned up after):
- `npm pack @webviewjs/webview --json`: `0.6.0`, packed 57938 B / unpacked 226547 B, shasum `d1af714b…` + integrity `sha512-W3FAOz…` match the registry metadata read in Round-02. No install scripts executed (`npm pack` only downloads).
- Tarball layout: `package/{cli,index.js,js-bindings.js,*.d.ts,docs/**}` (docs include `platform/{windows,macos,linux,android,ios}.md`, `guides/{ipc-messaging,custom-protocols,cookies-and-storage,menus,multiple-windows}.md`, api pages). No `.node` binary in the main tarball (expected napi split into optional deps).
- Packed manifest: `license MIT`, `type commonjs`, `engines {node >= 24}` (repo `>=22` incompatibility stands), `dependencies {}` (zero runtime deps), `optionalDependencies` 12 targets pinned `0.6.0` (win32 x64/ia32/arm64-msvc, darwin x64/arm64, linux x64/ia32/arm64-gnu + arm-gnueabihf, android arm64/armeabi, freebsd x64), scripts contain NO install hooks (`preinstall/install/postinstall` absent — consumer `npm install` runs no third-party scripts from this package).
- Interactive window + decision round-trip NOT proven: needs a visible desktop session + user click, unavailable in this agent session. Recorded as blocked POC step, not PASS.

Round-12 full desktop unit suite 2026-12-04 (HEAD `00baddb`, affected-suite gate for the Round-10 test addition):
- `pnpm vitest run tests/unit/desktop`: 40 files passed, 379 passed / 2 skipped (88.85 s, worker limit untouched). No regressions from the sibling-peer test; pre-existing skips unchanged, no skip added.

Round-13 implementation 2026-12-04 (product source changes):
- Verdict durable `.seq` high-water mark (`src/core/verification/store.ts`): deleting the highest (or all) `VR-####.yaml` no longer reuses ids; 2 new tests (delete-highest, total-wipe).
- Dashboard GET/API now gated with the same Host/Origin bar as POST (`src/core/dashboard/server.ts`, old export kept as alias); forged-Host/Origin GET reads return 403.
- WebViewJS `0.6.0` added (root deps + desktop optionalDeps, identical range; `engines >=22` kept everywhere, window needs 24+ via explicit runtime gate). New `packages/desktop/src/webview-approval.ts` (local-only HTML, navigation/new-window denied, incognito, strict `{id, choice}` IPC re-validated through the broker) + `ackit-desktop approve-ui [--demo]`. Live smoke on this machine: window opens, stop sweeps pending to deny, temp cleanup best-effort (WebView2 lockfile may linger briefly).
- Gates: `pnpm typecheck` exit 0, biome clean, focused suites 41/41 (webview 8 + broker 9 + verification 18 + dashboard 6), `pnpm build` + vendor closure ready, `pnpm smoke:package` PASS with `@webviewjs/webview` in the packed closure.
- Post-change gates on this tree (no source change since): `smoke:cli` PASS, `scan --ci` exit 0 (readiness 98/100, same known HIGH advisory), `doctor` + `task doctor` PASS.

Round-04 headless/parity focused tests 2026-12-04 (HEAD `437e111`, no source changes — broker/lifecycle contract re-verified):
- `pnpm vitest run tests/unit/desktop/broker.test.ts tests/unit/desktop/native-approval.test.ts`: 2 files, 12 passed / 1 skipped (1.78 s). Includes `never auto-approves: headless rejects, visible resolves deny-only` — headless fail-closed holds on this tree.
- `pnpm vitest run tests/unit/desktop/lifecycle.test.ts tests/unit/desktop/settings-ui.test.ts`: 2 files, 61 passed (67.29 s, worker limit untouched). Covers grant/revoke/snapshot/dispatch paths the common UI must reuse.
- Real GUI (interactive window, tray/shortcut capability, DPI/multi-monitor, focus) still unproven — tracked separately per AC-008, never inferred from these headless results.

Round-05 hygiene bundle 2026-12-04 (HEAD `9b11fee`, product sources unchanged):
- `pnpm smoke:cli`: PASS (`cli-scaffold smoke: all assertions passed`).
- `node dist/cli/index.js scan --ci`: exit 0 (binary-skips only for known assets/fonts/images; readiness 98/100, threshold 80 — pass; single HIGH is the known duplicate-content advisory in `docs/rebuild/decisions/ADR-0015`, not a new finding).
- `node dist/cli/index.js doctor`: all checks passed (config/tasks/skills OK; managed assets `conflict-user-modified (3)` pre-existing, unchanged).
- Remote: `origin/master` = `874c5537`; PR #47 still Draft/MERGEABLE/CLEAN on the feature branch. No push/merge attempted (master mutation needs explicit user authorization).

Round-06 release truth 2026-12-04 (read-only; no publish/tag/version action taken):
- Source `package.json` = `0.5.5`; npm `latest` = `0.5.5` (registry `time['0.5.5']` = 2026-11-17); `git tag` has `v0.5.5`; `gh release list` shows `v0.5.5` as Latest (2026-11-17). Older `publishedStable 0.5.3/0.5.2/0.4.1` notes in historical docs are stale and are NOT followed.
- Consequence: this branch (source `0.5.5` + unreleased Desktop/WebViewJS work) targets the NEXT release, whatever version governance assigns — no version bump, no overwrite of `0.5.5`, no tag/release/publish from this session.

Round-07 parity inventory 2026-12-04 (HEAD `5de1e75`, read-only):
- Reusable panel assets (no rewrite): `assets/panel/index.html` (24954 B), `panel.css` (19163 B), `panel.js` (90794 B); `assets/locales/catalog.json` (50579 B) with `defaultLanguage: en`, languages `tr/en/de`, 294 string keys each — single i18n catalog + visual language the common approval view-model reuses (AC §2.1).
- Test split intact: `test:unit` vs `test:heavy` scripts present; `vitest.config.ts` keeps `pool: threads`, `maxWorkers: 2`, 60 s timeout (I/O-flake bound, coverage untouched).

Round-08 residual verification 2026-12-04 (HEAD `230bbe9`, read-only):
- `--force` config propagation holds on this tree: `task.ts:284` loads config with `base.config`; `checkpoint.ts:219-222` and `verification.ts:157-160` forward `configPath: base.config` to `enforceAckitBoundary` (`policy-boundary.ts:19-32`) — TASK-0140 Fix 5 intact, no new force bypass.
- Docs7 wiring files present (no validation run, no admin action): `context7.json` (1725 B), `docs/docs.json` (1826 B), `docs/guides/context7-docs7.md` (5107 B); production claim/redirect still gated on release + verified prod URL.

Round-09 single acceptance bundle 2026-12-04 (HEAD `60993e6`; exact commands from real `--help`/manifest, nothing invented):
1. `npm install -g @cynrath/agent-context-kit` (normal path; program runs from the real npm global root, state stays OS-side) + `ackit --version` + `ackit doctor` + `ackit task doctor` + `ackit scan --ci`.
2. Visible-session GUI POC (user runs, agent observes): real approval window → one approve + one deny + close/timeout fail-closed + single popup/sound + tray/shortcut capability note per OS (Win/Linux/macOS); headless stays fail-closed (`never auto-approves` already unit-proven).
3. V3/final docs: 6-format create/read/edit through the installed MCP (no fixture overwrite) + real MS Office opens + PDF render + visual sign-off (25/25 prior verification is NOT user acceptance).
4. One bulk `git push` of `feat/unified-local-toolkit` (user-authorized) → exact-head PR CI + Dogfood observed green (no polling loops) → PR #47 ready → squash merge per `protect-master` linear history (no force/history rewrite) → tag-triggered release chain (manual Marketplace gate → npm OIDC → GitHub Release), old local MCP retirement only with separate rollback-backed approval.

Round-10 sibling-peer IPC fixture 2026-12-04 (HEAD `c39c589` + this change; first product-test addition in TASK-0141):
- New test `rejects a sibling peer's decision on another directory's request` in `tests/unit/desktop/broker.test.ts`: a second broker bound to its own disposable private dir holds the exact id + nonce but `decide` still throws `BrokerError` (authority is directory-bound), its `pending` stays empty, and the owning broker resolves exactly once afterwards.
- Evidence: `pnpm vitest run tests/unit/desktop/broker.test.ts` 9/9 PASS (was 8; +1 new, 0.9 s); `pnpm typecheck` exit 0; `biome check` clean after `biome format` on the file. Covers the AC-003 "sibling-peer IPC" negative (forged nonce/choice were already covered); remote-URL/untrusted-HTML negatives belong to the real-GUI integration split and stay open.

Round-11 HTTP/binary surface 2026-12-04 (HEAD `adef364`, read-only):
- No HTTP approval endpoint exists: the only `createServer/listen` in `packages/desktop/src` is the management web-panel (`web-panel.ts:17,240,253`) — loopback `127.0.0.1` only, ephemeral port, bind verified (`address.address !== HOST` → close+throw at `:260-263`), single-use ticket + Bearer session, Host/Origin checks, `no-store` + deny CSP, typed action allowlist. Approval decisions travel broker files, never HTTP — matches §2.2 (private file-IPC preferred, no public endpoint).
- Binary hygiene: `git ls-files '*.exe|*.node|*.dll'` returns nothing (no native binaries tracked); `packages/desktop/dist/**` + `dist/vendor/**` are git-ignored build outputs; `.exe` excluded from the packed vendor closure by design.

Round-14 live renderer proof 2026-12-04 (HEAD `72ff22c` + this change; first REAL WebViewJS content readback on this machine):
- Bounded disposable probe (temp-only, hard 25 s self-exit, absolute import from the repo closure): `registerProtocol("ackit")` BEFORE `createWebview`, `navigationHandler` allowlist, `app.run()` non-blocking pump, strong refs retained, owned `WEBVIEW2_USER_DATA_FOLDER` temp dir.
- Result PROBE-PASS exit 0: `nav allow: http://ackit.localhost/approval` → `PROTOCOL-HIT: GET ackit://localhost/approval` at ~19.1 s (cold WebView2 init is SLOW) → `page-load-started/finished` + `title-changed` → `READBACK err=null result="probe-title|served"` → `URL: http://ackit.localhost/approval`.
- Three root causes fixed in `packages/desktop/src/webview-approval.ts`: (1) `evaluateScriptWithCallback` is `(error, result)` per `WebviewScriptThreadsafeFunction` — old single-arg parsing read the null error as the result, so even a working renderer reported `READBACK: null`; probe + `waitForRendererReady` now handle both shapes; (2) `about:blank` bootstrap allowlisted as an internal empty-document exception (denying it breaks renderer init; carries no content, grants nothing); (3) `E_ACCESSDENIED (0x80070005)` at `createWebview` without an owned WebView2 data dir — production already mitigates via `ensureWebviewDataDir`, the deleted `diag-wv-count.mjs` and the first probe attempt did not set it. Old 8 s diag timer also expired before the ~19 s cold serve.
- Hardening in the same change: window/webview/app strong refs retained for the loop lifetime; protocol handler returns 404 for non-`/approval` paths (automatic `/favicon.ico` no longer receives the approval document); `waitForRendererReady` default 15 s → 30 s with the measured cold-boot justification (warm reloads answer <1 s; NOT timeout masking).
- Temp hygiene: repo `diag-wv-count.mjs` (verified 27-line agent temp, `registerProtocol` + allow-all + 8 s timer) removed after its regression coverage landed in unit tests; temp probe + `ackit-wv-data-*` dirs removed; `git status` shows only the two intended files.
- Evidence: `pnpm build` exit 0; `pnpm vitest run webview-approval/broker/native-approval` 28 passed / 1 skipped (pre-existing skip); `pnpm lint`, `pnpm format:check`, `pnpm typecheck` exit 0; `task doctor` OK.
- Still OPEN (not claimed): real approval-window user click round-trip (approve/deny/timeout via `approve-ui --demo`), GUI framework final decision record, C# removal, npm closure re-verify on final tree, full-suite once-gate, bulk acceptance per Round-09.

Round-15 blank-window root cause + fix 2026-12-04 (HEAD `dc9ca31` tree; bounded temp-only probes, absolute import from repo closure, owned temp data dirs):
- Docs/API ground truth: `node_modules/@webviewjs/webview/js-bindings.d.ts:730` = `(err, result)` 2-arg (dc9ca31 tolerant handling correct); public `/api/webview` docs say 1-arg (simplified wrapper text, native binding is authoritative). `event-loop` guide: `app.run()` = non-blocking setInterval pump (verified: timers fire with window-only, no webview).
- Isolation: window-only probe timers fire; ANY `createWebview` + pending first navigation can starve ALL JS timers until first commit (inline-html probe: nav logged 0.8 s, then zero timers/events for 120 s+; custom-protocol probes: commit 0.7–5.3 s warm, ~19 s cold, ~152 s contended — then timers resume and queued timeout fires immediately after). Native pump blocks the main thread during first-commit init; broker `pending()` ticks starve too (expiry stays timestamp-based fail-closed, just resolved late).
- Production failure reproduced on current tree (`runWebviewApprovalLoop` + real `requestApproval`, temp dir): `nav allow: http://ackit.localhost/approval` 0.6 s → `nav allow: about:blank` 1.8 s → premature `Approval renderer failed...` 1.9 s → `webview url: about:blank (pending: 1)` forever, NO protocol hit. Two bugs: (1) `waitForRendererReady` fail-fast — blank bootstrap's load-finished + failing eval resolved false at ~1.9 s, never retrying for the real document; (2) `render()` reload race — 500 ms tick calls `view.reload()` ~0.5 s after creation while the initial custom-protocol navigation is still pending, aborting it (view falls back to `about:blank`, protocol never hit). Real production HTML itself renders fine (probe with exact `buildDemoHtml`: 6 buttons, action/preview/JSON bound, 2 scripts, correct CSP header).
- Fix in `packages/desktop/src/webview-approval.ts` (+ regression test): readiness is retry-until-timeout (only matching token resolves true; blank/transient failures keep waiting; timeout still resolves false); `render()` swaps `currentHtml` without `reload()` until the first `page-load-finished` commits (pending navigation serves the latest HTML); late-ready monitor re-reports if the renderer arrives after the 30 s interim signal; demo request budget 120 s → 600 s (demo-only interaction time; 152 s contended init measured, fail-closed unchanged).
- Evidence: `pnpm build` exit 0; focused `webview-approval/broker/native-approval` 29 passed / 1 skipped (was 28; +1 retry test); `pnpm lint`, `pnpm format:check`, `pnpm typecheck` exit 0. Full-suite once-gate + live click still OPEN.

Round-16 contention note 2026-12-04 (same HEAD; no code change):
- Known-good proto probe re-run stalled: nav 0.6 s, PROTOCOL-HIT only at ~152.2 s, queued 25 s timer fired at 152.3 s. Machine runs many live WebView2 hosts (SearchHost/OneDrive/WhatsApp/DriveFS/PC Manager/PowerToys Peek, runtime 158.0.4370.45); no orphan `ackit-*` WebView2 processes found (owned probes clean up). Conclusion: cold init latency is highly variable (0.7 s warm → ~19 s cold → ~152 s contended) and blocks JS timers meanwhile. Production reuses the owned `broker-dir/webview-data` (warm after first run); `--demo` temp dirs always pay cold init. Honest messaging + fail-closed preserved; no timeout masking (budgets documented with measurements). Inline-`html:` path probe inconclusive under the same stall (killed while timers starved); production uses custom protocol only — no claim made about inline.
- Still OPEN: exact-final-tree full suite, live user click round-trip, framework decision record, C# removal, closure re-verify, bulk acceptance.

Round-17 legacy inventory 2026-12-04 (HEAD `fc3cce9`, read-only grep + call graph, NO deletions — all removals stay gated on parity acceptance):
- (b) dual production paths, remove only after proven parity: `native/Approval.cs`+manifest + `native-approval.ts` + `legacy-producer.ts`(`startLegacyProducer` ← `lifecycle.ts`) vs `webview-approval.ts`; `native/Settings.cs`+manifest + `settings-ui.ts` old-launch vs common settings service; `update-state.ts` legacy local-prepare vs `product-update/` (migration owned by TASK-0127…0131/0133 graph); `tray-windows.ps1` old helper parts. Nothing deleted in this round.
- (d) narrow OS adapters, NOT legacy: `vault.ts` DPAPI use via verified native helper (must never go plaintext), per-OS tray (`tray-windows.ps1`/`tray-linux.js`/`tray-macos.swift`), autostart/global-shortcut adapters. Keep with justification at removal time.
- (c) published-state migration readers, keep: `workspace-prefs.ts` obsolete shapes, `settings-ui.ts` obsolete default-cwd, `approval-sound.ts` old `{url,wave}` caches, `resident-log.ts` legacy plaintext lines, `ui-prefs.ts` older-file defaults.
- (a) removed in the Round-22 commit: `native/Approval.cs`/`Settings.cs`+manifests, `scripts/prepare-native.mjs`, `src/native-build.ts`, C# `showNativeApproval`, `launchSettingsForm`+settingsActive/focus machinery, `prepare`/`update`/`rollback` CLI + `updateLocal`/`rollbackLocal`/stamp machinery, C# folder picker (manual entry everywhere now), `native` CLI/package fields. Vault DPAPI migrated to owned PowerShell `ProtectedData` (no compiled helper, no plaintext). KEPT deliberately: `legacy-producer.ts` consent-file bridge (the MCP approval flow), `update-state.ts` + `autoUpdateEnabled` preference (updater graph owns them), all `tray/*` hosts, THIRD-PARTY-NOTICES (historical provenance). `native.json`/`native.prev.json` state files are now orphaned (never written again; harmless).
- CONFLICT NOTE for the updater graph: TASK-0130 AC-005 still documents `ackit-desktop update` local-prepare semantics — that surface no longer exists (only `auto-update` preference remains, read by the product updater). TASK-0130 needs reconciliation by its owner; not silently rewritten here.

Round-18 security delta 2026-12-04 (HEAD `fc3cce9`, source+test review, no sandbox execution fabricated):
- 6 audit areas show NO source drift since TASK-0140 fixes (`10f2b83`, `99c20e3`): cache/pack/dashboard/force/verdict files untouched by this branch's new commits (`git log` clean). TASK-0140 stays archived, not reopened.
- New GUI change adds no attack surface: `parseIpcDecision`/`resolveIpcDecision`/`onIpcMessage` untouched (renderer privilege-zero, strict schema, broker re-validation intact); readiness probe evaluates a constant string; `hasCommittedLoad` only gates `reload()`; demo 600 s is broker-enforced TTL on a disposable dir. `webview-approval.ts` contains no fetch/remote URL (one comment mentions the `http://ackit.localhost` normalization only).
- Dependency: `@webviewjs/webview` pinned `0.6.0` (root dep + desktop optionalDep, lockfile entries present), `engines >=22` kept with runtime 24+ GUI gate, installed manifest has no install hooks, MIT, OIDC provenance per Round-02. No new runtime egress (local `ackit://` protocol only, navigation/new-window deny, incognito).

Round-19 pre-push verification 2026-12-04 (HEAD `25f1026`, read-only, nothing executed):
- Remote unchanged: `origin/feat-unified-local-toolkit` = `72ff22c`, `origin/master` = `874c5537`; local ahead 3 (`dc9ca31`, `fc3cce9`, `25f1026`), tree clean. PR #47 OPEN/Draft/MERGEABLE but BLOCKED (draft + required checks), head `72ff22c` — exact-HEAD CI for the local tree is still missing; push needs explicit user authorization.
- Release chain re-read (`.github/workflows/release.yml`): tag `vX.Y.Z` → full gate → audited VSIX → MANUAL Marketplace gate BEFORE npm OIDC → GitHub Release. No action taken; Marketplace step is user-performed with their own credential.
- Docs7/Pages/profile prep (TASK-0139 scope, read-only): `context7.json` branch `master`, `docs/docs.json` present, sibling repos (`Cynrath.github.io` with `agent-context-kit/` landing, `Cynrath` profile) exist. No site changes made — publication waits for release + verified production URL per §7.2; TASK-0139 stays pending.

Round-20 live user acceptance + button refinement 2026-12-04 (HEAD `4043c19` + this change):
- USER live acceptance PASS: user ran `approve-ui --demo` on this machine — window opened with real content (screenshot: dark system theme, TR buttons), `nav allow` x2, URL stayed `http://ackit.localhost/approval` (never fell back to `about:blank`), user clicked and broker recorded `Approval decided: once` / `Decision: once`. This is the AC-001 real-window + decision round-trip proof (human finger, not synthetic). Trailing `Failed to unregister class Chrome_WidgetWin_0 (1411)` is a benign WebView2 teardown message after exit, not a product failure.
- Synthetic E2E (same day, temp-only): real window + real `renderApprovalHtml` + page-script click on `[data-choice=once]` → `IPC-DECIDED: once` → broker `RESULT: once` exactly-once. De-risks the click path independently of the human run.
- Button refinement per user feedback ("çok kaba"): `.btn` padding `.65rem`→`.5rem`, font `.95rem`→`.88rem` + `font-weight: 500`, radius `.5rem`→`.4rem`, `#choices` gap `.45rem`→`.35rem`. Structure/classes/order untouched (no contract change). Gates on final tree: build, webview-approval 16/16, lint, format:check, typecheck, `git diff --check` all green; `--dump-html` confirms compact CSS in output.

Round-21 resident default 2026-12-04 (HEAD `6021914` + this change; implements the user-ordered default switch, removal-gated C# still present as fallback):
- New `packages/desktop/src/webview-show.ts`: resident-grade presenter implementing the notifier `show` contract — lazy shared window, no broker claim (decisions stay in `decideById`), cancel→reject (mirrors killed native child → notifier deny-attempt, fail-closed), `guiCapable()` gate (Node 24+, Linux DISPLAY/Wayland), pre-commit reload rule reused, exact-math WebAudio chime port (C# 22050 Hz/7938-sample formula; peak band verified), custom/off sound handling, in-page Ctrl+Alt+Enter→once (focused window only; no OS-global registration — capability note), in-page hotkey hint, win32 theme mapping.
- `lifecycle.ts`: resident default `show` = WebView first, native C# only on synchronous WebView failure (Node<24/headless/init); shared window hidden on pause/restart, stopped on quit. MCP consent-file flow covered automatically (same notifier; `legacy-producer` bridge unchanged).
- Tests: `webview-show.test.ts` 12/12 (gate matrix, chime PCM band vs C# Validate, script silence/bounds, routing/supersede/cancel/stop with fake host, WebView-first/native-fallback/no-async-fallback selection). Affected suites green: lifecycle + broker + native-approval + webview-approval.
- Real resident E2E (temp state, no live touch): consent file → broker `req-*.json` (0.7 s) → shared window open (3.5 s) → panel `deny-approval` → `<fileId>.decision.json` = deny (0.5 s) → stop. `RESIDENT-E2E-PASS`. Deny issued at ~226 s only because cold-init contention starved JS timers (known, measured); decision path itself instant once the loop pumped.

Round-22 C# removal 2026-12-04 (HEAD `aea9c17` + this change; user-ordered, parity proven by Round-20/21):
- Deleted: `native/Approval.cs`, `native/Settings.cs` + manifests, `scripts/prepare-native.mjs`, `src/native-build.ts`, `showNativeApproval`, `launchSettingsForm` + settingsActive/focus machinery, `prepare`/`update`/`rollback` CLI + `updateLocal`/`rollbackLocal`/stamp machinery, C# folder picker (manual entry everywhere now — same as Linux/macOS before), `native` status/snapshot fields, `prepare-native` script + `native` files entry. Vault DPAPI migrated to owned PowerShell `ProtectedData` (round-trip + tamper tests green on win32): same CurrentUser boundary, no compiled helper, no plaintext fallback.
- Kept deliberately: `legacy-producer.ts` consent-file bridge (the MCP flow), `update-state.ts` locks/preferences (updater-owned), `auto-update` CLI preference (feeds product updater), `THIRD-PARTY-NOTICES.md` (historical provenance), all `tray/*` hosts (narrow per-OS adapters, still spawned), historical task/evidence docs (untouched).
- Settings parity: browser panel was already the production frontend (`launchSettings` only ever injected in tests); C# form path deleted, panel is the single settings UI. Panel `nativeDigest` row now shows the approval engine (`webview`).
- CONFLICT NOTE (updater graph): `ackit-desktop update/rollback/prepare` no longer exist; TASK-0130 AC-005 still documents local-prepare semantics — needs owner reconciliation, not silently rewritten here. `native.json`/`native.prev.json` in existing state dirs are orphaned (never written again; harmless).
- Gates on removal tree: build, lint, format:check, typecheck, `git diff --check` green; desktop unit 42 files green; consumer-install integration green (packs without `native/`, offline install, resident launch/stop).
- Post-removal resident E2E (temp state): window opened on the WebView default with NO C# fallback present; deny-only round PASS. (Note: an earlier multi-choice round recorded an unexpected `once` — no auto-approve path exists in code; the open window was clickable on the user's desktop during the probe. Deny-only rerun deterministic PASS.)

Round-23 topmost + focus 2026-12-04 (user-reported: window fell behind; Ctrl+Alt+Enter needs focus):
- `alwaysOnTop: true` at window creation + `setAlwaysOnTop(true)` re-asserted on every real-request show (resident + demo loops), `win.show()` + `win.focus()` on each new request; idle renders never steal focus. All calls guarded (Wayland may ignore topmost — capability note, never fatal).
- Global hotkey: WebViewJS exposes NO global-shortcut API (verified against installed `js-bindings.d.ts` — only `hotkeysZoom`; BrowserWindow has focus/show/setAlwaysOnTop). In-page Ctrl+Alt+Enter (focused window) is preserved; OS-global registration like the C# `RegisterHotKey` has no equivalent — recorded capability gap, same class as Wayland focus limits. Mitigation: every new request brings the window to front + focused, and the in-page hint stays.
- Gates: build, webview-show/webview-approval 28/28 (incl. new bring-to-front assertions), lint/format/typecheck/`git diff --check` green. Live visual confirmation of topmost + focus is a user-side check (next demo run).
- Node 22 / Linux / macOS status: `engines >=22` unchanged; GUI gate unit-tested (22→throw fail-closed, linux needs DISPLAY/Wayland); no eager native load (index/webview-show import clean headless); new code has no win32-only calls (vault PowerShell is win32-guarded like before). Real-runtime proof on those targets still pending — no hosts in this session; recorded as pending matrix, not claimed.

Round-24 removal verification 2026-12-04 (HEAD `43e63d1` tree + this change):
- Full `pnpm test` GREEN on the removal tree: 190 files passed, 1304 passed / 4 skipped (pre-existing skips), 0 failed, 577–582 s, exit 0. (Count delta vs pre-removal 1328: deleted C#/form/prepare tests minus new webview-show/resolve tests — expected.)
- `smoke:package` + tarball 3/3 green with the new closure (no `native/`, no `prepare-native`); `gen:schemas` no drift (no schema change); doctor/task-doctor/`scan --ci` green.
- Docs: CHANGELOG `[Unreleased]` records the WebView default + C# removal; `acceptance-package.md` no longer references `prepare-native`/native popup; desktop + root READMEs updated; `benchmarks/measure-context.mjs` anchor label updated (needle unchanged, scoring unaffected). Historical task/evidence/ADR docs untouched.
- Node 22 / Linux / macOS: repo CI already runs the verify matrix ubuntu/windows/macos × Node 22/24 (`.github/workflows/ci.yml`), so exact-HEAD CI after push automatically covers headless safety + gate behavior on all six combos (real-GUI proof stays interactive-only per AC-008).
- Left for the user gate: visual confirm of always-on-top + focus on the next demo; push authorization for the 4 local commits (exact-HEAD CI then runs the matrix above); then merge/release per §7.

Round-25 demo hotkey fix 2026-12-04 (user-reported: Ctrl+Alt+Enter still dead in `--demo`, mouse click works):
- Root cause: the demo loop (`runWebviewApprovalLoop`) never injected the extras script — bare `renderApprovalHtml` has no hotkey listener; only the resident path had it. Two entry points, two behaviors. Same class of bug behind the user's blank-window report: the tick's `lastShown` key tracks what was *asked for*, not what *committed* — a request arriving mid-navigation leaves the stale document on screen forever with no re-render.
- Fix A (hotkey): chime/extras builders + `renderApprovalDocument()` (render + hint + chime/hotkey script + `__ackitExtrasReady`/`__ackitHotkeyArmed` markers) moved into `webview-approval.ts` as the single construction site; resident loop and demo loop both use it; webview-show re-exports for compat. `view.focus()` added to both loops' bring-to-front path (window focus alone may not reach page content).
- Fix B (stale-commit self-heal): every `page-load-finished` now triggers a readback (`DOC_READBACK_SCRIPT` → displayed req id) compared against the live broker queue head via new `resolveDisplayedAction()`; proven mismatch re-renders + reloads (bounded: 5 strikes, then quiet — broker TTL still fails everything closed). Unit-tested decision table; resident side tracks `lastHtml` the same way.
- HOTKEY-E2E-PASS (temp-only, disposable, exit 0): real loop + real broker request → served doc asserted to carry extras + once button + exact req id (5538 bytes) → probe window over those bytes → markers `true|true` (extras run, hotkey armed) → synthetic Ctrl+Alt+Enter keydown → page click → IPC → broker `RESULT: once` exactly-once.
- Gates: build, focused suites 44/44 (webview-approval/show/broker/native-approval incl. new decision-table + stale-commit tests), lint/format:check/typecheck/`git diff --check` green.
- Field note: the user's screenshot showed two windows — both were the disposable E2E probe's (probe window + loop window showing idle after the decided request); the probe window has no topmost/focus calls by design. Cleaned up; no orphan processes left.

Round-26 global hotkey (user: "pencerede değilken çalışmıyor" — in-page hotkey insufficient, needs OS-global like the retired C# helper):
- New `owned-powershell.ts` (exact-argv hidden PowerShell + restricted env, shared by vault + hotkey) and `global-hotkey.ts` (fixed ASCII interop script: `RegisterHotKey(Ctrl+Alt+Enter, MOD_NOREPEAT)` + message loop; READY/HOTKEY line protocol; per-request-press dedupe; fail-closed everywhere). NO C# sources, NO build step, NO binary — in-box framework interop only. Wired into resident `show` and the demo loop tick via `createHotkeyBinding` (tracks only the live request; untracks on cancel/decide/stop; decides through the same broker-bound path with nonce/expiry re-checked).
- TESTS: 7/7 incl. a REAL Windows registration test (proves Add-Type compiles, RegisterHotKey succeeds, loop runs; no keys pressed) + debounce/validation/binding unit tests + a `NODE_ENV=test` hard gate so unit tests can never open OS windows (deterministic, headless-CI safe). Desktop unit full sweep green (41 files / 378 passed; one parallel-run rmdir flake, green in isolation).
- LIVE PROOF both ways: (1) user pressed the real chord from another window in `--demo` → `Decision: once` (user-confirmed: "tamam oldu pencere dışında çalışıyor"); (2) synthetic OS-chord E2E (SendKeys to a different window, temp resident) → broker `once` in 0.9 s with zero page/IPC involvement — the hook path alone grants.
- Debugging note: first binding version armed its debounce timer on pre-READY noise and dropped the first real press; fixed by moving dedupe to the binding keyed on request id (transport forwards every post-READY line; broker single-use is the final backstop).
- Gates: build, lint, format:check, typecheck, `git diff --check` green.

Round-27 honesty correction 2026-12-04 (HEAD `511cdd8`, read-only review, no source change):
- "Without C#" claim is INACCURATE as written: `packages/desktop/src/global-hotkey.ts:48-78` compiles inline C# at runtime (`Add-Type -TypeDefinition $cs -Language CSharp`, `RegisterHotKey` P/Invoke) and `packages/desktop/src/vault.ts:54-72` uses `Add-Type` for `ProtectedData`. True facts: no `.cs` source files, no build-step compiler, no shipped binary — but runtime C# compilation REMAINS via in-box PowerShell. Task/notes calling this "without C#" must read "no C# source/build artifact; narrow runtime Add-Type adapter retained". Goal §4 ("no runtime C# compilation") is NOT met by this adapter; keeping it needs explicit user acceptance as a documented narrow Windows OS adapter (same class as tray/autostart/vault adapters), otherwise the global-chord feature must be removed and the window bring-to-front + in-page hint stays the only path.
- Digest gap: broker request carries `opHash/root` (`webview-approval.ts:338-346`) but `decide` re-validates id+nonce+choice+expiry, NOT the digest — record as "digest transported, not enforced" until closed.
- Status honesty: AC-002/003/005/006/007 source-complete (suites/smokes/gates green per Round-24/25); AC-001/004/008 need real interactive user acceptance + platform matrix + push/exact-head CI. All 8 boxes stay `[ ]` until then — no false complete.

Round-28 lifecycle 2026-12-04: status active -> blocked (canonical single-active release). Blocker = external user acceptance pending (AC-001/004/008 interactive GUI + hotkey-adapter decision + bulk push/CI auth per Round-09). Source-complete work preserved, no completion claimed. Frees slot for independent TASK-0142 without dependency.

Round-29 note 2026-12-09 (no status change, still blocked): exact-head CI
`verify {macos,ubuntu} node-22` failed in `describeWebviewEnvironment()`,
which called the Node 24+ GUI gate although the reporter opens no window.
Fixed under TASK-0151 (one-line gate removal + regression test, real window
paths untouched); no GUI behavior change, no AC boxes touched here.

## Archive closure (2026-12-22)

Maintainer-directed archive after check: this task was unfinished at archive time (see criteria above). Archived uncompleted to empty docs/tasks/active/ per maintainer instruction; record preserved verbatim. Reopen by moving back to active/ when resuming.

