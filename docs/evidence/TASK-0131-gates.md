# TASK-0131 acceptance gates (Round-02/03, 2026-12-01)

No secrets or machine-absolute paths in this evidence. Durations are
wall-clock on the Windows dev host. Pre-existing failures are proven by
re-running on pristine HEAD via `git stash -u` (Round-01/02) and are never
edited to pass.

## Round-04 (2026-12-02, HEAD `03ed8d9` + working tree)

Repository gates, all green at the end of the round:

| Gate | Result | Note |
|---|---|---|
| `pnpm lint` | exit 0 | 29 biome errors fixed at the root cause (safe `biome check --write --unsafe` on the 9 affected JS/TS files + manual CSS/test-harness fixes). No suppressions, no threshold changes. |
| `pnpm format:check` | exit 0 | Repo formatter (`pnpm format`) applied to 18 files; diffs reviewed, formatting-only except the intended test-harness edits. |
| `pnpm typecheck` | exit 0 | All three projects; includes the 3 `dataset.status` → `dataset["status"]` index-signature fixes. |
| `pnpm build` | exit 0 | All three projects. |
| new/focused tests | green | policy-rules 9/9 (new), legacy-producer 10/10 (+3 new), handoff 7/7 (new), slots 10/10 (rewritten handoff contract + real-process boot), install 4/4 (+local-tools entries), cli-entry 3/3 (+argv validation), lifecycle 25/25, panel 7/7, controller/distribution/update-state suites green. |
| pre-existing suite failures | fixed at root cause | panel-toast Escape (new audio-unlock listener had taken keyHandlers[0]; test now dispatches all handlers) and credential-delete stale assertion (updated to the current `next?.credentialStored` follow-up check). Both fail on pristine HEAD too; neither was weakened. |

Changed behavior (mechanism only, no capability claims):
- Consent path: persistent `ask`/`always`/`block` now flow end-to-end (producer pass-through + rule revalidation fix); `withRuleLock` ownership/stale recovery rewritten with tests.
- Handoff: supervised protocol (verify → pending → spawn → stop; commit after proven health; owned-pid-only auto-rollback); `restartIntoSlot` commits after readiness; `.git` excluded from adopted payloads; Development apply guard KEPT.
- Pending (explicit, new TASK-0133): production dependency materialization + real boot/rollback e2e; full suite + smokes + live restart; exact-head CI watch.

Full-suite + smokes + live restart still outstanding; updater scope stays NO-GO.

## Focused suites (all green)

- product-update engine (resolver/verify/store/archive/distribution/
  slots/controller/scheduler/panel): 9 files, 75 tests — pass.
- CLI contract (`tests/contract/cli-update.test.ts`): 7 tests — pass.
- Desktop resident regressions: lifecycle + tray 40/40; web-panel,
  settings-ui, update-state, cli-entry green.
- Full updater set on the final candidate: 10 files, 82/82.

## Repository gates

| Gate | Result | Note |
|---|---|---|
| `pnpm lint` | exit 1 | Only pre-existing hits (panel.js/css, folder-picker, native-approval, web-panel, approval-sound, settings-ui, ui-prefs formatting; useTemplate style). Zero hits in new updater modules/tests after fixes. |
| `pnpm format:check` | exit 1 | Only pre-existing files (incl. panel.js/css at HEAD) + `tests/security/offline-egress-contract.test.ts` (untouched). New/edited files verified clean individually. |
| `pnpm typecheck` | exit 2 | Only the 2 pre-existing `ui-prefs.ts` TS2322 errors (identical file at HEAD; TASK-0122 area, untouched). |
| `pnpm build` | exit 2 | Same pre-existing desktop errors; `tsc` still emits dist (no `noEmitOnError`). Root `tsc -p tsconfig.build.json` alone: exit 0. |
| `node scripts/check-offline-egress.mjs` | PASS | One narrow ADR-0039 exception for `product-update/sources.ts` (+ compiled counterpart), `node:https` only. |
| `node scripts/check-version-parity.mjs` | PASS | source 0.5.5, stable 0.5.5; extension coupled. |
| `node scripts/check-text-hygiene.mjs --repo` | exit 1 | 1 pre-existing finding: U+0007 in TASK-0125 (untouched file). |
| `node dist/cli/index.js config check` | exit 0 | ackit.yml OK. |
| `node dist/cli/index.js doctor` | exit 0 | All checks passed. |
| `node dist/cli/index.js task doctor` | exit 0 | Integrity OK. |
| `node dist/cli/index.js skills validate` | exit 0 | 4 skills, 0 issues. |
| `node dist/cli/index.js instructions` | exit 0 | Shadowed-fixture notices only (pre-existing). |
| `node dist/cli/index.js scan --ci` | exit 0 | Readiness 98/100; only pre-existing HIGH (docs/rebuild duplicate). |
| `pnpm test` (full, captured pre-split tree) | exit 1 | 172 files: 6 failed, 166 passed. 1099 tests: 7 failed, 1087 passed, 5 skipped. Every failure root-caused below. |
| `pnpm test` (full, final tree) | exit 1 | 173 files: 4 failed, 169 passed. 1103 tests: 5 failed, 1093 passed, 5 skipped. The only failures are the 5 proven pre-existing items below; all updater, CLI, panel, lifecycle, scheduler, contract, and security-contract suites green. |
| `pnpm smoke:cli` | exit 0 | Scaffold smoke: all assertions passed. |
| `pnpm run smoke:package` | exit 1 | Isolated consumer `pnpm build` fails on the pre-existing `ui-prefs.ts` TS2322 errors (same root cause as the tarball tests). |
| `pnpm smoke:action` | exit 1 | Same pre-existing `ui-prefs.ts` root cause in the action consumer build. |
| `pnpm smoke:cli` / `smoke:package` / `smoke:action` | _pending_ | After full suite. |
| `git diff --check` | exit 0 | Clean. |

