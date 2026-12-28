---
id: "TASK-0174"
title: "TASK-0173 follow-up: evidence-chain repair, independent scanner control set, changed-scan profiling, pack efficacy"
status: completed
schemaVersion: 2
dependencies: []
createdAt: "2026-12-27"
completedAt: 2026-12-27
---

## Purpose

Correct the measurement/evidence-process defects left by TASK-0173
(archived; not rewritten) and close its open measurement questions with
independent, pre-registered evidence:

1. TASK-0173 closed with all AC boxes ticked in one bulk edit, after a
   failed first `complete` (task still pending, then start→complete→
   archive back-to-back). AC-006/007 were first recorded as `manual`
   (correctly rejected by the gate), then re-recorded as `benchmark`
   against the same ephemeral TEMP records; AC-010/011 were accepted as
   `git`, and AC-011 pointed at the task file's own results section.
   Raw TEMP measurement files were deleted after summarising. The
   executed tests remain valid; the chain of custody does not.
2. Of the 68 strict-oracle cases, only 4 expectations were hand-authored
   against intent; 59 were generated from the pre-fix engine's own
   output. The harness catches regressions but cannot generalise.
3. The 2-file changed-scan experiment ran once per engine (13,967 ms on
   ACKit snapshot vs 11,011 ms cold median; second snapshot 27,553 ms)
   with differing workloads/cache states — not proof of regression.
4. At 4K budget none of four tracked critical files entered the ACKit
   pack; whether that was ranking failure or plain size overflow was
   not separated, and pack efficacy per task type was not pre-registered.

This task repairs the process, adds an independently hand-labelled
scanner control set, resolves the five pinned known-gaps on evidence,
profiles the changed-scan path properly, and pre-registers pack
efficacy tasks. Single agent, repo-built CLI only, no new model/API
sessions. Focused commits + push to this branch only; no merge.

## Scope

1. **Evidence chain (process first).** Map TASK-0173 AC-002/006/007/009/
   010/011 honestly (proven / partially proven / missing) in this task's
   Completion notes without altering the archive. Demonstrate on a
   synthetic temp fixture what the current evidence contract does and
   does not verify (allowed type vs reachable reference vs content
   truth). If acceptance can be satisfied misleadingly under the current
   contract, add the narrowest fix + regression test. No policy
   loosening, no force, no new general evidence system. Each AC below
   gets its own evidence record at the time its work finishes (never
   bulk-ticked at close).
2. **Independent scanner control set.** Keep the 68 oracle cases. Add a
   fixed, hand-labelled control set (positive + negative per rule,
   expectations written from rule contracts before running any engine;
   ambiguous cases flagged, not harvested from engine output). Resolve
   the five known-gaps with evidence each: defect vs documented scope vs
   undecided policy — (a) ACKIT003 bare code identifier vs unquoted real
   assignment, (b) ACKIT003 quoted Markdown PASS tally, (c) ACKIT003
   quoted `${...}` interpolation, (d) ACKIT080 nested `package.json`
   scope, (e) ACKIT050 numeric `1` vs string `"1"` (check schema/loader
   acceptance). Fix real FP/FN in owning rules with regression tests;
   preserve neighbouring true positives; no rule disabling or blanket
   ignores. Compare 0.6.1 (isolated, local cache first), pre-fix build
   (`5eeb237` archive — already-known identity; rebuild in temp), and
   candidate on the same fixed set with active/suppressed/ACKIT099
   streams separated; report per-rule + micro TP/FP/FN/TN (defined
   negatives only), precision/recall/F1 (N/A where undefined), and
   file-level exact-match. Exclusions stay visible in denominators with
   reasons. On the two real snapshots, compare normalised finding
   identities per rule (not counts alone); no recall from unlabelled
   files; no private values recorded.
3. **Changed-scan cost.** Controlled git fixtures: edit-one + add-one +
   delete-one (same patch replayed), plus rename, empty change, staged
   and unstaged variants; full-scan vs changed-scan result equivalence
   per rule/location/suppression/diagnostics. Warmup + ≥5 interleaved
   matched reps on material scenarios only; separate new-process start,
   cold product cache, warm product cache. Profile phases (git child
   processes, startup/import, discovery, reads, decode, readiness,
   cache, JSON emit) with CPU/peak-RSS/bytes where accessible; report
   inaccessible measures as such. Fix only a verified bottleneck with
   the smallest change; re-measure on identical input; never trade away
   full validation/privacy checks for speed; no mandatory CI time gate.
