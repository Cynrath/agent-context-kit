---
id: "TASK-0174"
title: "TASK-0173 follow-up: evidence-chain repair, independent scanner control set, changed-scan profiling, pack efficacy"
status: pending
schemaVersion: 2
dependencies: []
createdAt: "2026-12-27"
completedAt: null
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

- [ ] AC-001: TASK-0174 created via repo CLI, fully planned before
      implementation, started and verified active; TASK-0173 AC-002/006/
      007/009/010/011 mapped proven/partial/missing without touching the
      archive; no bulk ticking (each AC evidenced when its work finished).
- [ ] AC-002: Evidence contract demonstrated on synthetic fixture
      (allowed type vs reachable ref vs content truth separated); any
      misleading-acceptance defect fixed narrowly with regression test,
      or proven absent with the demonstrating test committed.
- [ ] AC-003: Hand-labelled control set fixed before engine runs
      (positive+negative per rule); five known-gaps each decided
      defect/scope/policy with evidence; proven FP/FN fixed in owning
      rules with neighbouring positives preserved (tests fail-before/
      pass-after where behaviour changed).
- [ ] AC-004: Three-engine comparison on the same fixed set with streams
      separated; per-rule + micro TP/FP/FN/TN, precision/recall/F1
      (N/A markings), file exact-match; exclusions visible with reasons;
      crashes/missing outputs counted as failures, never passes.
- [ ] AC-005: Real-snapshot finding-identity comparison per rule
      (normalised rule+file+location+state) for both snapshots; count-only
      equality not claimed as equivalence; no private values recorded.
- [ ] AC-006: Changed-scan experiment complete (edit/add/delete same
      patch, rename, empty, staged/unstaged; full-vs-changed equivalence);
      deletion behaviour verified separately.
- [ ] AC-007: Profiling separates process start, git children, discovery,
      reads, decode, readiness, cache, JSON emit with ≥5 interleaved reps
      on material scenarios (cold/warm cache separated, spread recorded);
      verified bottleneck fixed minimally and re-measured, or proven
      necessary cost with rationale; inaccessible measures named.
- [ ] AC-008: Pack efficacy pre-registered tasks measured at 4K/8K/16K
      (default/task/changed/resume as supported): required coverage,
      irrelevant share, repeats, archive share incl. history-required
      task, missed critical evidence; size-overflow separated from
      ranking misses.
- [ ] AC-009: Full/compact/Markdown serialized bytes + estimated tokens
      recorded separately; byte differences at equal tokens diffed
      (file list/content/order/manifest); replayable synthetic task texts
      + independent acceptance checks committed; agent comparisons stay
      BLOCKED without traces.
- [ ] AC-010: Full repo gates green on final code HEAD (or pre-existing
      failures distinguished with evidence); doctor/sync expected-red on
      this repo explained, not "fixed" for exit 0; exact-head CI results
      and skips named; final code HEAD vs PR head distinguished.
- [ ] AC-011: Persistent evidence summaries outside repo+TEMP verified
      readable (no private code/values inside); this round's temp dirs
      cleaned; both originals unchanged (status compared before/after).
- [ ] AC-012: Turkish final report: 0.6.2 merge/hold recommendation with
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
