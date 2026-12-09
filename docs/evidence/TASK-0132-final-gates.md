# TASK-0132 — Final gates evidence (redacted, no machine paths/secrets)

Date: 2026-12-01 · Host: Windows 11 x64 · Node 26.13.1 · pnpm 11.22.0
Branch: `feat/unified-local-toolkit` · package.json `0.5.5`
HEAD at full suite: `8391351` (Phase-4). Post-run micro-edits only:
`web-panel.ts` + `panel.js` safe template/optional-chain lint fixes,
`biome format` on `panel.js`, README usage text. Re-covered by focused
re-runs below; no behavior change.

## Consolidated full suite

- `pnpm test` → exit 1 · 180 files: 3 failed, 177 passed ·
  1198 tests: 3 failed, 1190 passed, 5 skipped · wall ~467s.
- All 3 failures map to documented pre-existing items (TASK-0131-gates.md),
  none introduced by this work:
  1. `tests/integration/mcp/managed-broker.test.ts` >
     "denies when the native approver declines" — 60s timeout, 1 failed /
     2 passed. Identical signature to the pristine-tree reproduction on
     record (same test, same timeout, same 1f/2p split). Decline path
     (`decide()`) untouched by this work; broker diff only wraps audit
     rotation in a best-effort shared lock. Unit coverage of the same paths
     is green (`broker` 6/6, `lifecycle` 25/25).
  2. Full-run tarball/consumer slot — under full-suite load only. Isolated
     re-runs using the `pnpm test` lifecycle succeeded in all three cases (incl.
     REQ-PKG-001 allowlist with the new `@audio/decode-mp3` dep and new
     files) and `consumer-install` 1/1. A direct `pnpm vitest run`
     invocation fails earlier at `assertPnpmLifecycle` (no `npm_execpath`),
     which is an invocation artifact, not a product failure.
  3. `pnpm check:text-hygiene` → 1 finding: U+0007 BEL in
     `docs/tasks/active/TASK-0125-*.md:85` (untouched file, pre-existing).
- Improvement vs prior baseline (1093 pass / 5 fail): the `ui-prefs.ts`
  TS2322 root cause and the `settings:`-prefix validation failure are
  fixed in-tree; `tarball-smoke` now passes including the allowlist.

## Focused suites (all PASS)

- Phase-1: `panel-toast` 11/11, `locale` 9/9, `ui-prefs` 9/9,
  `workspace-settings` 20/20, `settings-ui` 32/32, `locale-time` 10/10,
  `web-panel` 1/1, `product-update-panel` 6/6, `product-update-scheduler` 5/5.
- Phase-2: `credential-delete` 10/10, `logs-audit` 13/13, `panel-logs` 8/8,
  `resident-log` 3/3, `broker` 6/6, `lifecycle` 25/25.
- Phase-3: `approval-sound` 15/15, `panel-sound` 8/8,
  `native-single-popup` 8/8, `native-approval` 4 (1 platform skip, live
  visible-popup passed), `legacy-producer` 7/7.
- Joint post-format re-runs: panel suites 28/28, `panel-sound`+`panel-logs`
  16/16 — green after the lint micro-edits.

## Gates

- `pnpm typecheck` PASS (exit 0, all three projects).
- `pnpm build` PASS (exit 0).
- `git diff --check` clean.
- `node scripts/check-offline-egress.mjs` PASS (no new egress; URL sound
  path reuses pinned-address HTTPS; MP3 decoder is bundled WASM).
- `pnpm smoke:cli` PASS; `pnpm run smoke:package` PASS (0.5.5 isolated
  consumer); `pnpm smoke:action` PASS (external-consumer).
- `node dist/cli/index.js config check` OK; `doctor` all green;
  `task doctor` integrity OK; `skills validate` 4 skills, 0 issues.
- `scan --ci` readiness 98/100 PASS, Security 100/100; single HIGH is the
  pre-existing duplicate historical doc (`docs/rebuild/...ADR-0015`),
  out of scope.
- `pnpm lint`: 16 errors (down from 21 at Phase-1). All remaining hits are
  pre-existing untouched lines (`folder-picker.ts`, `native-approval.ts`,
  `web-panel.ts` pre-existing line since fixed, `managed-documents`
  test, CSS `[hidden]`/reduced-motion `!important` kept intentionally for
  a11y, one `noDescendingSpecificity`) or fixed in this round (own
  `panel.js`/`web-panel.ts` template/optional-chain). No suppressions.
- `pnpm format:check`: touched files clean via `biome format`; repo-wide
  run still flags pre-existing untouched files (recorded, not expanded).

## Live / manual (single consolidated checklist for the user session)

- [ ] Start resident with panel, connect tunnel, verify version + commit
  identity, authorized `git status`, harmless fixture read.
- [ ] One approval `ask` → exactly one native popup + one chime; deny path
  in panel; `Ctrl+Alt+Enter` only on the visible valid request.
- [ ] Credential modal open/close/disabled + typed-phrase gate (no real
  credential deletion in tests; user may delete explicitly).
- [ ] Sound: upload MP3/WAV fixture, URL import, preview once, mute.
- [ ] Logs/Audit search + clear on disposable data (never the real
  history during verification).
- Retirement GO stays NO-GO until this checklist is observed live
  (TASK-0126 owns the retirement decision).

## Verdict

Implementation complete with evidence; live/native acceptance outstanding.
GO/NO-GO: **NO-GO** (pending the single live Windows/panel acceptance run).
No master merge/push, tag, release, publish, or old-repo deletion performed
or claimed.
