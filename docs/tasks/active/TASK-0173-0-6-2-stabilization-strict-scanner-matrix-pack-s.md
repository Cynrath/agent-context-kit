---
id: "TASK-0173"
title: "0.6.2 stabilization: strict scanner matrix, pack selection order, doctor truthfulness, benchmark honesty"
status: pending
schemaVersion: 2
dependencies: []
createdAt: "2026-12-27"
completedAt: null
---

## Purpose

Follow-up validation and fixes on branch `fix/ackit-0.6.2-stabilization`
(starting HEAD `5eeb2377d76f96959a74c091ac5488af7f5b8249`, source version
`0.6.2-dev.0`, published stable `0.6.1`). TASK-0171/0172 headline numbers
rest on a weak file-level scanner classifier (any expected rule present =
TP, extra findings invisible) and leave four candidate defects open:
(1) pack content-hash dedupe runs before the changed-file restriction, so
an out-of-scope file can poison the hash and exclude the changed file with
identical content; (2) the `changed` ranking signal can be added two or
three times for the same file; (3) `doctor` collapses
`refused-non-managed`/`refused-third-party` into a
`conflict-user-modified` label while plain `doctor` exits 0; (4) benchmark
`cacheHitRatio` is a changed-file proxy, not a hit/miss counter, and
`docs/benchmarks/public-evidence.md` header totals (668) disagree with its
per-repo rows (581). Fix each verified defect at root cause with
failing-first regression tests, re-measure with a strict per-finding
evaluator, and record engine (0.6.1 vs pre-fix vs candidate) and
deterministic user-value evidence. No merge/tag/release/publish; version
stays `0.6.2-dev.0`; focused commits + push to this branch only.

## Scope

1. **Strict scanner evaluator.** Rebuild the seeded case set (54-case
   crosswalk; rebuilt sets labelled as a new version, never compared
   numerically to the old file-classification counts). Exact matching per
   case: rule, file, location/count, active vs suppressed; unexpected
   extra finding = FP, missing = FN; ACKIT099 audit, suppressed original
   and active finding are separate streams; file-level exact match
   reported separately; TN only on defined negatives. Evaluator self-tests:
   missing second finding, extra wrong finding, duplicate record, wrong
   offset, suppression under wrong rule, missing output, crashed CLI never
   yield full success. Per-rule and overall TP/TN/FP/FN, precision, recall,
   F1 (N/A where undefined). Include ACKIT050 and current catalog rules
   without a 54-case counterpart; sample real-repo noise by rule/file type
   (code/test/Markdown/config/generated) without deriving recall from
   unlabelled files. Cover LF/CRLF, Unicode, nested JSON, mixed records on
   one line, baseline, suppression, incremental consistency. A separate
   control set stays fixed during fixes; no threshold loosening or broad
   ignores.
2. **Pack selection order + scoring.** Hash dedupe must not let an excluded
   (out-of-scope/binary/secret/unreadable/restricted) candidate claim the
   hash. Deterministic winner among eligible duplicates. Tests: same
   content, out-of-scope A first then changed B (B must be included at
   sufficient budget); reverse order; same content archive vs active;
   explicit include with high score late; equal scores; two out-of-scope
   files. One manifest entry per candidate. Changed signal counted once.
   Security/scope filters preserved.
3. **Doctor truthfulness.** Keep refusal semantics (REQ-GOV-008; root
   `AGENTS.md` stays the single authority, no marker takeover, no force).
   Doctor detail must name the actual blocking status (refused vs conflict
   vs updates). Prove doctor/sync-check never write. Document plain-report
   vs `--ci`-gate exit contract and its CI effect (CI runs config check +
   task doctor + `scan --ci`; it never runs bare `doctor`). Separate tests:
   non-managed owner file, user-modified managed file, template pending
   update.
