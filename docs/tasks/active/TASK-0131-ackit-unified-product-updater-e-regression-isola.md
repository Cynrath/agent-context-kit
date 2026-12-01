---
id: "TASK-0131"
title: "ACKit unified product updater - E regression isolated-consumer acceptance docs exact-head CI gate"
status: pending
schemaVersion: 2
dependencies:
  - "TASK-0130"
createdAt: "2026-12-01"
completedAt: null
---

## Purpose

Close the updater chain with regression coverage, isolated-consumer and platform/connector acceptance, documentation/evidence, and the exact-head CI gate. No false GO: updater scope is reported separately from MCP-retirement scope; live human-gated steps are recorded as blockers, never auto-passed.

## Scope

- Regression matrix (isolated fixtures, fake/injected transport; real user state untouched; `examples/mcp-live-created.txt` untouched; no real API keys/vault copies; no global-package mutation; no real-release mutation):
  - Channel, offline, artifact, development, lifecycle, state, scheduler, CLI/UI, distribution rows from section 7 of the governing request.
  - Existing suites kept green; new suites cover updater deltas; baseline failures inspected once and recorded honestly.
- Isolated real-tarball/managed-slot smoke: consumer outside the checkout, no legacy dependency; direct profile, managed MCP, SDK, Action, VSIX build contracts verified where applicable.
- Live Windows panel update (user-gated, single consolidated run when ready): old fixture slot → new slot, version+SHA change + restart verified, single approval sound/hotkey + saved state intact, reconnect with consent + live MCP `version`/git/fixture read. Fake native approval never substitutes for live user approval. If the live step is blocked, gather all other evidence first and provide ONE short manual acceptance checklist (not repeated restart requests).
- Docs/evidence: channel/installation/CLI/panel usage, bootstrap/migrate steps (one copy-paste PowerShell block if a one-time bootstrap is needed), version/commit, git status/diff, commit/remote/CI state, remaining manual blockers, tested rollback instructions.
- Gates (as applicable per AGENTS.md): `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm smoke:cli`, `pnpm run smoke:package`, `pnpm smoke:action`, `node dist/cli/index.js config check`, `doctor`, `task doctor`, `skills validate`, `instructions`, `scan --ci`, `git diff --check`, `git status --short --branch`, offline-egress/hygiene/secret + security regression + platform gates, `pnpm gen:schemas` when schema surface changed + tracked drift check. One consolidated full suite on the final candidate; rerun only affected tests for fixes. No long busy-wait loops; no duplicate agents/suites.

## Out of scope

- No new updater features (TASK-0128/0129/0130 own them); fixes here are regression-driven only.
- No push/merge to master, tag/release/publish, deployment, workflow dispatch, force-push/rebase/history rewrite.
- No new PPTX engine; no closing of TASK-0122/0125/0126 by fiat.
- No routine manual build/pull/restart requirement left for supported managed installs after bootstrap.

## Dependencies

- "TASK-0130" (full UX must exist before final acceptance).

## Affected files / expected areas

- `tests/**` (updater regression additions only as needed)
- `docs/evidence/TASK-013*` (sanitized evidence, durations, exit codes)
- `docs/reference/update-channels.md`, `packages/desktop/README.md`, `README.md` (only updater usage deltas)
- `docs/tasks/active/TASK-0131*` (this file: evidence + GO/NO-GO)

## Implementation checklist

- [x] Focused suites green (82/82 updater + 40/40 lifecycle/tray + adjacent suites)
- [x] Dogfood gates green (config/doctor/task-doctor/skills/instructions/scan --ci, egress, version-parity); pre-existing reds recorded, none hidden
- [x] Live `check` verified once per channel (honest NO-GO, no artifacts published)
- [~] Full `pnpm test` consolidated run + smokes; evidence updated with raw results

## Acceptance criteria

- [ ] AC-001 Full section-7 matrix executed with fixture isolation; pass/fail/skip + reason recorded per row; no mocked live-approval passed off as live acceptance.
- [ ] AC-002 Isolated consumer smoke passes (real tarball/managed slot; no legacy checkout dependency; direct/managed/SDK/Action/VSIX contracts as applicable).
- [ ] AC-003 Live checklist (single, short) provided if human-gated; no repeated restart demands; prior historical MCP results not claimed as new-HEAD PASS.
- [ ] AC-004 Required gates recorded with raw exit codes/durations + sanitized evidence in existing task/evidence locations; exact-head CI state reported honestly (existing failing CI never labeled PASS); build success never claimed as live-update success.
- [ ] AC-005 Final delivery states: root cause + architecture, Stable/Preview/Development behavior + artifact availability, CLI/panel usage, bootstrap/migrate block, tests, version/commit/status/diff/remote/CI, remaining blockers, tested rollback; updater GO/NO-GO separate from MCP-retirement GO/NO-GO.

## Test steps

1. Run affected unit/integration/contract tests + lint on changed code; fix root causes.
2. Frozen install if needed; `lint`, `format:check`, `typecheck`, `build`, schema gen if needed, ONE consolidated full suite on the final candidate.
3. Smokes: `smoke:cli`, `smoke:package`, `smoke:action`; `config check`, `doctor`, `task doctor`, `skills validate`, `instructions`, `scan --ci`; `git diff --check`; offline-egress + hygiene + secret scanners.
4. Record durations + exit codes; file sanitized evidence; update completion notes; `task doctor` clean.

## Security considerations

- Fictional fixtures only; no real secrets/paths in evidence; isolated consumer never mutates global installs or real releases.
- Live connector/native steps require explicit human approval; they are blockers until observed.

## Risks

- Full-suite flakiness masking real regressions → single consolidated run + affected-only reruns, durations recorded.
- Premature GO under time pressure → Rule 11 final GO gate enforced; missing evidence = NO-GO.

## Rollback plan

No new product code in this task; rollback is `git revert` of any regression-fix commits (newest-first). Product rollback instructions (tested) are documented here, not executed against user installs.

## Completion notes

Round-02/03 (status: pending — full suite + smokes + live restart outstanding):
focused evidence in `docs/evidence/TASK-0131-gates.md` (gate table with raw
exits, live-check results, section-7 matrix mapping). Updater scope is
explicit NO-GO for production until the remaining gates pass; MCP-retirement
scope stays separate per TASK-0126.