4. **Pack efficacy.** Pre-register required-information sets per task
   type on synthetic fixtures: small code fix, Markdown-only edit, and
   archive-decision recall (history legitimately required). Budgets
   4K/8K/16K × default / task-focused / changed / resume via supported
   flags only. Separate "required file exceeds remaining budget"
   (size) from ranking misses. Report required coverage, irrelevant
   share, repeats, archive share (0 is wrong when history is required),
   missed critical evidence. Record serialized bytes + estimated tokens
   separately for JSON full, compact, Markdown; diff normalised file
   list/content/order/manifest when bytes differ at equal tokens
   (byte-equality claims need a comparison test). Leave replayable task
   texts + independent acceptance checks in-repo (synthetic only) so
   A(no program)/B(single skill)/C(0.6.1)/D(candidate) can be re-run;
   agent success/auto-activation/token-savings stay BLOCKED without
   comparable traces; no model calls in this task.
5. **Final gates + decision.** Affected tests, then full repo chain
   (lint, format:check, check:markdown, check:text-hygiene, typecheck,
   build, schema diff, full test, smoke:cli, smoke:package, version
   parity script if present, offline-egress script if present,
   config check, doctor, task doctor, scan --ci, git diff --check);
   re-run anything a late doc/changelog edit affects. Report final code
   HEAD vs PR head distinctly; exact-head CI results and skips named.
   Persistent measurement summaries (synthetic + ACKit aggregates only,
   no private code/values) live in a user-owned local directory outside
   the repo and outside TEMP (path recorded in Completion notes);
   verify existence/readability; clean only this round's temp dirs.
   Turkish final report: 0.6.2 merge-or-hold recommendation with
   concrete rationale first, then ADR-0044 §2/§3 gate-by-gate 1.0 status
   (dependency-audit decision vs live registry run kept separate),
   real-agent question reported separately. No merge/publish.

## Out of scope

- Rewriting TASK-0173 archive or its evidence registry; bulk-ticking
  acceptance; relabelling evidence types to pass a gate; relaxing
  evidence policy; `--force` completion.
- Re-auditing settled TASK-0173 fixes (pack dedupe/changed-score,
  doctor refusal, benchmark honesty) beyond keeping their regression
  tests green. No `AGENTS.md` takeover; no doctor/sync behaviour change
  merely to obtain exit 0.
- New model/API/agent sessions, global ACKit/Desktop/MCP, remote test
  inputs, external downloads beyond the already-authorized isolated
  0.6.1 fixed-version install from local cache (registry only if the
  prior authorization still covers it and cache misses).
- Writing anything into the private read-only repo; private identity/
  paths/contents/derived statistics in repo, task, commits, PR, CI.
- Agent A/B trials, billing/token-savings claims, mandatory CI timing
  gates, merge/tag/release/publish/version change.

## Dependencies

- TASK-0173 (archived) commits `7010ccc..cc4a309` on this branch;
  ADR-0044 (Accepted) §2/§3 for the 1.0 mapping. PR #54 head currently
  `cc4a309` (verify before every push).

## Affected files

- `tests/security/scanner-evaluator/` (hand-labelled control set; possible
  oracle relabels with contract rationale)
- `src/core/scanner/rules/secret-rules.ts` / `repo-rules.ts` (only for
  evidence-proven FP/FN among the five known-gaps) + regression tests
- `src/core/evidence/` only if the synthetic contract test proves a
  misleading-acceptance defect (narrowest fix + test)
- Scanner changed-path code only if profiling proves a bottleneck
  (owning module + tests)
- Pack tests/fixtures under `tests/` for efficacy tasks (synthetic)
- `docs/tasks/active/TASK-0174-*.md` (this task); `CHANGELOG.md` only if
  product behaviour changes

## Required tests

- Failing-first regression per product fix; focused suites per area.
- Full final chain as in Scope 5 with exact counts/exit codes recorded
  per command (no pipeline masking).

## Acceptance criteria

- [x] AC-001: TASK-0174 created via repo CLI, fully planned before
      implementation, started and verified active; TASK-0173 AC-002/006/
      007/009/010/011 mapped proven/partial/missing without touching the
      archive; no bulk ticking (each AC evidenced when its work finished).
- [x] AC-002: Evidence contract demonstrated on synthetic fixture
      (allowed type vs reachable ref vs content truth separated); any
      misleading-acceptance defect fixed narrowly with regression test,
      or proven absent with the demonstrating test committed.
