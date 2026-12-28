---
id: "TASK-0171"
title: "0.6.2-dev.0 comparative validation on this repo and a private consumer repo with 0.6.1 baseline"
status: completed
schemaVersion: 2
dependencies:
  []
createdAt: "2026-12-26"
completedAt: 2026-12-26
---

## Purpose

Build ACKit 0.6.2-dev.0 from current source (repo-built CLI only, never the
global `ackit` binary, Desktop GUI, or global install) and run a comprehensive,
isolated comparative validation against published 0.6.1 on two real
repositories: this ACKit repo and one private consumer repository (identity
and details withheld from this repo). Fix any
ACKit-sourced defects found, add regression tests, and record evidence. No
push/merge/tag/release/publish; version stays 0.6.2-dev.0.

## Scope

- Build from source: `pnpm build`; verify `node dist/cli/index.js --version`
  prints 0.6.2-dev.0.
- Install 0.6.1 only into an isolated temp directory (never global, never
  touching user settings) as the comparison baseline.
- Copy both repositories into isolated temp copies (excluding .git internals
  needed only for read-only git context are handled read-only on originals;
  all write tests run on copies). Preserve both original working trees
  byte-for-byte in tracked files.
- On each isolated copy, with BOTH binaries, run: `scan` (+ `--ci`, JSON/SARIF/
  Markdown formats), `readiness`, `doctor`, `config check`, `instructions`,
  `optimize`, `pack` (multiple budgets/profiles), `skills validate/list`,
  skill install/update flows on copies, `sync`, Markdown checks
  (`check:markdown` equivalent via CLI where available), `task list/doctor`,
  evidence/workflow commands, and MCP/SDK behaviour (stdio handshake/list/
  call) plus SDK import checks.
- Scanner quality: seeded synthetic fixtures (benign password-like text,
  real-shaped secrets, high-entropy strings, URLs with credentials, env
  examples, test fixtures) to measure false positives/negatives per rule,
  not only ACKIT003. Mixed-line, CRLF/LF, JSON-decoded, Markdown cases.
- Skill activation honesty: distinguish "skill files exist on disk" from
  "a real agent auto-activated the skill". Verify via CLI/MCP routing output
  and this session's skill catalogue behaviour; do not claim activation from
  file presence alone.
- Performance: wall-clock timing per command per binary per repo; context
  pack token estimates vs naive full-context baseline.
- Fix ACKit defects at root cause, add regression tests, rerun affected
  gates (`pnpm test` focused + full, typecheck, lint, build, smoke).

## Out of scope

- GitHub push, merge, tag, release, npm publish, NuGet anything.
- Changing global installs, user settings, Desktop GUI state.
- Modifying the private consumer repo as a product (only isolated copies are
  written; no private-repo identity or details are recorded in this repo).
- Weakening any rule/threshold/baseline to make scans green.
- Rewriting historical evidence.

## Dependencies

- None blocking. 0.6.1 baseline requires npm registry access into an isolated
  temp prefix; if unavailable, record as blocked evidence and compare against
  git tag/release evidence instead. MCP tools, if used, must go through the
  repo-built server only.

## Affected files

- `docs/tasks/active/TASK-0171-*.md` (this task + evidence)
- Defect-owning sources under `src/` (only for reproduced ACKit defects)
- Regression tests under `tests/` (only for reproduced defects)
- Docs under `docs/` where behaviour/docs diverge (only evidenced divergences)

## Required tests

- Repo test suite: `pnpm test` (full) after any fix; focused tests first.
- `pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm check:markdown`,
  `pnpm check:text-hygiene`, `pnpm smoke:cli` as applicable.
- Comparative harness output (JSON) stored under the isolated temp test root,
  summarised in Completion notes with exact counts.

## Acceptance criteria

- [x] AC-001: Repo-built CLI reports 0.6.2-dev.0; no global ackit used anywhere
      in evidence commands.
- [x] AC-002: Both repos' original working trees unchanged by write tests
      (git status identical before/after).
- [x] AC-003: Comparative 0.6.2 vs 0.6.1 results recorded per repo for scan,
      readiness, doctor, instructions, optimize, pack, skills, tasks,
      evidence, MCP/SDK — with timings.
