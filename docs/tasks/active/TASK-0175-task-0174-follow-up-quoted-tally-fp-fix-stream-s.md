---
id: "TASK-0175"
title: "TASK-0174 follow-up: quoted tally FP fix, stream-separated rescoring, real-project changed timing"
status: pending
schemaVersion: 2
dependencies: []
createdAt: "2026-12-27"
completedAt: null
---

## Purpose

Three narrow pre-merge checks left open by TASK-0174 (archived, not
rewritten; its evidence-reachability, backtick scope-extraction, and
cache-spawn fixes are preserved):

1. TASK-0174 reclassified the quoted Markdown tally
   (`pass: "12/12 tests"`) as a documented ACKIT003 positive. Passing
   the control set does not prove the warning is useful: a quoted test
   tally is not a credential. Verify the noise on the running engine
   and remove it with a context-sensitive fix if proven.
2. The TASK-0174 three-engine summary merged active+suppressed streams
   and keyed findings without stream state, so a finding moving
   streams could hide. Recompute stream-separated scores from the
   preserved raw data (`three-engine-raw.json` in the persistent
   evidence dir) with the in-repo strict evaluator semantics; never
   present unrecorded fields as measured.
3. The 27,553 ms single changed-scan measurement on the second
   snapshot was never diagnosed there (the git-index-refresh finding
   came from a 304-file synthetic copy). Verify the diagnosis on both
   real snapshots with matched reps, separating copied-index effects
   from warm-index reality.

## Scope

1. **Quoted tally FP (ACKIT003).** Reproduce `pass: "12/12 tests"` in
   Markdown on the current engine; test same-semantics variants
   (quoted/unquoted × LF/CRLF × case × table/list/JSON forms) before
   fixing. Write the failing expectation first (new test fails on the
   pre-fix engine). Fix narrowly and context-sensitively: extend the
   existing structured-tally guard to quoted tally values for the
   exact `pass` result label — no pass-only blanket exception beyond
   the tally shape (label + count-unit both required, as today).
   Distinguish and explicitly disposition: variable references,
   call results, evaluated templates (TS template literals), plain
   double-quoted `${...}` strings (NOT evaluated templates — do not
   blanket-exempt ambiguous values), plain-text placeholders, and
   real literal assignments. Neighbouring positives must stay:
   `password = "12/12 tests"`, `pass = "hunter2secret"`, and a real
   finding on the same line as an exempt tally. Scanner, pack gate,
   and export guards share ACKIT003 — verify no secret-bearing
   content becomes exportable (pack gate tests + decoded JSON cases).
   Keep catalog/cache-schema discipline: if rule semantics change,
   bump RULE_SCHEMA_VERSION per cache.ts header rule and update docs
   (rules.md precision notes) to match. Unresolvable ambiguities stay
   fail-closed with written justification.
2. **Stream-separated rescoring.** Read-only inspect the preserved
   `three-engine-raw.json` (TASK-0174 engines: 0.6.1 isolated,
   pre-fix `5eeb237`, candidate at that time — not `cc4a309`).
   Recompute per-stream (active / suppressed / ACKIT099 advisories
   separate multisets; stream mismatch = FP in actual stream + FN in
   expected stream; file-exact requires all streams exact) for both
   fixed sets, per rule + micro, with exclusions visible
   (oracle nested known-gap, control ambiguous, GUID case relabel
   after first run disclosed). Missing fields in raw data are
   reported as missing, never invented. Add evaluator self-tests for
   stream-swap (verify existing coverage; extend for advisory-stream
   swap, duplicate advisory, crash/empty-output handling at the
   comparison layer). Leave reusable recompute code in the persistent
   evidence dir; never overwrite the raw file.
3. **Real-project changed timing.** Build safe isolated snapshots of
   both projects (tracked files only, sensitive categories excluded,
   synthetic git, isolated HOME; second project read-only, nothing
   written there). On identical edit/add/delete patches: ≥5 matched
   interleaved reps; separate (a) fresh-copy index state, (b)
   warm-index same-directory state, (c) cold vs warm product cache;
   record separate git status timings. Compare changed vs full
   findings on the changed paths. If 27,553 ms does not reproduce,
   say so plainly. No synthetic-to-real transfer, no single-sample
   percentages. Fix only a proven product bottleneck (narrow +
   regression test + re-measure); otherwise document the necessary
   cost. Second-project results only in the local user report;
   persistent summaries contain no private code/values (ACKit +
   synthetic records only; second-project numbers stay in-session).
4. **Close-out.** Affected tests then full repo gates (lint, format,
   markdown, text-hygiene, typecheck, build, full test, smoke:cli,
   smoke:package, version parity, offline egress, config check,
   doctor, task doctor, scan --ci, schema/diff checks); re-run
   anything a late edit touches. Final code HEAD vs PR head
   distinguished; exact-head CI results and skips named (final CI
   not-yet-run is never written as pass). Per-AC evidence recorded
   as each item finishes. Turkish short report: FP before/after,
   stream-separated corrected scores, both projects' timings,
   remaining real blockers, single merge recommendation.

## Out of scope

- Reopening settled TASK-0173/0174 fixes (pack dedupe/changed score,
  doctor refusal, benchmark honesty, evidence reachability,
  backtick scope extraction, cache-spawn guard) beyond keeping
  their tests green. No AGENTS.md takeover; no exit-0 cosmetics.
