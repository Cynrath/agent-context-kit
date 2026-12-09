# TASK-0149 — Session grants + popup centering (slice 1 evidence)

Date: 2026-12-09 (Europe/Istanbul, day-precision only)
HEAD: `b3b3e8f` + focused TASK-0149 working tree (uncommitted at evidence time)
Branch: `feat/unified-local-toolkit`

## What changed (slice 1)

- New authoritative grant store: `packages/local-tools/src/policy/session-grants.ts`
  (canonical categories `read/file-write/doc-write/search`, connection-bound
  file `session-grants.json` inside the owned approval dir, atomic write,
  corrupt/inaccessible fail-closed, MCP args/content never create grants).
- `policy/core.ts`: canonical `sessionGrantKind` (store-first, legacy read
  env fallback), per-category revalidation (workspace, category policy,
  capability flags, liveness, path identity), `authorize` offers
  `deny/once/session/15m/1h/24h` for `READ FILE/LIST DIRECTORY/WRITE FILE/
  DOCUMENT WRITE/SEARCH` (read keeps `persistent/block`; no new write/search
  persistent default), capability gates (`ENABLE_WRITE/ENABLE_SEARCH`),
  store-backed session/timed creation with post-decision revalidation.
- `policy/files.ts`: `authorize-read` now authorizes the concrete first path
  as canonical `READ FILE` (directory `get_file_info` as `LIST DIRECTORY`)
  with batch preview; removes the `ACKIT READ`-vs-root mismatch so panel and
  modal read grants converge.
- `packages/desktop/src/lifecycle.ts`: tunnel-connect seeds the store,
  `revokeReadGrants`/`removeReadConsent` clear the store (immediate for the
  MCP child, not memory-only), panel snapshot and controller status merge the
  store so modal grants appear in the panel.
- Popup centering: `webview-approval.ts` adds verified-API-only
  `computeCenteredPosition/pickApprovalMonitor/centerApprovalWindow`
  (current → cursor → primary → list → `center()` fallback, logical px,
  once per new show, never while deciding, Wayland refusal best-effort);
  wired into `webview-show.ts` resident `bringToFront` and the demo loop
  surface path. No new C# / second GUI engine.

## Tests (focused, no full suite; CI owns broad matrix)

- `policy-core` 18/18 (updated 2 for the new contract: timed-store clear,
  write session/timed without persistent/block).
- `session-grants` (new) 4/4 (category mapping, env-copy survival, read
  isolation, revoke + corrupt fail-closed).
- `webview-approval` 20/20 (incl. 2 new centering suites), `webview-show`
  12/12.
- Focused batch: 54/54 PASS.
- Affected batch: `lifecycle` 25/25, `tunnel` 10/10, `panel-grant` 4/4,
  `broker` 9/9, `documents` 12/12 → 60/60 PASS.

## Gates

- `pnpm lint` exit 0 (1 remaining style warning, pre-existing class).
- `pnpm format:check` exit 0.
- `pnpm typecheck` exit 0.
- `pnpm build` exit 0.
- `node dist/cli/index.js scan --ci`: same pre-existing HIGH `ACKIT003`
  (`packages/desktop/src/lifecycle.ts`, credential-like assignment) stays
  open and reported; no new HIGH vs baseline. Readiness pass threshold met;
  CI gate still reports medium-threshold failure (pre-existing).
- `node dist/cli/index.js doctor` PASS, `task doctor` PASS.
- `git diff --check` clean.
- Single `pnpm run smoke:package` PASS (kept candidate, not deleted).

Kept candidate: `artifacts/release-0.5.5/cynrath-agent-context-kit-0.5.5.tgz`
SHA256: `699437EFF29C9DBD74CCD7104E2116EA1A384229CFB1B4E65CC49C88FA6B6A7F`
Note: workspace-local expected test folder for the follow-up user run is the
untracked `ackit-acceptance-20261209/` (preserved, never staged).

## What is NOT claimed

- Real Windows multi-monitor visual centering PASS needs the user's direct
  observation (positioning math + API contract are focused-tested only).
- Real-user acceptance (read approval, single chime, Ctrl+Alt+Enter from
  another window, auto-hide after last request, deny path, 18/18 real MCP
  doc create/edit/re-read, Office visual sign-off) stays user-gated.
- Per-category panel UI (file-write/doc-write/search grant rows + remaining
  time + per-category revoke buttons) and extended snapshot fields are the
  next slice; this slice wires the store + read parity + revoke sync.
- Pre-existing Dogfood `ACKIT003` and CI failure remain open, reported
  without false PASS. PDF arrow NUL extraction and ChatGPT profile
  import/Office acceptance stay separate open issues; no engine refactor
  done here.

## Remaining for TASK-0149

- Panel `index.html/panel.js/settings-ui.ts` per-category grant display +
  per-category/all revoke actions + TR/EN strings.
- `DesktopUiState` extension (`fileGrantUntil/Session`, `docGrantUntil/
  Session`, `searchGrantUntil/Session`) with snapshot merge + tests.
- Real MCP + bridge + presenter verification matrix per the task (panel
  grant sequential reads, modal session/timed with new core/env, 6-file
  create/edit/re-read, out-of-scope popup/deny, once/deny/expiry/block/
  revoke/disconnect/reconnect, scope/root isolation, search-write
  isolation, protected/digest/TOCTOU regressions, panel-audit match).