- [x] AC-004: Scanner FP/FN measured on seeded fixtures per rule; every
      ACKit-sourced defect reproduced before fixing.
- [x] AC-005: Skill auto-activation claim verified or explicitly refuted with
      evidence (file presence alone never counted).
- [x] AC-006: Every fix has a regression test that fails before / passes after.
- [x] AC-007: Token-saving estimate computed from pack manifests vs naive
      baseline; labelled estimate, not measured billing.
- [x] AC-008: Full relevant gates green or failures distinguished as
      pre-existing with evidence; no gate weakened.
- [x] AC-009: No push/merge/tag/release/publish performed; version unchanged.

## Test steps

1. `git status` both repos (before snapshot).
2. `pnpm build`; `node dist/cli/index.js --version`.
3. Isolated 0.6.1 install into temp prefix; verify its `--version`.
4. Isolated copies of both repos into temp root.
5. Run harness per binary per repo; capture JSON + timings.
6. Seeded scanner fixtures; classify FP/FN per rule manually.
7. MCP stdio handshake + tool list/call per binary; SDK import smoke.
8. Skill install/update/sync on copies; activation honesty check.
9. Fix defects + regression tests; rerun harness + repo gates.
10. `git status` both originals (after snapshot); compare.

## Security considerations

Scanner output may contain file paths of findings but never secret values;
do not paste secret-shaped fixture values into external services. Seeded
fixtures use fake, clearly-synthetic secrets. Offline-first preserved.

## Risks

- Large repo copies may be slow; exclude node_modules/obj/bin
  from copies where they do not affect ACKit behaviour, and record exclusions.
- 0.6.1 registry access may fail offline; then baseline = blocked, not faked.
- MCP server may hang on stdio; use timeouts and kill cleanly.

## Rollback plan

Revert the focused fix commit(s). Isolated copies and temp installs are
disposable. Original working trees are never written, so no rollback needed
there.

## Completion notes

Evidence (all commands via the repo-built CLI `node dist/cli/index.js`;
0.6.1 only from an isolated temp-prefix install; every write test ran on
disposable copies under the system temp directory):

- Build/baseline: `pnpm build` exit 0; `--version` prints 0.6.2-dev.0.
  Isolated 0.6.1 install exit 0 (124 packages, about 25 s); its
  `--version` verified. No global install was used or touched.
- Comparative harness (31 commands × 2 binaries × 2 isolated copies):
  this ACKit copy (1011 files scanned): scan totals 210 (0.6.2) vs 221
  (0.6.1); the whole diff is suppressed ACKIT003 rows (benign code rows the
  old raw classifier flagged, plus four true literals it missed) — active
  findings identical (ACKIT020 ×6, ACKIT040 ×1), `scan --ci` exit 0 both.
  Readiness 98 both; doctor ok both; instructions output identical;
  pack files/budget identical at 4k and 16k (see timing note below).
  Private consumer copy (details withheld; 1506 files scanned): scan
  findings identical between versions (186 total including suppressed
  originals and ACKIT099 audit advisories; no active non-audit finding),
  readiness 100 both, doctor ok both, instructions identical, optimize
  identical (2 suggestions), pack identical at 4k and 16k.
  `sync --check` differs there (0.6.1 exit 0 vs 0.6.2 exit 1) because 3
  builtins changed; applying `sync` on a disposable copy exits 0 and the
  re-check then exits 0 with skills validating clean — upgrade path works.
- Seeded scanner fixtures (40 cases, then corrected probes): first pass
  0.6.2 TP20/TN13/FP1/FN6 vs 0.6.1 TP17/TN10/FP4/FN9. Five misses were
  fixture errors (token lengths, a 39-hex SHA, `package.json` filename,
  `.txt` suppression scope); corrected probes confirm ACKIT001 shapes,
  ACKIT004 URI connection strings, ACKIT070 SHA pinning and valid
  suppression (+ACKIT099) behave as documented in both versions.
  Genuine shared defects found by probes and fixed here: ACKIT080 missed
  compact manifests and fired on non-dependency sections; the pack secret
  gate let an escaped JSON string value carrying a credential assignment
  into the pack (also contradicting the 0.6.2 decoded-JSON claim).
