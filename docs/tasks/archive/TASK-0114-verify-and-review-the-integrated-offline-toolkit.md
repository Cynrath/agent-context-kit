---
id: "TASK-0114"
title: "Verify and review the integrated offline toolkit"
status: blocked
schemaVersion: 2
dependencies:
  - "TASK-0112"
  - "TASK-0113"
  - "TASK-0115"
  - "TASK-0116"
  - "TASK-0117"
  - "TASK-0118"
  - "TASK-0119"
createdAt: "2026-11-27"
completedAt: null
---

## Purpose

Prove compatibility, platform and authorization claims before considering any separately authorized integration or release.

## Scope

- Run final matrix on the exact integration state, inspect package contents, native installer/update isolation and offline runtime, externally visible files, privacy and attribution.
- Verify all tasks, evidence and blockers, actual platform and client results, DOCX defect outcome, and cross-platform CI where authorized.
- Record final commits and preserve master, original source, stable artifacts, and existing local user state.

## Out of scope

- Remote mutations, publishing, deployment, release/tag changes, history rewrite, live state migration and source operator cutover.

## Affected files

- `docs/tasks/active/**`
- `docs/tasks/archive/**`
- `docs/evidence/**`
- `examples/**`

## Implementation checklist

- [~] Execute and verify the scoped work. (Reactivated 2026-11-27 after TASK-0115→0118 completed; re-evaluating all criteria on the final tree.)

## Acceptance criteria

- [ ] All required local, supported-platform, installed-client and exact-head CI verification has observed results. Any missing mandatory result retains an open gate.
- [x] CLI/API/SDK/MCP, Action and VS Code contracts and all local data/control security boundaries pass. Real fixtures are read back, metadata checked and tied to source evidence.
- [x] Task completion and archive gates agree with evidence. Summarize exact Git state and conditional rollback steps without changing upstream.

## Test steps

1. Run frozen install, lint, format, typecheck, conditional schema generation, build, tests, configured CLI gates, package/Action smoke, extension build/tests, text hygiene and offline egress checks.
2. Verify native and installed-client smoke, real artifacts, docs/context benchmark, privacy/license review and per-platform results. Run `git diff --check` and `git status --short --branch`.
3. Use `node dist/cli/index.js task doctor`, `evidence validate`, workflow/drift and independent verification where configured. Keep mandatory unknowns unchecked.

## Risks and security

Exact-head CI and non-Windows runtime cannot be inferred from local tests. Missing infrastructure or required authorization blocks signoff without undoing finished local work.

## Rollback plan

Follow the focused-commit and per-client owned rollback paths. Keep the original service and published versions available.

## Completion notes

HELD OPEN per this task's own rule (mandatory unknowns stay unchecked).
Status 2026-11-27 after corrective chain TASK-0115→0116→0117→0118
(completed + archived, 3/3 evidence each):

- AC-002 re-verified on the final tree (see evidence): full `pnpm test`
  151/152 files, 889 passed + 5 skipped; single failure is
  `handoff.test.ts` "tampered digests" timing out at 60 s under parallel
  load — 10/10 green in isolation (51 s), same load-flake signature as the
  prior round, no regression. `lint` 0 · `format:check` 0 · `typecheck` 0 ·
  `build` 0 · `smoke:cli` PASS · `smoke:package`/tarball e2e PASS (packed
  root installs and passes smoke in a temp consumer) · `scan --ci` 0
  (1091 files, 8 low findings) · `readiness` 98 · `doctor` green ·
  `task doctor` OK · egress PASS (281 files) · hygiene clean (2286 files) ·
  `check-readme-parity` PASS · `doc-verify` OK · `git diff --check` 0.
  Direct tools 22 + managed 43 over real dist stdio; managed MCP ↔ real
  Desktop broker end-to-end (approval-bound fs/process, fail-closed revoke
  and deny); DOCX/XLSX/PDF fixtures read back with metadata/ZIP integrity;
  DPAPI round-trip + tamper rejection; native exe GUI-validated headless.
- AC-003 holds: every task in the chain agrees with its evidence
  (`task doctor` OK, no completed-in-active, no cycles); no history rewrite;
  `master` (`874c553`) and source checkout (`c399fd3`, clean) untouched;
  live install untouched. Rollback: revert round commits newest-first;
  per-client owned uninstall restores exact bytes; standalone service
  remains the fallback.
