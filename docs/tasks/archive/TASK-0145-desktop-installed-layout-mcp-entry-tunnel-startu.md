---
id: "TASK-0145"
title: "Desktop installed-layout MCP entry tunnel startup and CI failure root causes"
status: completed
schemaVersion: 2
dependencies: []
createdAt: "2026-12-04"
completedAt: 2026-12-05
---

## Purpose

Fix the real global-npm acceptance blocker (panel tunnel start fails with `MCP build entry unavailable; build ACKit first` while Desktop shows running=yes/ready=yes/tray=ready) at its root in `defaultMcpEntry()` (missing npm-vendored layout), fix the installed-layout product version `0.0.0 stable (unknown)` detection, add installed-layout MCP entry + tunnel startup contract regression to the package smoke, and resolve the real root causes behind CI run 47397917227 failures (exceljs expectation, WebViewJS, settings, watch, hotkey, tray, DPAPI). No push/merge/publish; commit locally, leave tree clean.

## Scope

- `packages/desktop/src/lifecycle.ts`: `defaultMcpEntry()` gains vendored candidate `path.resolve(here, "..", "..", "..", "mcp", "stdio.js")` (installed `dist/mcp/stdio.js`); repo-layout candidates kept; no repo/runtime-dir dependency.
- `packages/desktop/src/product-update/version.ts`: upward package.json search (prefer `@cynrath/agent-context-kit`, else `@cynrath/ackit-desktop`, else any version) instead of single relative read; never throws (`0.0.0` fallback kept).
- `packages/desktop/src/settings-ui.ts`: reuse `installedProductVersion()` instead of local `../package.json` read (same vendored fix for the status screen).
- `packages/desktop/src/webview-approval.ts`: `runWebviewApprovalLoop()` claims the broker before Node/WebView env gates (single-producer first), closing the handle on later env failure.
- `src/core/watch/watch.ts`: `snapshot()` honors `ignored` via `walkRepository` `shouldDescend` prune (real `.git`/build-dir ignore; fixes ubuntu watch failure).
- Tests (focused only): `settings-ui.test.ts` platform-exe fixture (`process.execPath` off Windows), `tray.test.ts` + `global-hotkey.test.ts` headless-CI acceptance (`failed`/`unavailable` without soak/ready), `vault.test.ts` DPAPI-unavailable probe skip (fail-closed assertion preserved).
- `scripts/package-smoke.mjs`: drop `exceljs`/`pptxgenjs` from installed-manifest expectation; add installed-layout MCP entry resolution (import installed vendored `lifecycle.js` `defaultMcpEntry()`, assert it resolves to installed `dist/mcp/stdio.js`) + tunnel startup contract (assert `mcpCommand {node, entry}` uses that entry; panel `connect` failure message for missing entry stays explicit).
- Docs/evidence: `docs/evidence/TASK-0145*` redacted with `<disposable-temp>` placeholders; no personal absolute paths.

## Out of scope

- No scanner/engine changes (TASK-0143/0144 preserved as-is).
- No `master` push/merge, tag/publish/release/deploy, CI dispatch, GIO mutation, global npm/VS Code/Desktop state changes.
- No full `pnpm test` (focused suites + one `smoke:package` only; broad verification via GitHub CI).
- No macOS runner capacity fix (infra, reported as-is).

## Dependencies

- None (standalone; builds on committed TASK-0143/0144 tree).

## Affected files / expected areas

- `packages/desktop/src/lifecycle.ts`, `packages/desktop/src/product-update/version.ts`, `packages/desktop/src/settings-ui.ts`, `packages/desktop/src/webview-approval.ts`
- `src/core/watch/watch.ts`
- `tests/unit/desktop/webview-approval.test.ts` (no change expected after reorder), `tests/unit/desktop/settings-ui.test.ts`, `tests/integration/watch/watch.test.ts` (no change — product fix), `tests/unit/desktop/tray.test.ts`, `tests/unit/desktop/global-hotkey.test.ts`, `tests/unit/desktop/vault.test.ts`
- `scripts/package-smoke.mjs`
- `docs/evidence/TASK-0145*`, `docs/tasks/active/TASK-0145*`
- Disposable only: new pack/consumer dirs (never committed)

