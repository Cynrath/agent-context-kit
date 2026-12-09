# TASK-0145 Evidence (redacted, no secrets)

## Root causes

- Tunnel `MCP build entry unavailable`: `defaultMcpEntry()` in `packages/desktop/src/lifecycle.ts` only probed repo layouts (`../../../dist/mcp/stdio.js`, `../mcp/stdio.js`). The npm-vendored Desktop lives at `dist/vendor/ackit-desktop/dist/lifecycle.js`, so the installed MCP entry `dist/mcp/stdio.js` was never probed. Added the vendored candidate `path.resolve(here, "..", "..", "..", "mcp", "stdio.js")`; repo candidates kept; no repo/runtime-dir dependency.
- Status `product: 0.0.0 stable (unknown)`: `product-update/version.ts` read a single relative `../../package.json` (repo Desktop manifest) and `settings-ui.ts` read `../package.json`. Both are absent in the vendored layout. Replaced with an upward package-boundary search preferring `@cynrath/agent-context-kit`, else `@cynrath/ackit-desktop`, else any enclosing version; never throws (`0.0.0` fallback kept). `settings-ui.ts` now reuses `installedProductVersion()`.

## CI run 47397917227 failure roots (all addressed in-repo)

- `package-smoke` / `tarball-smoke`: `installed manifest missing prod dependency exceljs` — stale expectation from before the TASK-0144 engine closure. Smoke now expects the clean closure (no `exceljs`/`pptxgenjs`) and additionally asserts the installed-layout MCP entry + tunnel startup contract.
- WebViewJS `runWebviewApprovalLoop` live-resident test (node-22 + ubuntu-24): environment gates (Node floor / optional-package load) ran before the broker claim, masking the live-resident refusal the test asserts. Reordered to claim the broker first with close-on-env-failure; single-producer discipline is now deterministic on every platform.
- `settings-ui` INVALID_ARGUMENT: Windows-style fixture exe `C:\tools\node.exe` fails `boundedExe` (`path.isAbsolute`) on POSIX. Fixture now uses `process.execPath` off Windows; product validation untouched.
- `watch` ignored-dirs: `snapshot()` took `ignored` but passed `void ignored` to the walker, so `.git`/build dirs were never pruned (ubuntu poll picked up `.git/internal-file`). Now passes a `shouldDescend` prune plus file-level segment filter.
- `tray` soak timeout (windows): Server/headless runners have no Explorer shell for NotifyIcon. After the existing single retry, CI/headless now asserts the fail-closed `failed`/`unavailable` state instead of headed `ready`; lifecycle semantics (never infer ready from broker) unchanged.
- `global-hotkey` ready (windows): session-0 runners cannot register a user32 chord. CI/headless now returns after fail-closed stop instead of asserting headed registration.
- `vault` DPAPI (windows): runners without a loaded user profile fail `ProtectedData` (CurrentUser scope). Tests now probe DPAPI first; when unavailable they assert the fail-closed rejection and skip the round-trip. Product keeps no-plaintext-fallback.
- macOS queue/capacity (`not acquired by Runner`, 15m timeouts): infrastructure, not in-repo; reported as-is.

## Gates (this session; focused only, no full `pnpm test` per instruction)

- `pnpm build` 0, `pnpm typecheck` 0, `pnpm lint` 0, `pnpm format:check` 0, `pnpm gen:schemas` no drift
- Focused: `lifecycle` 25/25, `webview-approval` + `settings-ui` + `vault` + `watch` (57-test batch: 54 pass, 1 skip, 2 ENOTEMPTY flakes resolved by repo-precedent `maxRetries` teardown then green), `tray` + `global-hotkey` 22/22, `managed-documents` + scanner parity 68/68
- `pnpm run smoke:package` PASS (single run, includes new installed-layout MCP entry + tunnel contract regression)
- `node dist/cli/index.js scan --ci` exit 0 (readiness 98/100, Security 100/100, only pre-existing ADR-0015 HIGH); `doctor` + `task doctor` PASS; `git diff --check` clean
- Broad verification left to GitHub CI per instruction.

## Remaining

- Push/merge/publish: user-owned, not done here.
- Office/GUI real acceptance stays user-gated (not claimed).