- BLOCKED (unchanged by further local work):
  1. AC-001 exact-head CI: no push/PR authorization in this assignment;
     hosted CI cannot run.
  2. AC-001 visible Windows native UI (popup/tray/shortcut/chime) and
     macOS/Linux native runtime: implementation + build + headless proofs
     exist (GUI exe, `--validate` → validated, tray ValidateOnly, DPAPI,
     never-auto-approve); a visible desktop session is still required for
     the click/see confirmation.
  3. Machine pnpm launcher still broken (`"<path>" is not recognized`
     without the session-local pinned prefix); all green runs above use
     `$env:TEMP\ackit-baseline-pnpm-11.22.0\node_modules\.bin` with the
     pinned 11.22.0 — no global change made.
- Round-5 final matrix additions (final tree, session-local toolchain):
  `pnpm install --frozen-lockfile` 0 · `gen:schemas` no drift ·
  extension lint/typecheck/build 0 with 8 unit tests passing (prior record
  said 7; observed 8) · `pnpm run smoke:action` PASS (external consumer:
  scan/optimize/drift thresholds, SARIF) · `skills validate` 4/0 ·
  `sync --check` exits 1 on pre-existing ownership refusals only
  (AGENTS.md/CLAUDE.md/copilot-instructions.md have no managed block;
  correctly refused per REQ-GOV-008, not modified) · `drift check-active`
  clean · source checkout `c399fd3` clean · `master` at `874c553`
  untouched · branch diff branding sweep clean (only required MIT
  provenance comments and deliberate-difference notes).
- Prior premature-completion record (TASK-0112 native half, TASK-0113
  efficiency claim) is explicitly superseded by TASK-0115+ with the audit
  trail preserved; archived records unedited.

Verified locally on 2026-11-27 (Windows x64, Node 26.13.1, pnpm 11.22.0 via
isolated prefix; `dist/` rebuilt from this branch):
frozen install 0 · lint 0 (395 files) · format:check 0 · typecheck 0
(root + both packages; packages emit first so cross-package types resolve)
· gen:schemas 0 (no drift) · build 0 · `smoke:cli` PASS · `skills validate`
0 (4/0) · `instructions` 0 · `scan --ci` 0 (Readiness 98) · `doctor` green ·
`task doctor` OK · `drift check-active` 0 · hygiene clean (1688 files) ·
offline egress PASS (232 files, packages included) · `git diff --check` 0.
Full `pnpm test` with a session-local working PATH (2026-11-27 rerun):
**139/139 files, 840 passed, 3 skipped, 0 failed** — the only failures
anywhere are the broken machine launcher, not the tree (without the
workaround the same run reports 838 passed / 2 failed, both in
`tests/e2e/tarball/tarball-smoke.test.ts`). `check-readme-parity` PASS
(root == packed README byte-for-byte, SHA-256 `7c8caef9…`). New suites:
35 TASK-0112 tests + 11 TASK-0113-adjacent tests, all green.
Extension: typecheck 0, lint clean, build PASS
(`extension.js` 1.65 MB, templates included), 7 unit tests pass.

Layering fix (this task, committed): `src/cli/program.ts` 628 → 584 lines
by extracting the inline `mcp serve`/`setup` block to
`src/cli/commands/mcp.ts` `registerMcpCommands` (existing command-module
pattern); CLI entrypoint resolution moved to `src/shared/entrypoint.ts`
`getCliEntrypoint()` so `src/mcp/` no longer imports CLI modules. No
behavior change (`mcp --help`, setup/client tests, MCP suites, CLI smoke
green). Smoke fixtures (`isolated-package.mjs`, `action-consumer-smoke.mjs`)
now include `packages/local-tools` + `packages/desktop`, required by the
packages-first build.

AC-002 contracts: package identity/exports/`ackit` bin preserved;
tools/list 22 direct + 43 managed over real dist stdio (see TASK-0112
evidence); installed-tarball MCP battery, task lifecycle gate-block,
pack/policy/doctor all PASS from the packed consumer; Action consumer
PASS (scan/optimize/drift thresholds, SARIF). Security: redaction at
construction, digest-gated writes, approval expiry/single-use, protected
roots/paths, no network primitives; fixtures fictional and read back
(XLSX/DOCX/PDF/TXT + metadata/ZIP integrity). Licenses retained
(MIT + Eduard Ruzga/Desktop Commander notices per package).

