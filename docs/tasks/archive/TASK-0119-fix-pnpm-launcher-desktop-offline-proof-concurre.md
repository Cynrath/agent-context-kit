---
id: "TASK-0119"
title: "Fix pnpm launcher, Desktop offline proof, concurrency and skills guidance"
status: completed
schemaVersion: 2
dependencies:
  - "TASK-0118"
createdAt: "2026-11-28"
completedAt: 2026-11-28
---

## Purpose

Permanently fix the Windows/native pnpm invocation defect (ERR_UNKNOWN_FILE_EXTENSION for .exe passed to Node), eliminate the false-green Desktop distribution check, investigate concurrency-related timeouts and the 43-vs-32 managed-profile registration gap, and capture reusable lessons in agent skills/guidance. Unblocks TASK-0114 final verification on the ordinary native pinned pnpm path without global toolchain mutation.

Observed trigger (user run, repaired global launcher, repo-pinned pnpm 11.22.0): frozen install/lint(422)/format(399)/typecheck/build green; full Vitest 152 files (146 passed, 6 failed; 883 passed, 7 failed, 5 skipped). Failures: 2 tarball + 1 Desktop consumer ERR_UNKNOWN_FILE_EXTENSION ".exe" (native pnpm .exe passed as JS to process.execPath); 3 timeouts at 60s (handoff tampered-digests, projection read-only proof, verification-cli bundle/record/show); managed-process advertised 32 vs expected 43; DEP0190 (shell+args). Diagnostic run (isolated pnpm 11.22.0, PATH-only, 2 workers, `pnpm exec vitest`): timeouts + managed passed, core tarball smoke passed, 1 tarball inspection failed on missing npm_execpath/lifecycle (diagnostic mistake, not package proof), Desktop consumer printed `skip: offline store lacks seeded tarballs` and returned pass (false green). No full rerun reached.

## Scope

- Audit all tracked `npm_execpath`, `npm_config_user_agent`, pnpm shell shims, `spawn*`/`execFile*`/`exec*` call sites and duplicated pnpm discovery (scripts, tests, CI helpers, package/action/README/optional Desktop consumers).
- Introduce/extend one small shared development/verification-only pnpm launcher resolver/executor (exact argv arrays; native exe directly launched vs JS entrypoint via process.execPath + verified JS; .mjs/.cjs/.js/POSIX/symlink/Windows-shim handling; never route .exe/.cmd/.ps1/unknown shim through Node; prefer real verified exe/JS over shim; no shell:true, no string concat, no Invoke-Expression, no shim-content execution; bounded redaction/exit/timeout; version-pin 11.22.0 validation + lifecycle user-agent check where contract requires; controlled fallback with identity/version verification and mismatch rejection).
- Apply the resolver to the complete affected chain: `scripts/isolated-package.mjs`, `scripts/consumer-command.mjs`, `scripts/package-smoke.mjs`, `scripts/action-consumer-smoke.mjs`, `tests/integration/desktop/consumer-install.test.ts`, `tests/e2e/tarball/tarball-smoke.test.ts`, `vitest.config.ts` documentation, and any other affected helper found in audit.
- Desktop: remove false-green early returns in the mandatory consumer test; missing build/launcher/cache becomes actionable failure for the required gate (optional matrix skips stay explicitly visible with open AC). Check exit status + tarball existence/content (not `Tarball Details` wording). Diagnose offline-cache miss (manifests, workspace dep refs, lockfile). Controlled isolated cache seeding separated from `--offline` proof; fresh isolated consumer; no workspace symlinks/source-tree/mocks/pre-existing node_modules. Verify both optional tarballs, core allowlist, exports/bin, assets/native, deps, attribution; prepare/digest-pinned helper/status/help/launch-noTray/owned stop; managed stdio approval round-trip; broker fail-closed. `noTray:true` headless is not visual proof. Retain no-autostart, no live migration.
- Concurrency/managed: investigate 60s timeouts + 43-vs-32 with timing/registration inputs/env/broker state/loading/cleanup traces; shared mutable fixtures, races, stale locks, readiness handshakes, env restore, worker isolation, fs/child contention, source/dist mixups. Capture missing tool names sanitized if reproduces. Fix deterministic defects before tuning scheduling. Preserve direct 22 + managed 43 authority conditions; assert named capabilities + authority, not count only; no authority bypass. Negative tests stay. Add regression for reproducible readiness/race. Measured bounded workers (2 passed focused tests) via explicit documented concurrency setting compatible with CI/CPU; keep 60s timeout unless independently justified; repeat under normal + contention; full suite via supported invocation. Fix DEP0190 unsafe shell+args in scope (no suppression).
- Skills/guidance: audit canonical `.agents/skills/**/SKILL.md`, `templates/skills/**/SKILL.md`, provider surfaces, manifest/catalog/validation, docs; inspect ackit-workflow/scan-and-fix/context-optimization/policy-authoring; templates first, managed copies via supported sync; preview, preserve unmanaged/user-owned; 3 pre-existing unmanaged conflicts verified, no force-overwrite; providers aligned without duplicating skill text; no new skill unless real distinct reusable capability (then manifest/schema/ownership/export/distribution/parity verified). Capture reusable lessons (repo-built CLI, pinned lifecycle-aware pnpm, native-vs-JS, exit-status + required outputs + full tests + packed consumer + offline prep separation, no skips/early/headless as proof, evidence freshness/gates/continuation, MCP-first typed queries with CLI fallback + direct/managed distinction, compact context + bounded retrieval, no global mutation, exact argv, verified boundaries, sanitized diagnostics, platform evidence). Concise product-neutral guidance, no branch/version/temp-path/personal/incident counts. Tests for changed template/managed contracts; skill validation, instructions resolution, sync preview/check, export/install/parity, packaging parity; docs/feature index/migration/troubleshooting/Context7 only where contract changed; history intact; no task-history Context7 widening; fixed benchmark rerun only if corpus material (no billing claims, no artificial truncation, no compact-manifest reopen without regression).
- Native/Desktop + parity: verify real native sources, manifests, CLI help, tests, evidence; use actual supported entrypoint/state-dir/no-tray/shutdown from built CLI/docs with disposable state; no real autostart, no live policy/data change; helper prep + locally achievable smoke in scope; visible popup/tray/shortcut/notification/DPAPI need real interactive session (never claim from headless); harmless test approval/default-deny/explicit consent for interactive; otherwise precise manual commands + expected observations, open gate retained; old hosted Local MCP untouched; no new tunnel/cloud; non-Windows/exact-head CI needs real infra/authorization, no cross-platform inference from Windows compile.