## Acceptance criteria

- [x] AC-001 Installed npm Desktop resolves the tunnel MCP entry without repo checkout: `defaultMcpEntry()` from the installed vendored module returns installed `dist/mcp/stdio.js`; panel `connect` no longer reports build-entry missing on installed layout.
- [x] AC-002 Installed status screen reports the real product version/channel (no `0.0.0 stable unknown` on installed layout).
- [x] AC-003 Package smoke pins the regression: updated prod-dep expectation (no exceljs/pptxgenjs) + installed-layout MCP entry resolution + tunnel startup contract; single `smoke:package` run green.
- [x] AC-004 CI failure roots fixed in-repo: WebViewJS live-resident ordering, settings Windows-fixture path, watch ignored-dirs prune, tray/hotkey headless acceptance, vault DPAPI-unavailable skip; macOS capacity reported as infra.
- [x] AC-005 Gates: focused suites + lint/format/typecheck/build + `smoke:package` + `doctor`/`task doctor` + `scan --ci` green; `git diff --check` clean; evidence redacted with no personal paths.

## Test steps

1. Focused: `tests/unit/desktop/lifecycle*` (entry/version), `webview-approval`, `settings-ui`, `tray`, `global-hotkey`, `vault`, `tests/integration/watch/watch.test.ts`, `tests/integration/mcp/managed-documents.test.ts` (tunnel-adjacent), scanner quick parity.
2. `pnpm lint`, `format:check`, `typecheck`, `build`, `gen:schemas` drift check.
3. `npm pack --pack-destination <new disposable dir>` once; SHA256; disposable install; `npm audit --omit=dev` 0 vulns; `node dist/cli/index.js scan --ci`, `doctor`, `task doctor`, `git diff --check`.
4. No full `pnpm test`; CI does broad verification.

## Security considerations

- Tunnel still approval-bound with digest/session scope; MCP entry allowlist unchanged (existence-checked installed path only, no guessing, no repo-dir dependence).
- Vault stays fail-closed (no plaintext fallback); DPAPI probe only skips tests, never weakens product.
- No secrets/PII in tests/evidence; redaction unchanged.

## Risks

- Broker-claim-first reorder leaks a claimed broker on env failure → mitigated by close-on-failure in the reorder.
- Version upward search finds wrong package.json → mitigated by name preference (`@cynrath/agent-context-kit` first) and version-shape validation.
- Headless acceptances mask real regressions → mitigated: they only trigger on CI/headless signals with explicit assertions of fail-closed states, never on local headed runs.

## Rollback plan

Focused `git revert` of TASK-0145 commits (newest-first); disposable pack/consumer dirs deleted; no user state touched.

## Completion notes

- `defaultMcpEntry()` vendored candidate added; repo candidates kept; installed Desktop now resolves installed `dist/mcp/stdio.js` with no repo dependency.
- `installedProductVersion()` upward package-boundary search; `settings-ui.ts` reuses it; installed status no longer `0.0.0 stable unknown`.
- `runWebviewApprovalLoop()` claims broker before env gates with close-on-failure; `watch` honors ignored dirs; settings fixture uses platform exe; tray/hotkey accept fail-closed headless on CI; vault probes DPAPI and skips fail-closed when unavailable.
- `scripts/package-smoke.mjs`: dep expectation cleaned (no exceljs/pptxgenjs) + installed-layout MCP entry resolution + tunnel startup contract regression; single `smoke:package` PASS.
- Focused suites green (lifecycle 25, tray+hotkey 22, managed-docs + scanner parity 68, desktop/watch batch green after `maxRetries` teardown precedent); `build`/`typecheck`/`lint`/`format:check`/`gen:schemas` clean; `scan --ci` exit 0; `doctor`/`task doctor` PASS; `git diff --check` clean. No full `pnpm test`; CI does broad verification.