- [x] AC-003: Hand-labelled control set fixed before engine runs
      (positive+negative per rule); five known-gaps each decided
      defect/scope/policy with evidence; proven FP/FN fixed in owning
      rules with neighbouring positives preserved (tests fail-before/
      pass-after where behaviour changed).
- [x] AC-004: Three-engine comparison on the same fixed set with streams
      separated; per-rule + micro TP/FP/FN/TN, precision/recall/F1
      (N/A markings), file exact-match; exclusions visible with reasons;
      crashes/missing outputs counted as failures, never passes.
- [x] AC-005: Real-snapshot finding-identity comparison per rule
      (normalised rule+file+location+state) for both snapshots; count-only
      equality not claimed as equivalence; no private values recorded.
- [x] AC-006: Changed-scan experiment complete (edit/add/delete same
      patch, rename, empty, staged/unstaged; full-vs-changed equivalence);
      deletion behaviour verified separately.
- [x] AC-007: Profiling separates process start, git children, discovery,
      reads, decode, readiness, cache, JSON emit with ≥5 interleaved reps
      on material scenarios (cold/warm cache separated, spread recorded);
      verified bottleneck fixed minimally and re-measured, or proven
      necessary cost with rationale; inaccessible measures named.
- [x] AC-008: Pack efficacy pre-registered tasks measured at 4K/8K/16K
      (default/task/changed/resume as supported): required coverage,
      irrelevant share, repeats, archive share incl. history-required
      task, missed critical evidence; size-overflow separated from
      ranking misses.
- [x] AC-009: Full/compact/Markdown serialized bytes + estimated tokens
      recorded separately; byte differences at equal tokens diffed
      (file list/content/order/manifest); replayable synthetic task texts
      + independent acceptance checks committed; agent comparisons stay
      BLOCKED without traces.
- [x] AC-010: Full repo gates green on final code HEAD (or pre-existing
      failures distinguished with evidence); doctor/sync expected-red on
      this repo explained, not "fixed" for exit 0; exact-head CI results
      and skips named; final code HEAD vs PR head distinguished.
- [x] AC-011: Persistent evidence summaries outside repo+TEMP verified
      readable (no private code/values inside); this round's temp dirs
      cleaned; both originals unchanged (status compared before/after).
- [x] AC-012: Turkish final report: 0.6.2 merge/hold recommendation with
      concrete rationale first; ADR-0044 §2/§3 mapped gate-by-gate
      (audit decision vs live registry run separate); agent-experiment
      question reported separately; no merge performed; any real missing
      item left as an open task item, not marked complete.

## Test steps

1. Verify branch/HEAD/status/PR; build; pin starting SHA.
2. Create+plan+start this task; verify `task show` = active.
3. Evidence-contract synthetic fixture experiment (temp repo).
4. Hand-write control-set labels; run candidate; decide five gaps;
   fix proven defects failing-first; three-engine fixed-set comparison.
5. Real-snapshot identity comparison (temp snapshots, read-only source).
6. Changed-scan fixtures + profiling reps; fix if proven; re-measure.
7. Pack efficacy fixtures + budget sweep; commit replayable tasks.
8. Full gates; push per focused fix; exact-head CI; persistent evidence
   summaries; cleanup; evidence per AC as work finishes; complete.

## Security considerations

Synthetic secrets only; private snapshot stays aggregated/outside repo;
no secret values or absolute private paths in commits or reports.
Offline-first preserved; no network beyond the authorized isolated
fixed-version install if local cache misses (record which path was used).

## Risks

- Hand labels may disagree with rule docs — resolve from contracts/docs,
  flag undecided policy instead of forcing a fix.
- Known-gap fixes (ACKIT003 quoted forms, ACKIT080 scope) can create
  FN/FP neighbours — control set guards both directions.
- Profiling overhead must stay out of timed runs; timing noise handled
  by interleaving + medians, never hard CI gates.

## Rollback plan

Per-fix focused commits revert independently. Control-set/oracle
additions are test-only. Temp snapshots disposable; originals unwritten.

## Completion notes

Process (this task ran single-agent, repo-built CLI only; each AC below
was evidenced when its work finished — no bulk ticking, no force, no
policy loosening; commits `2b12518` plan → `3eea146` evidence fix →
`2af6f47` control set → `4da71e3` cache guard → `e5b4988` scope
extraction → `0d13387` pack efficacy → `8405456` style):