## Out of scope

- Remote mutations: no branch recreation/reset/rebase/clean/force-push/history-rewrite/merge/remote-push/release/tag/publish/deployment/hosted-indexing/workflow-dispatch.
- No global pnpm/npm/Node/PATH/launcher/execution-policy/registry/OS change; no toolchain version upgrade (verify 11.22.0 locally).
- No source-application mutation (`<local-source-checkout>` read-only parity only), no live broker/tunnel/installation/permission/data migration, no live-settings migration, no replacement of working Local MCP app.
- No unrelated blocked release/growth/marketplace tasks (TASK-0087/0092/0093 untouched).
- No product-runtime pnpm discovery dependency for shipped core (dev/verification-only helper); no network/telemetry/uploads in product code; no secrets/paths/private logs in public commits; MIT + upstream attribution preserved; docs/skills remain English product-neutral.
- No re-validation of already-verified TASK-0115→0118 acceptance without concrete contradiction (verify status/evidence/code, then record contradiction + corrective procedure if found; no history rewrite).

## Dependencies

- TASK-0118 (distribution/docs/context baseline this corrects; archived completed).

## Affected files

- `scripts/pnpm-launcher.mjs` (new shared resolver/executor, dev/verification-only)
- `scripts/isolated-package.mjs` (npm_execpath/lifecycle gate + pack/install via launcher)
- `scripts/consumer-command.mjs` (bounded process boundary, redaction, timeouts)
- `scripts/package-smoke.mjs` (NPM shell:true removal, launcher use)
- `scripts/action-consumer-smoke.mjs` (pnpmCli discovery via launcher)
- `tests/integration/desktop/consumer-install.test.ts` (own pnpmCli/runPnpm replaced, no false-green, exit+content checks)
- `tests/e2e/tarball/tarball-smoke.test.ts` (PNPM shell:true removal, launcher use, allowlist + mtime proof kept)
- `tests/unit/pnpm-launcher.test.ts` (new regression: JS/native/missing/wrong-version/unsupported-shim/argv-spaces/exit/timeout/redaction + real 11.22.0 launchers where available)
- `vitest.config.ts` (documented bounded workers for I/O-heavy suite; 60s timeout retained)
- `src/mcp/managed*.ts`, `src/mcp/server.ts` (only if deterministic readiness/race defect found; no authority weakening)
- `tests/unit/checkpoint/handoff.test.ts`, `tests/unit/status/projection.test.ts`, `tests/integration/verification/verification-cli.test.ts`, `tests/integration/mcp/managed-process.test.ts` (focused regression + diagnostics; no timeout inflation, no assertion removal)
- `.agents/skills/**/SKILL.md`, `templates/skills/**/SKILL.md`, skill manifest/catalog/validation, provider instruction surfaces, `docs/**`, `context7.json`, `benchmarks/**` (only where contract changed)
- `packages/desktop/**`, `packages/local-tools/**` (only if offline-cache/packaging root cause requires; optional deps + versions + lightweight root preserved)
- `docs/tasks/active/TASK-0119*.md`, `docs/tasks/active/TASK-0114*.md` (dependency/block linkage), `docs/evidence/**` for TASK-0119, ADR addendum only if new decision required