## Live verification (explicit, bounded, isolated state)

- `ackit update check` (preview): real API fetch → `no-preview-artifact`, exit 1.
- `ackit update check` (stable): real API fetch → `no-stable-artifact`, exit 1 (current releases ship VSIX only — correct NO-GO per release governance).
- No credentials attached; no 429 encountered; temp state removed afterwards.
- Live panel restart + multi-hour scheduler + MCP connector acceptance: NOT run (user-gated). Single manual checklist deferred to final delivery; nothing claimed as live PASS.

## Test-matrix coverage (section 7 mapping)

- Kanal: resolver unit matrix (stable/pre/draft/legacy, 0.9 vs 0.10, same-version SHA, wrong identity, downgrade) — green.
- Offline: status/help/startup/scheduler-off no-egress by construction + contract tests; egress gate green.
- Artifact: manifest/digest/traversal/link/oversize/interrupt/cancel unit matrix — green.
- Development: origin/SHA/CI-defer/frozen-build/env-minimization unit matrix — green (dirty-checkout invariance: staging uses owned dirs only, tested).
- Lifecycle: lock concurrency/crash/stale-owner (existing update-state tests), slot activate/rollback/handoff (new), resident restart (existing lifecycle tests) — green.
- State: migration fail/rollback, legacy separation — green.
- Scheduler: manual/auto/interval/busy/defer/off/backoff/no-429-retry unit matrix — green.
- CLI/UI: JSON contract/redaction/errors/channel/panel dispatch — green; nonlocal panel rejection covered by existing web-panel tests.
- Distribution: isolated slot smoke (temp dirs, tarball fixtures) — green; real-tarball consumer smoke pending with `pnpm smoke:package`.
- Live: blocked on human-gated steps (see above) — NO-GO recorded, not hidden.

## Full-suite failure analysis (captured run, pre-split tree)

1. `cli-architecture`: `update.ts` 939 lines > 500 — **own defect, fixed**: split into `src/cli/commands/update/` modules (max 267 lines); architecture + contract tests green after the split.
2. `offline-egress-contract.test.ts`: missing test-side exception for the ADR-0039 `sources.ts` exception — **own gap, fixed**: same narrow exception added to the test; 8/8 green.
3. `text-hygiene`: U+0007 in TASK-0125 (untouched file) — **pre-existing**; `check-text-hygiene --repo` fails identically without this work.
4. `tarball-smoke` (2 tests): consumer `pnpm build` fails on the **pre-existing** `ui-prefs.ts` TS2322 errors (proven identical at HEAD; `tsc` emits but the chained build stops) — **pre-existing root cause**, not updater code.
5. `managed-broker` decline test (60s timeout): **pre-existing** — reproduced identically on pristine 87fbe58 in an isolated worktree (1 failed / 2 passed, same test).
6. `workspace-settings` categories test: **pre-existing** — reproduced identically on pristine HEAD via `git stash -u` (Round-02).

Updater-focused re-run on the final tree: 13 files, 100/100 (engine resolver/verify/store/archive/distribution/slots/controller/scheduler/panel/install + CLI contract + CLI architecture + egress contract). Lifecycle/tray 40/40 and panel-adjacent suites green in the full run.

Final-tree run (16:41, 440s): only the 5 pre-existing failures above; items 1–2 from the earlier run are fixed and green (cli-architecture, offline-egress-contract). No new failures introduced by the updater work.

## GO/NO-GO

- Updater scope: NO-GO for production (missing: full-suite green, smokes, live restart proof, release artifacts for stable/preview). The implementation is complete and tested at unit/contract level; remaining gaps are explicit, not hidden.
- MCP-retirement scope (TASK-0126): separate, still NO-GO per its own evidence. Not conflated.

## Manual acceptance checklist (single, user-gated — not yet run)

1. On an isolated Windows state dir: `ackit update check` → candidate (once
   release automation publishes v1 platform tarballs), `update apply`,
   then panel “Güncelle ve yeniden başlat” → new version + commit shown,
   resident restarts, one approval popup + hotkey + saved theme/language
   intact.
2. With the tunnel previously connected: after restart, state shows
   disconnected + “reconnect”; reconnect explicitly and run one live MCP
   `version` + fixture read.
3. Leave the scheduler on for 2× intervals: checks run on time, a 429 (if
   any) is surfaced without retry storms, busy periods defer activation.

Do not repeat restart requests beyond this list; mock approvals never
substitute for step 1–2.