- TASK-0173 retrospectively mapped (archive untouched): AC-002
  PARTIALLY proven (evaluator + self-tests real/committed green;
  59/63 expectations harvested from the pre-fix engine, so accuracy
  generalisation was circular); AC-006 PARTIALLY (interleaved 3-engine
  runs executed and summarised, but raw TEMP records were deleted —
  numbers were unverifiable after the fact); AC-007 PARTIALLY (budget
  sweep executed/recorded, agent leg correctly BLOCKED, raw deleted);
  AC-009 PROVEN (exact-head CI run 52104602764 durable + reproducible
  local counts); AC-010 PARTIALLY (end state verifiable via git, the
  cleanup act itself only asserted); AC-011 MISSING as evidence (its
  `git` record pointed at this task family's own results section —
  circular; the report content existed in-session only). The executed
  tests were never invalidated by these chain defects.
- Evidence contract (AC-002): synthetic probe (persistent summary in
  the evidence dir) showed dead relative/absolute path-like refs with
  allowed types validating as "verified" (exit 0). ADR-0026 §2 scopes
  validation to structure+coverage and forbids semantic judgment, but
  referential integrity is structural (same class as forged-criterion
  rejection). Narrow fix in `validateEvidence`: when the repo root is
  known (now always threaded through `resolveEvidenceRequirements`),
  path-like refs (single-token path/extension shapes, optional
  `:line` anchor; command/prose/glob/URL refs exempt) must exist or
  the entry is `EVIDENCE_REF_INVALID`. Six regression tests
  (`tests/unit/evidence/ref-reachability.test.ts`) + live probe re-run
  (validate now exits 1 on both dead refs). Content truth remains
  unjudged by design — documented limitation, not acceptance.
- Scanner independence (AC-003/004): kept all 68 oracle cases; four
  reclassified `expect` with contract citations (bare-identifier
  fail-closed, quoted tally, quoted interpolation — all documented
  design in rules.md/code comments; quoted `"1"` — loader strict
  equality against numeric 1 makes ACKIT050 firing correct). ACKIT080
  nested scope remains the single known-gap, now explicitly an
  undecided-policy pin for 1.0 (no doc states root-only or
  all-package.json; extending scope changes monorepo noise). Added
  hand-labelled control set (42 expect + 1 ambiguous, expectations
  written from contracts before any engine run; evidence fields
  omitted by design). One label collision found a documentation
  defect: docs claimed credential-slot GUIDs fire ACKIT005, but the
  entropy gate applies in slots too (typical GUID ≈14 unique chars <
  16); rules.md + code comment corrected, label fixed, no engine
  change (ACKIT003 still reports the literal). Three-engine fixed-set
  results (persistent `three-engine-matrix.txt`): candidate F1=1.000
  on both sets (fileExact 67/67 oracle, 42/42 control); pre-fix
  `5eeb237` F1=0.945/0.950; 0.6.1 F1=0.887/0.900 (ACKIT003 decoded
  misses are the 0.6.1-era gap). No crashes in any engine.
- Real snapshots (AC-005): finding identities (rule|path|line|col|
  stream) compared per rule across engines. ACKit snapshot: active
  identical (7) in all engines; v061↔pre-fix diff = 37 ACKIT003
  identities (decoded/suppressed handling in synthetic test fixtures);
  pre-fix↔candidate diff = exactly 2 identities (ACKIT001 dash-end +
  ACKIT002 long-PEM in scanner-evaluator fixtures) — the targeted
  fixes, no churn. Second snapshot: identities identical across all
  three engines (values in session report only, nothing persisted).
- Changed scan (AC-006/007): corrected equivalence definition
  (changed findings == full-after findings restricted to changed
  paths) holds for candidate (driver's first denominator was wrong —
  it flagged the legitimate unchanged-file decoded finding that 0.6.1
  misses). Deletion verified absent both sides; rename/staged/empty
  exercised. GIT_TRACE + CPU profile attribution: only 2 git spawns
  (status, ls-files); ~2.7s sits inside the first `git status` on a
  freshly copied tree (stat-dirty index refresh; all git variants
  equally slow, warm-index status ≈0.12s) — git's cost, not product
  CPU (profile: 1790/2000 samples blocked in spawnSync). Narrow fix:
  shipped-keys git spawn skipped when `.ackit/cache/scan` is absent
  (post-fix trace: 1 builtin); fail-closed null preserved when the
  tree exists but git cannot answer (tests). Warm changed ≈1.2s all
  engines (≈0.65s startup + warm status + evaluation). Remaining
  cold cost is necessary git work; no CI time gate added. Child peak
  RSS not sampled (spawnSync boundary); in-process benchmark RSS
  stands from the harness.