- MCP/SDK: stdio initialize + tools/list + tools/call identical on both
  copies (22 tools, protocol 2025-03-26, pure stdout, no pollution);
  `mcp setup --client <codex|cursor|claude-code|vscode> --dry-run/--status`
  exit 0 identical; SDK import smoke and export surface identical.
- Skill/task lifecycle on fresh fixture dirs per version: install is
  idempotent, a local skill edit survives `skills sync` (exit 4) and is
  restored only by `--force`, generic export works, validate 0 issues;
  task create → workflow set/show/advance/verify → evidence
  sync/verify/validate → completion gate blocks correctly until doc
  checkboxes, notes and stage are satisfied. Behaviour identical between
  versions (first-install message wording only).
- Skill activation honesty: files discoverable by the CLI do not prove
  agent activation. Real activation was verified only in the conducting
  session, where the client skill loader matched task text to installed
  skills and loaded their instructions before work began. Auto-activation
  in Codex/Claude/Cursor clients was NOT verified (no such client run).
- Timings (median of 3, warm): ACKit copy — scan-json 4032 vs 3437 ms
  (+17%), readiness 3791 vs 3813, pack-16k 3669 vs 3840, optimize 3867 vs
  3743, doctor 1073 vs 985. Private copy — scan 4475 vs 4285 (+4%),
  readiness equal, pack/optimize/doctor within noise. Noted, not profiled.
- Token estimates (character-based estimator; naive = all unique pack
  candidates): ACKit copy ≈1.87M tokens → 4k pack 3997 used (99.79% less),
  16k pack 15999 (99.14% less). Private copy ≈5.74M → 4k 3998 (99.93%),
  16k 15996 (99.72%). Estimates only, not measured billing.
- Fixes in this commit: (1) pack manifest emits exactly one entry per
  candidate — scrubbed-and-included files carry the `scrubbed` action
  instead of a contradictory included/excluded pair
  (`src/core/context/pack.ts`); (2) ACKIT080 evaluates dependency sections
  structurally for pretty and compact manifests and ignores other sections
  (`src/core/scanner/rules/repo-rules.ts`); (3) the pack gate decodes
  JSON-container candidates and the emitted-JSON guard re-decodes nested
  JSON strings (`src/core/context/pack.ts`). Regression tests added in
  `tests/integration/context/pack.test.ts`,
  `tests/security/pack-json.test.ts` and
  `tests/security/secrets/secrets.test.ts`; docs aligned in
  `docs/concepts/context-budget.md` and `CHANGELOG.md`.
- Gates: focused 88/88 pass; full suite 1590 passed with 2 desktop
  temp-cleanup flakes (ENOTEMPTY in `rmdir` during parallel runs; the
  same files pass repeatedly in isolation, including on the pre-change
  tree — pre-existing flake, desktop code untouched). Typecheck, lint
  (one pre-existing warning elsewhere), format check, build, CLI smoke,
  `check:markdown` (73 files, 0 issues), text hygiene (2552 files clean)
  and `git diff --check` all exit 0. Post-fix spot checks on the copies:
  scan totals unchanged (210 / 186), pack entries now unique per path
  (1021/1021 and 1512/1512).
- Preservation: the private original working tree is clean before and
  after; this repo's tracked diff contains only this task's files. No
  push, merge, tag, release or publish; version stays 0.6.2-dev.0.
  Independent subagent review was unavailable in this session (spawner
  error); every check above ran in the main session — no independent
  review is claimed.
- Remaining, unchanged: generic `scan` stays raw-text scoped (the decoded
  pass covers pack/handoff/bundle surfaces per
  `docs/reference/rules.md`); `doctor` reports managed assets informationally
  while `sync --check` is the gate (pre-existing in both versions); scan
  JSON totals include suppressed findings (filter on `suppressed`); ACKit
  copy scan is about 17% slower (unprofiled); other clients' automatic
  skill activation unverified.