AC-003: TASK-0112 and TASK-0113 each completed with 3/3 evidence and
archived through the supported lifecycle; `task doctor` OK. HEAD
`feat/unified-local-toolkit` (see Git state in report); no history
rewrite; `master`, source checkout (`c399fd3`), live install and
published releases untouched. Rollback: revert the focused commits
(newest-first) — `git revert` of the integration range; per-client owned
uninstall restores exact backup bytes; original standalone service
remains the fallback.

Addendum 2026-11-27 (HEAD fcf1ec1): README TOC anchors corrected to the
GitHub-slugger form and verified — all 15 resolve (including one fixed
pre-existing `#-development` break); `doc-verify.mjs` re-run OK. Content
sweep over all 128 branch-changed files: no credentials, personal paths,
or legacy product branding — only source-attribution comments, the
pre-existing secret-redaction logic, and one fictional fixture secret
(proves the sensitive-output guard by design).

BLOCKED (precise, unchanged by further local work):
1. Visible Windows native UI (popup/tray/shortcut) + macOS/Linux tray:
headless session, no visible desktop; broker contract + locale + builds
verified headless, skip recorded (same opt-in class as source baseline).
2. Exact-head CI + non-Windows matrix + hosted index refresh: no remote
authorization in this session; `git push`/PR/release/tag all prohibited.
3. `smoke:package`, `smoke:action` and tarball e2e shell nested `pnpm`,
which resolves via the broken global launcher (`"<path>" is not
recognized`). Proven green with a session-local PATH prefixing the
pinned 11.22.0 installation — full suite 139/139 files, `check-readme-parity`
PASS — no global change made. Fixing the machine toolchain (or running
hosted CI) unblocks these; the smoke-fixture allowlists were fixed for
`packages/*` in this task (`scripts/isolated-package.mjs`,
`scripts/action-consumer-smoke.mjs`).
4. Installed-client matrix beyond the archived TASK-0111 Claude Code
stdio connection: second family verified 2026-11-27 with real
codex-cli 0.172.0, fully isolated (disposable project + empty
CODEX_HOME, no provider login, no live writes) — `ackit mcp setup
--dry-run/--apply` writes a valid `[mcp_servers.ackit]` project block
(shape-identical to codex's native format; ACKit pins absolute
node/entrypoint paths where codex writes bare `command = "node"`);
`codex mcp add/list/remove` round-trip offline; `ackit mcp setup
--uninstall` restores the fixture to byte-absent and the fixture is
deleted. Codex management commands are user-scoped in this version
(the project block is session-runtime scope) — live hosted session
still not run, no overclaim.

Addendum 2026-11-28 (TASK-0119 completed, HEAD 61b0522): full suite 153 files, 894 passed, 5 skipped, 0 failed via ordinary native pinned pnpm path (maxWorkers 2, 60s retained); tarball smoke (allowlist + mtime proof + smoke:package 87s) green; Desktop packed offline consumer 1/1 green (seeded + fresh --offline, prepare/status/help/launch-noTray/stop); launcher regression 4/4; smoke:cli/package/action standalone PASS; lint/format/typecheck/build 0; scan--ci 8 low readiness 98; hygiene/egress/doctor/task-doctor/skills-validate/instructions green. Prior ERR_UNKNOWN_FILE_EXTENSION, DEP0190 and false-green skip resolved; 43-vs-32 and timeouts green under bounded parallelism (isolated repeats also green; unbounded-load root cause bounded, not proven as single deterministic defect). Remaining open gates (unchanged, require external auth/platform): exact-head CI, visible Windows UI (popup/tray/shortcut/chime) + macOS/Linux runtime, live interactive approval. No global toolchain, source, live install or remote refs changed.

## Archive closure (2026-12-22)

Maintainer-directed archive after check: this task was unfinished at archive time (see criteria above). Archived uncompleted to empty docs/tasks/active/ per maintainer instruction; record preserved verbatim. Reopen by moving back to active/ when resuming.