4. **Benchmark honesty.** `cacheHitRatio` either backed by a real
   hit/miss counter or renamed/redefined as the changed-file proxy in
   `benchmarks/run.mjs`, `benchmarks/README.md` and diagnostics output.
   Audit `benchmarks/public-evidence.json` vs
   `docs/benchmarks/public-evidence.md` (header 668/31100 vs row sums
   581/31350): annotate, do not silently rewrite history; clearly separate
   measured, estimated and illustrative numbers. No external repo downloads.
5. **Engine comparison.** Three engines on identical fixed snapshots with
   the same driver: isolated `@cynrath/agent-context-kit@0.6.1`, pre-fix
   source build (starting HEAD), post-fix candidate. Isolate program from
   test content; synthetic git changes reproduced from the same patch.
   Record seed, snapshot id, OS/CPU/RAM, Node/pnpm, options, profile,
   order, cache state. Interleaved order; >=5 valid matched reps after
   warmup per material duration; raw samples, median, spread, absolute/%
   diff. New-process start, cold ACKit cache, warm cache and in-process
   repeats reported separately. Failures/timeouts retained. Existing
   fixtures (small/medium/large/monorepo/instruction/skill/binary) for
   scan/discovery/read/parse/rules/readiness/pack/optimize/graph/CLI-start/
   MCP-adjacent timings; files/s, peak RSS, real cache ratio where
   available. Short multi-command workflow total cost. Incremental
   equivalence after add/update/delete/rename/config-change/corrupt-cache/
   dual-reader. Repeatable >10% median regression = investigation signal,
   never a mandatory CI time gate.
6. **User-value determinism (no new model sessions).** Conditions A (plain
   client + natural repo instructions), B (one independent Markdown skill,
   no program/MCP/other skill/output), C (0.6.1), D (candidate) kept
   conceptually separate; A/B CLI metrics N/A where the engine is absent;
   never merge C-vs-D and A-vs-B differences into one delta. At 4K/8K/16K
   for default/task-focused/changed/resume/provider profiles: required-
   evidence coverage, relevant-content share among selected, missed
   critical files, wasted tokens, repeats, archive share, determinism.
   Serialized bytes + estimated tokens measured separately for
   `totalIncludedTokens`, Markdown, JSON full/compact manifest (per-file
   records included), MCP reply. Real agent trials without authorized
   comparable traces = BLOCKED, with replayable task set + acceptance
   commands delivered. No causal savings claim without same-model
   controlled evidence.
7. **Contracts/E2E.** Skills (discovery vs manual invoke vs observed
   auto-load vs correct application as separate rows; global vs repo
   sources; DSH observed behaviour kept apart from file contract; no PASS
   for auto-activation without direct observation), clean install +
   0.6.1 upgrade path, export/sync idempotence, user edits, third-party
   files, missing refs, corrupt pointers, interruption; Markdown rules the
   checker actually enforces; templates vs checked-in skill trees byte
   compare; task/evidence lifecycle (single active item, loop/stage/drift/
   checkpoint/resume/archive, failed verdict, missing refs, type-swap and
   unrelated-ref rejection, empty allowlist, config-change revalidation,
   CLI/MCP/status/close-gate parity); CLI/SDK/MCP/schemas/config parity
   (exit codes, JSON, handshake/list/call, stdout purity, timeout/cancel,
   SDK consumer, package contents); VS Code/Action smoke via existing
   contracts; robustness (privacy/scrub/exclude, bad config, Unicode/long
   paths, large files, symlink escape refusal, interruption recovery,
   offline). Desktop/updater/document/tunnel live trials out of scope and
   labelled as such; installed GUI never launched.