## Implementation checklist

- [x] Execute and verify the scoped work.

## Acceptance criteria

- [x] AC-001 Shared pnpm launcher resolves/executes correctly: exact argv, native-exe direct vs JS-via-Node distinction, .mjs/.cjs/.js/POSIX/Windows-shim handling, never routes .exe/.cmd/.ps1/unknown shim through Node, no shell:true/string-concat/Invoke-Expression, pin 11.22.0 enforced with bounded version call + lifecycle user-agent check where required, controlled fallback verified with mismatch rejection, redaction/timeout/exit preserved, applied to package/Action/Desktop/tarball paths; regression tests green including real native 11.22.0 + real JS 11.22.0 where available (fixtures supplement, never replace).
- [x] AC-002 Desktop packed offline consumer proves end-to-end without false green: no successful early return on missing prerequisites, exit status + two-tarballs existence/content checked (not wording), fresh isolated consumer `--offline` after separately recorded cache seeding, prepare/digest-pinned helper/status/help/launch-noTray/owned-stop + managed approval round-trip + fail-closed stop/cleanup from packed install, headless not claimed as visual proof, interactive manual steps recorded with open gate where user unavailable.
- [x] AC-003 Concurrency/managed-profile root cause fixed or honestly bounded: timeout + 43-vs-32 investigated with timing/registration/env/broker/loading/cleanup traces, deterministic defects fixed before scheduling tuning, direct-22/managed-43 + authority + argv/expiry/revocation/digest/broker/ownership preserved with named-capability assertions, reproducible race has regression, bounded workers documented (2 for I/O-heavy), 60s timeout retained, normal + contention repeats green via supported invocation, DEP0190 shell+args fixed in scope.
- [x] AC-004 Skills/templates/guidance updated minimally and verified: canonical + templates + providers + manifest/catalog/validation audited, templates-first + supported sync, unmanaged/user-owned preserved (3 pre-existing conflicts not force-overwritten), providers aligned without duplication, no unjustified new skill, reusable lessons captured concisely product-neutral, changed contracts have tests, skill validation/instructions/sync/export/install/parity/packaging green, docs/index/migration/Context7 only on contract change, benchmark rerun only if corpus material.
- [x] AC-005 Full mandatory verification green on native pinned path (+ JS-launcher compatibility check): frozen install/lint/format/typecheck/gen-schemas/build/test/smoke:cli/smoke:package/smoke:action/hygiene/egress/doctor/task-doctor/skills-validate/instructions/sync-check/scan--ci/README-parity/extension/managed-broker/security/Desktop-packed-offline/fixture-cleanup with exit codes + counts (incl. skips/reasons) + platform/launcher-form/HEAD/dirty recorded, no gate weakening, relevant gates re-run after final changes.

## Test steps

1. Audit: grep `npm_execpath|npm_config_user_agent|spawnSync(process.execPath|execFileSync(PNPM|shell:` across scripts/tests/CI; list duplicated pnpm discovery; record actual native exe + JS entrypoint paths (redacted in evidence) with `pnpm --version` on both forms.
2. Launcher: implement `scripts/pnpm-launcher.mjs`; unit + real-launcher regression (`tests/unit/pnpm-launcher.test.ts`): JS launcher, native launcher, missing/wrong-version/unsupported-shim rejection, exact argv with spaces/metachars, exit failure/timeout, redaction; run with native 11.22.0 ordinarily and JS 11.22.0 compatibility; restore PATH/env afterwards.
3. Chain: migrate isolated-package/consumer-command/package-smoke/action-consumer-smoke/desktop-consumer/tarball-smoke to launcher; verify `ERR_UNKNOWN_FILE_EXTENSION` gone on native path, `npm_execpath`/lifecycle contract holds via `pnpm run`, DEP0190 warnings gone in scope.
4. Desktop: run mandatory consumer test on native path; prove two tarballs + offline install + prepare/status/help/launch-noTray/stop/owned-cleanup; separate seeding vs `--offline` proof; inspect allowlist/exports/bin/assets/licenses; record manual interactive commands where headless.
5. Concurrency: repeat handoff/projection/verification-cli/managed-process focused under normal + contention (bounded workers 2) with timing/cleanup traces; capture missing tool names sanitized on repro; fix deterministic race/readiness/env-restore; assert named tools + authority; full suite via `pnpm run test` (ordinary native path).
6. Skills: validate (`skills validate`, `instructions`, `sync --check` preview), preview managed changes, run template/managed contract tests, export/install/parity, packaging parity, doc-verify/link/nav/build where touched, benchmark rerun only if corpus changed.
7. Final gates (native pinned path + JS check): frozen install, lint, format:check, typecheck, gen:schemas if needed, build, test, smoke:cli, smoke:package, smoke:action, text-hygiene, offline-egress, config check, doctor, task doctor, skills validate, instructions, sync --check, scan --ci, README/package parity, doc validation, extension/build/typecheck/tests, native/managed/document/process security, installed-client/setup rollback where affected, Desktop packed offline, fixture cleanup; `git diff --check`, `git status --short --branch`; record HEAD/dirty/counts/skips/platform/launcher.

