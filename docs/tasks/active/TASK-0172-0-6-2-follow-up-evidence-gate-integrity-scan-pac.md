---
id: "TASK-0172"
title: "0.6.2 follow-up: evidence gate integrity, scan-pack JSON consistency, token and scanner performance, doctor/sync and Windows test flakes"
status: active
schemaVersion: 2
dependencies: []
createdAt: "2026-12-26"
completedAt: null
---

## Purpose

Follow-up to TASK-0171 (commit 3317f77, pushed to
`fix/ackit-0.6.2-stabilization`, PR #54). Fix the remaining defects found or
left open by the comparative validation, each with regression tests, pushing
per fix. No merge/tag/release/publish; version stays 0.6.2-dev.0; no global
ACKit anywhere.

## Scope

1. **Evidence gate integrity.** Root cause (verified in source):
   `EvidenceStore.verify` flips criterion status to `verified` on ANY
   appended entry, and `validateEvidence` requires ≥1 entry whose type is in
   `allowedTypes` (default excludes `manual`) — but the CLI never wires
   `allowedTypes` from config, so genuinely manual criteria have no honest
   CLI path and the only way past the gate is re-recording the same proof
   under a stronger type label (observed in TASK-0171 execution). Fix:
   - `verify` sets `verified` only when the criterion holds ≥1 qualifying
     entry under the effective requirements (history always appended).
   - Wire `evidence.allowedTypes` through ackit config (schema + loader +
     `pnpm gen:schemas`) into CLI verify/validate, MCP evidence status,
     status projection and the task completion gate, so `manual` can be
     allowed explicitly and auditably in-repo instead of by relabelling.
   - CLI verify output reflects the resulting status; validate message for
     manual-only evidence points at the config option, not at relabelling.
   - Regression tests: manual append does not flip status; qualifying append
     after manual flips and preserves history; config-allowed manual passes
     validate; default manual-only still fails validate.
2. **Scanner/pack JSON consistency.** Generic `scan` is raw-text only while
   the pack gate decodes JSON containers (TASK-0171 fix 3): the same escaped
   assignment is caught by pack and missed by scan. Fix in the scanner
   pipeline: for JSON-container files, also evaluate the canonical secret
   rules (ACKIT001–004) over decoded string keys/values, mapping drafts to
   raw offsets (located via the encoded value) and de-duplicating against
   raw findings. Regression tests: escaped assignment in .json fires in
   scan; benign JSON stays clean; raw findings unchanged (no doubles).
3. **Final scanner accuracy matrix.** Re-run the seeded fixture suite
   (40 cases + corrected probes) against the fixed scanner and publish the
   rule × outcome matrix (TP/FP/FN/TN per rule family) in completion notes;
   encode the corrected expectations as a durable contract test.
4. **Skill routing without global influence.** Verify with isolated
   environments (temp HOME/USERPROFILE, sentinel global skill, fixture repo
   without skills): CLI/MCP discovery must come only from the target repo,
   never from user/global skill dirs. Record results; fix only if leakage
   is demonstrated.
5. **Real token optimization.** Measure pack budget spend share by content
   class on the ACKit copy (expect archived task history to crowd out
   active material at constrained budgets). Improve ranking so completed/
   archived task records rank below active material at equal relevance
   (budget fill only; huge budgets still include everything that fits).
   Regression test with a constrained budget; before/after spend measured.
6. **Scanner performance regression.** 0.6.2 scan-json median was +17% on
   the ACKit copy (4032 vs 3437 ms). CPU-profile both binaries on the same
   copy, identify the hot rule, fix the hotspot without weakening
   detection, and re-measure medians. No perf claim without numbers.
7. **Windows test flakes + doctor/sync.** Desktop vault/workspace-settings
   tests flake under parallel load with ENOTEMPTY on cleanup `rmdir`
   (pending async writes/handles). Root-cause and make cleanup robust
   without weakening assertions; isolated file must pass repeatedly.
   Doctor managed-assets row hardcodes `ok: true` while its detail can
   report conflict/updates and `sync --check` exits 1: make doctor mirror
   the sync outcome (`ok` iff in sync), update comment/docs/tests.
8. **Secure temp cleanup.** After all comparisons, overwrite-then-delete
   the temp test tree (repo copies, fixtures, isolated installs, harness
   outputs) and verify absence. Nothing private-repo-specific is recorded
   in this repo (TASK-0171 convention).
9. **CI.** PR #54 on this branch; check runs for the final head, fix
   CI-failure defects owned by these changes, distinguish pre-existing
   failures with evidence. Push per completed fix. No merge.

## Out of scope

- Merge, tag, release, publish, version bump.
- Changing evidence type enum semantics beyond requirements wiring.
- Weakening any rule, threshold or test assertion.
- Recording private consumer repository identity/details in this repo.

## Dependencies

- TASK-0171 (archived) fixes already on the branch.

## Affected files

- `src/core/evidence/` (store status computation, requirements resolution)
- `src/core/config/` + `schemas/` (evidence.allowedTypes surface)
- `src/cli/commands/evidence.ts`, `src/mcp/project-tools.ts` (status),
  `src/core/status/projection.ts`, `src/core/tasks/store.ts` (gate wiring)
- `src/core/scanner/` (decoded-JSON evaluation in the pipeline)
- `src/core/context/pack.ts` (ranking: archived-task penalty)
- `src/cli/commands/doctor.ts` (managed-assets ok semantics)
- `tests/unit/desktop/` cleanup robustness (vault, workspace-settings)
- Regression tests per fix; `docs/` where contracts changed

## Required tests

- Focused regression tests per fix (fail before / pass after).
- Final: typecheck, lint, format:check, build, full `pnpm test`,
  `pnpm smoke:cli`, `check:markdown`, `check:text-hygiene`,
  `git diff --check`, plus PR #54 CI status for the final head.
- Windows desktop test files pass isolated, repeatedly.

## Acceptance criteria

- [ ] AC-001: 3317f77 pushed; PR #54 head is this branch; final CI checked.
- [ ] AC-002: Manual evidence cannot flip status or pass validate by
      relabelling; config-allowed manual passes explicitly; tests prove it.
- [ ] AC-003: `scan` catches the escaped-JSON assignment that pack catches;
      no duplicate findings; benign JSON clean; tests prove it.
- [ ] AC-004: Final accuracy matrix published with post-fix seeded counts.
- [ ] AC-005: Skill discovery proven repo-scoped under isolated env and
      with a no-skills fixture despite real global skills existing.
- [ ] AC-006: Token spend by class measured before/after; archived records
      no longer crowd out active material at constrained budgets (test).
- [ ] AC-007: Scan perf regression root-caused; hotspot fixed; medians
      re-measured and reported (no claim without numbers).
- [ ] AC-008: Windows desktop flakes root-caused and fixed; isolated
      repeat passes; doctor managed-assets ok mirrors sync --check.
- [ ] AC-009: Temp test tree securely deleted and verified absent.
- [ ] AC-010: All required gates green on final head (or pre-existing
      failures distinguished with evidence); no merge/tag/release/publish.

## Test steps

1. Push 3317f77 (done before this task file); commit+push this plan.
2. Per fix: reproduce → fix owning code → regression test → focused run →
   commit → push.
3. Matrix + isolation + token/perf measurements on temp copies/fixtures.
4. Secure cleanup; verify absence; fresh-clone-free final gates on repo.
5. Evidence sync/verify/validate; complete; archive; final commit+push.

## Security considerations

Evidence refs stay secret-gated; config-allowed manual is an explicit,
reviewable repo decision. Decoded scan pass must not leak values (existing
redaction pipeline). Temp copies may contain sensitive-shaped fixtures —
overwrite before delete at the end. No secret values in commits or output.

## Risks

- Config schema change touches generated schemas (run `pnpm gen:schemas`).
- Ranking change could break golden pack expectations — run pack suites.
- Scanner pipeline change could alter finding counts/baselines — seeded
  matrix + full suite guard this.
- Doctor semantics change makes doctor red on this repo itself
  (hand-owned AGENTS.md is refused-non-managed by design): truthful mirror
  of `sync --check`; accept and document.

## Rollback plan

Per-fix commits revert independently. Config addition is backward
compatible (absent = current defaults).

## Completion notes

(placeholder — filled with exact outputs before completion)