- Broad ACKIT003 redesign, threshold tuning without FP/FN evidence,
  disabling rules, blanket ignores, new model/agent sessions,
  global tooling, remote inputs beyond the authorized isolated
  fixed-version 0.6.1 install if needed for rebuilds.
- Writing private-project information into repo/Git/PR/CI; agent
  A/B trials or savings claims; merge/tag/release/publish.
- The ACKIT080 nested-scope policy decision and the real-agent cost
  experiment (separate items; not blockers invented here).

## Dependencies

- TASK-0174 (archived) commits through `bcb96de`; persistent raw
  measurement record in the task-0174 evidence directory (read-only
  input for §2). PR #54 head `bcb96de` at task creation (verify
  before each push).

## Affected files

- `src/core/scanner/rules/secret-rules.ts` (tally guard) +
  `src/core/cache/cache.ts` (RULE_SCHEMA_VERSION bump if semantics
  change) + `docs/reference/rules.md` (precision notes)
- `tests/security/scanner-evaluator/control-oracle.json` (tally case
  expectation change with recorded reason) + secrets/evaluator tests
- `tests/security/scanner-evaluator/` evaluator self-tests (stream
  scenarios) if gaps found
- `docs/tasks/active/TASK-0175-*.md` (this task); CHANGELOG.md
  Unreleased entry for the FP fix

## Required tests

- Failing-first: quoted tally variants fail on pre-fix engine.
- Neighbour positives preserved (password-field tally-shaped value,
  non-tally quoted pass value, same-line real finding).
- Pack/export guard: tally in Markdown packable, credential in
  decoded JSON still blocked.
- Full gates per Scope 4 with exact counts.

## Acceptance criteria

- [ ] AC-001: TASK-0175 created via CLI, planned before implementation,
      started and verified active; TASK-0174 fixes preserved (their
      tests green, no re-litigation).
- [ ] AC-002: Quoted-tally FP reproduced on pre-fix engine (recorded),
      then fixed narrowly: quoted/unquoted × LF/CRLF × case ×
      table/list/JSON tally variants produce no ACKIT003; expectation
      change rationale recorded in the case note.
- [ ] AC-003: Ambiguity dispositions written with evidence (variable
      ref / call result / evaluated template / plain double-quoted
      `${...}` / placeholder / real literal); unresolved ambiguity
      stays fail-closed with justification; no blanket exemption.
- [ ] AC-004: Neighbour positives preserved (password-literal,
      non-tally pass value, same-line real finding, decoded-JSON
      credential) in scanner and pack/export guard; cache-schema
      discipline applied if semantics changed.
- [ ] AC-005: Stream-separated rescore from preserved raw data for
      all three engines × both sets (per-stream FP/FN, file-exact
      across streams, crashes/missing never pass); GUID-case relabel
      and exclusions disclosed; missing raw fields reported, not
      invented; reusable recompute code left in persistent evidence.
- [ ] AC-006: Evaluator self-tests cover stream-swap (finding +
      advisory), duplicate records, and missing/empty output; any
      found evaluator defect fixed narrowly with regression test.
- [ ] AC-007: Both snapshots timed under matched patch with ≥5
      interleaved reps: fresh-copy vs warm-index separated, cold vs
      warm product cache separated, git timings recorded separately;
      changed-vs-full equivalence on changed paths; second-project
      diagnosis stated (27,553 ms reproduced or explicitly not).
- [ ] AC-008: Any proven product bottleneck fixed narrowly with
      regression test and same-input re-measure, or proven necessary
      cost documented; no CI time gate added.
- [ ] AC-009: Full gates green on final code HEAD (or pre-existing
      failures distinguished); doctor expected-red explained;
      exact-head CI results/skips named; code HEAD vs PR head
      distinguished.
- [ ] AC-010: Persistent summaries in the task-0175 evidence dir
      (outside repo+TEMP) verified readable, raw task-0174 file
      untouched; only this round's exact temp paths cleaned and
      absence verified; both originals unchanged.
- [ ] AC-011: Turkish short report: FP before/after, corrected
      stream-separated scores, both projects' timings, remaining
      real blockers, single merge recommendation; nested-policy and
      agent-experiment items kept separate; no merge performed.

## Test steps

1. Verify branch/HEAD/PR/status; build; pin starting SHA.
2. Create+plan+start TASK-0175; verify active.
3. Tally variants on current engine (record FP); add failing
   expectations; fix guard; neighbour + pack-guard tests; cache
   schema bump if semantics changed; docs note.
4. Stream-separated recompute from preserved raw (read-only);
   evaluator self-test gaps; disclose GUID relabel.
5. Snapshot timing experiment (both projects, read-only sources);
   git/product-cache state separation; equivalence checks.
6. Full gates; focused commits + push per fix; exact-head CI;
   persistent summaries; cleanup exact paths; per-AC evidence as
   finished; complete + archive; Turkish report.

## Security considerations

Scanner FP reduction must not open export paths: pack/handoff/bundle
gates re-verified with credential neighbours. Synthetic secrets only;
private snapshot aggregates only in-session. Offline-first preserved.

## Risks

- Tally exemption abuse (`pass: "1/2 tests"` hiding a value) — bounded
  by exact tally shape + exact `pass` label, documented.
- Rescore may move headline numbers — that is the point; raw data
  stays untouched so anyone can recompute.
- Timing variance on this machine — interleaving + medians + separate
  git timings; no gates derived from noisy samples.

## Rollback plan

Per-fix commits revert independently (tally guard, cache bump if any).
Rescore is read-only over preserved raw data. Temp trees disposable.