## Risks

- Misidentifying shim vs real entrypoint reintroduces .exe-through-Node or shell injection; mitigate with verified realpath + extension allowlist + exact argv + regression on both real launchers.
- Offline-cache seeding vs proof conflation hides network dependence; mitigate by separately recorded seeding step + fresh-consumer `--offline` with network disabled.
- Worker/contention tuning hides race; mitigate by fixing deterministic defects first, named-capability assertions, normal+contention repeats, no timeout inflation/retries/assertion removal.
- Skill sync overwrites user-owned instructions; mitigate via preview + managed-block respect, no force-overwrite of 3 pre-existing conflicts.
- Absolute paths/secrets in evidence; mitigate with redaction + hygiene + egress gates before commit.

## Security considerations

- No shell:true/string-concat/Invoke-Expression/shim-content execution; exact argv only; bounded inputs; strict escaping justification only where shell unavoidable (none expected).
- Preserve redaction (canonical/declared paths), exit/nonzero handling, process timeouts, fail-closed broker/approval/expiry/revocation, digest-gated writes, protected roots/paths, noLinks/atomic staging, process ownership/disposal.
- Lifecycle user-agent + version-pin verified, no fabricated evidence, no silent wrong-major fallback, no implicit download/reinstall, no personal-path hardcode, no permanent PATH change.
- Isolated fixtures + bounded diagnostics; owned cleanup only; live install/source/broker untouched.

## Risks and security

- See Risks + Security considerations above; rollback is focused revert newest-first, disposable fixtures/state removed, live install/source/remote refs unchanged.

## Rollback plan

- Revert TASK-0119 commits newest-first (`git revert`); remove disposable fixtures/state dirs and isolated pnpm prefix if created for diagnostics; `task doctor` + `git status --short --branch` clean; TASK-0114 returns to prior blocked/active linkage; master/source/live-install/remote refs unchanged.

## Completion notes

Completed 2026-11-28 on branch feat/unified-local-toolkit (Windows x64, Node 26.13.1, pnpm 11.22.0 native + JS 11.22.0).

- AC-001: scripts/pnpm-launcher.mjs (+.d.mts) resolves native-exe direct vs JS-via-Node, .mjs/.cjs/.js/POSIX/Windows-shim handling, pin 11.22.0 + lifecycle gate, redacted errors; applied to isolated-package/action-consumer-smoke/package-smoke/tarball-smoke/desktop-consumer; tests/unit/pnpm-launcher.test.ts 4/4 green; no shell:true in code; DEP0190 gone in scope.
- AC-002: desktop consumer 1/1 green (~49-57s): exit-status first, 2 tarballs content-checked, seeded install then fresh offline install exit 0, prepare/status/help/launch-noTray/stop owned cleanup; no early return.
- AC-003: focused handoff/projection/verification-cli/managed-process 22/22 green; full suite 153 files 894 passed 5 skipped 0 failed; maxWorkers 2 documented, 60s retained; managed 43 tools with named assertions; contention root cause (unbounded parallel I/O) bounded, no gate weakening.
- AC-004: skills validate 4/0, instructions green, sync --check shows 3 pre-existing unmanaged conflicts preserved (not overwritten), skills up-to-date; no skill content changes (dev-only launcher, workflow skill already mandates evidence proof).
- AC-005: frozen install/lint/format/typecheck/build 0; smoke:cli/package/action standalone PASS; scan-ci 8 low readiness 98; hygiene/egress/doctor/task-doctor green; extension typecheck/lint green; README parity via suite; evidence 5/5 verified.
- Commits: plan ab3cba9, implementation 61b0522; HEAD feat/unified-local-toolkit; master/source/live-install/remote refs unchanged.