8. **Final gates + report.** Full repo chain on the final commit
   (lint, format:check, check:markdown, check:text-hygiene, typecheck,
   build, schema/parity, tests, CLI + package smoke, config check, doctor,
   doctor --ci, sync --check, task doctor, scan --ci, git diff --check),
   FULL vs DOCS_ONLY CI distinction, every skip/infra failure named.
   Evidence/task/docs/CHANGELOG updated; old evidence never rewritten.
   Final Turkish report: separate **0.6.2 birleştirme önerisi** and
   **1.0 hazırlığı** lines with rationale, blockers, evidence; per-project
   engine/user tables; scanner matrix; PASS/FAIL/BLOCKED/N/A per control.
   The second private test repo is read-only and is never named or
   described in this repo, evidence, Git, PR or CI; its results live only
   in the user's local report as "Proje B".

## Out of scope

- Merge, tag, release, npm publish, version bump, workflow dispatch,
  history rewrite, force-push, new PRs, PR status changes.
- Remote cloning of test inputs; global ackit binary/install; Desktop GUI;
  global MCP; ChatGPT Local MCP; user settings; external model/API
  sessions, subagent-driven model spend beyond this session's authorized
  local harness, paid services.
- Writing anything into the private read-only repo (no test/install/build/
  sync/hook/cache writes there); copying tracked-but-sensitive files
  (secrets, .env, dumps, logs, .git, dependencies, generated output) into
  test snapshots; private-repo identity/details in this repo.
- Threshold loosening, broad ignores, gate weakening, `force` completion,
  evidence-policy relaxation to obtain green results.
- Starting application/production servers inside test-input projects.

## Dependencies

- TASK-0171, TASK-0172 (archived; evidence reused as history, not as proof
  for the new HEAD). ADR-0044 (Accepted 2026-12-26) frozen-core scope and
  exit gates. PR #54 on this branch (verify head before push; previous CI
  run 51980556837 green for `5eeb237` is history only).

## Affected files

- `src/core/context/pack.ts` (dedupe/filter order, changed-signal scoring) +
  regression tests (`tests/integration/context/`, `tests/security/pack-json.test.ts` as applicable)
- `src/cli/commands/doctor.ts` (blocking-status label) + doctor tests
- `benchmarks/run.mjs`, `benchmarks/README.md`, `benchmarks/thresholds.json` (metric honesty)
- `docs/benchmarks/public-evidence.md` (discrepancy annotation only)
- Scanner evaluator harness/fixtures under `tests/` (new strict matrix; old
  weak assertions upgraded, never deleted silently)
- `docs/tasks/active/TASK-0173-*.md` (this task); `CHANGELOG.md` Unreleased
  section if the repo keeps one current; docs only where behaviour/docs diverge with evidence

## Required tests

- Failing-first regression per defect (pack order, double score, doctor
  label, evaluator self-tests), then focused suites, then full `pnpm test`.
- Repo gates: `pnpm lint`, `pnpm format:check`, `pnpm check:markdown`,
  `pnpm check:text-hygiene`, `pnpm typecheck`, `pnpm build`,
  `pnpm gen:schemas` (only if schema surface changed) + schema diff check,
  `pnpm smoke:cli`, `pnpm run smoke:package`, repo-built CLI `config check`,
  `doctor`, `doctor --ci`, `sync --check`, `task doctor`, `skills validate`,
  `instructions`, `scan --ci`, `git diff --check`.
- Measurement harness outputs kept outside the repo (raw JSON/CSV) with
  reproduction commands recorded in Completion notes.

## Acceptance criteria

- [ ] AC-001: Baseline pinned (branch, starting SHA, versions, clean-tree
      before/after for both roots); pre-fix build isolated before edits;
      0.6.1 only from isolated prefix; no global binary used.
- [ ] AC-002: Strict evaluator in place with self-tests; rebuilt 54-case
      matrix published per rule + overall (TP/TN/FP/FN/precision/recall/F1);
      old/new counts never directly compared; control set fixed during fixes.
- [ ] AC-003: Pack: out-of-scope-first duplicate no longer excludes changed
      file; deterministic eligible winner; one manifest entry per candidate;
      changed signal counted once; regression tests fail before/pass after.