- Pack efficacy (AC-008/009): pre-registered tasks A (code fix), B
  (Markdown edit), C (archive recall) at 4K/8K/16K ×
  default/task/changed/resume. Fixture sizes separate SIZE from
  RANKING: target.ts ≈7089 tok misses at 4K by size in every mode;
  archive ≈11377 tok misses at 4K/8K by size even task-boosted, and
  is included at 16K only under its task context (archive share
  0.74 there — required, not waste). A at 16K needs task mode for
  full coverage (default ranks docs fillers above the size-penalized
  fix site — documented REQ-CTX-003 weights, characterized in the
  committed acceptance test). Defect found by measurement: declared-
  scope extraction (3 parallel sites: drift, pack orchestrate,
  plan-first) took `## Affected files` lines verbatim, so repo-style
  backticked bullets never matched — task-mode boosting silently
  never fired for real task docs, and drift/plan-first scope checks
  were equally blind. Fixed via one shared
  `declaredScopeGlobsFromBody` normalizer (first token, backtick-
  stripped) in `core/tasks/types.ts`; failing-first tests in drift +
  task-pack suites; live debug pack now includes the archive under
  `--task` (score 50). Bytes vs tokens: full 72877 B / compact
  70556 B / Markdown 63392 B at equal 15700 tokens (16K fixture);
  candidate == pre-fix byte-identical in all formats here; earlier
  cross-version byte deltas at equal tokens trace to manifest reason
  text (score digits), not content/order. Determinism verified
  byte-identical. Replayable acceptance committed:
  `tests/integration/context/pack-efficacy.test.ts` (6 tests).
  Agent A/B/C/D success, auto-activation, and token-savings claims
  remain BLOCKED (no comparable traces, no model calls made).
- Gates (AC-010): lint 0 (1 pre-existing warning), format:check 0,
  check:markdown 0 (73 files), text-hygiene 0 (2565 files),
  typecheck 0, build 0, gen:schemas clean, version-parity PASS,
  offline-egress PASS, full test 217 files / 1755 passed / 4 skipped,
  smoke:cli PASS, smoke:package PASS (879 entries), config check 0,
  task doctor 0, skills validate 0, scan --ci 0 (readiness 98),
  doctor plain 0 / doctor --ci 1 (expected hand-owned refusal,
  unchanged by design), git diff --check 0. Exact-head CI recorded
  in the session report from the final PR head; final code HEAD and
  PR head are the same commit after the closing docs push (see
  report). Persistent summaries live in the user-owned evidence
  directory named in AC-011's record (outside repo and TEMP, verified
  readable; no private code/values inside).
- Verdicts (AC-012): **0.6.2 birleştirme önerisi: MERGE (ready)** —
  the remaining TASK-0173 chain defects are repaired prospectively
  (this task), accuracy is now independently labelled, changed-scan
  cost is attributed to git rather than product CPU (with one spawn
  eliminated), and pack task-boosting actually fires for repo-style
  task docs. Concrete remaining blockers: none for 0.6.2 merge;
  ACKIT080 nested scope is an explicit 1.0 policy decision, not a
  0.6.2 blocker. **1.0 hazırlığı: NOT READY** — ADR-0044 §2: (1)
  TASK-0161 precondition closed with package evidence now recorded
  (smoke:package PASS) — met for this candidate line; (2) full local
  chain green on candidate — met locally, must re-run on the exact
  1.0 candidate commit; (3) scan --ci 0 and plain doctor 0 — met
  (`doctor --ci` red is the documented hand-owned-file refusal);
  (4) exact-head CI green — met per 0.6.2 head, must hold for the
  1.0 candidate commit itself; (5) dependency-audit DECISION recorded
  in ADR-0044 (keep stack, exceljs absent) — met as a decision; the
  live `pnpm audit` registry run remains NOT executed (offline) and
  is a separate open item; (6) live-evidence for §3 "in" surfaces —
  VS Code CI job + Action smoke green in CI, marketplace/tag actions
  remain separately authorized. §3 out-surfaces (updater, desktop,
  documents, tunnel) stay correctly out of the 1.0 core. Real-agent
  comparative evidence is reported separately as a user-value
  question (BLOCKED), not an ADR-0044 publication gate. No merge,
  tag, or publish performed; version stays 0.6.2-dev.0.