- [ ] AC-004: Doctor: refusal preserved (no writes, AGENTS.md untouched);
      detail names true blocking status; plain vs --ci exit contract and CI
      effect documented; three sync scenarios tested separately.
- [ ] AC-005: Benchmark: cacheHitRatio backed by counters or renamed/
      redefined everywhere it appears; public-evidence discrepancy annotated
      with row-sum evidence; measured/estimated/illustrative separated.
- [ ] AC-006: Engine comparison: 0.6.1 vs pre-fix vs candidate on fixed
      snapshots, >=5 interleaved matched reps, medians/spread/raw samples,
      cache-state separation, failures retained; >10% median regressions
      investigated and explained.
- [ ] AC-007: User-value determinism at 4K/8K/16K across profiles
      (coverage, relevance share, missed critical, wasted/repeat tokens,
      archive share, determinism, serialized bytes vs estimated tokens);
      real-agent comparison BLOCKED with replayable task set if no
      authorized comparable traces exist.
- [ ] AC-008: Contracts/E2E rows recorded (skills honesty levels, install/
      upgrade, Markdown enforced rules, task/evidence lifecycle, CLI/SDK/
      MCP parity, robustness/offline); unverifiable rows labelled BLOCKED/N/A,
      never PASS by file presence.
- [ ] AC-009: Full gates green on final commit (or pre-existing failures
      distinguished with evidence); skips/infra failures named; FULL vs
      DOCS_ONLY stated; final HEAD CI checked after push.
- [ ] AC-010: Both original trees unchanged except this task's focused
      commits on this branch; temporary copies cleaned (ownership-verified
      only); no private-repo data in repo/Git/PR/CI; no merge/tag/release.
- [ ] AC-011: Final Turkish report delivered locally with separate
      0.6.2 merge recommendation and 1.0 readiness verdicts, each with
      rationale, concrete blockers and evidence links; Proje B section kept
      out of repo artifacts.

## Test steps

1. Pin baseline: branch/HEAD/status/diffs both roots; build; `--version`;
   report-mode CLI inventory (help) before gates.
2. Reproduce doctor trio + JSON + dry-run; verify no-write via tree hash.
3. Reproduce pack order/scoring defects on synthetic temp fixtures via SDK.
4. Build strict evaluator + self-tests; run 54-case crosswalk on pre-fix
   engine; freeze control set.
5. Isolate 0.6.1 + pre-fix builds; fixed snapshots; interleaved engine runs.
6. Fix defects one by one (failing test -> minimal fix -> focused pass ->
   same-condition re-measure -> focused commit). Push per fix group only
   while branch/PR/head authorization holds; stop pushing if it diverges.
7. Deterministic user-value measurements; contracts/E2E rows.
8. Full gates on final commit; push; verify exact-head CI; cleanup temp.
9. Evidence sync/verify/validate; complete task; final Turkish report.

## Security considerations

Synthetic secrets only (clearly fake values), never printed by renderers;
no secret values, absolute local paths or private-repo details in commits,
evidence, manifests or reports. Test snapshots exclude secrets, .env,
dumps, logs, .git, dependencies and generated output; symlinks/junctions
not followed out of root. Temp HOME/cache inside owned temp dirs. Offline
product behaviour asserted; no network calls from product code.

## Risks

- Pack order fix changes golden manifests — full pack suites guard; winner
  must stay deterministic (score desc, path asc).
- Doctor label change may break docs-behavior contracts — run contract suites.
- Benchmark rename breaks thresholds/baseline comparability — keep old field
  semantics documented or dual-report during transition.
- 0.6.1 isolated install may be unavailable offline — record BLOCKED for that
  leg only and continue other measurements; never fall back to a global binary.
- Timing noise on this machine — interleaving + medians + spread; no p95
  claims from 5 samples; no mandatory time gates in CI.

## Rollback plan

Per-fix focused commits revert independently. Evaluator/benchmark-doc
changes are additive/annotative. Temp trees are disposable; originals are
never written, so no data rollback is needed there.
