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

Round-04 (2026-12-02, HEAD `03ed8d9` + working tree; status stays pending):
- Lint/format/typecheck gates fully green (previously 29 biome errors + 2
  stale test assertions fixed at the root cause: safe formatter pass over
  28 files, manual CSS specificity/`!important` rework without behavior loss,
  `[hidden]` kept winning via doubled attribute selector, reduced-motion kept
  via duration-based pattern; panel-toast Escape test now dispatches all
  keydown handlers (a newer audio-unlock listener had taken index 0);
  credential-delete test updated to the current follow-up-state assertion).
  `pnpm lint`/`format:check`/`typecheck`/`build` all exit 0.
- Auto-approve P0 (with TASK-0125): legacy-producer pass-through,
  commands revalidation, withRuleLock ownership/stale recovery; 12 new tests
  (policy-rules 9/9, legacy-producer +3). The 30-minute read grant path is
  preserved and pinned. Broader session/duration-grant UX remains future work
  (explicitly not claimed).
- Updater P0 (with TASK-0128/0130): commit-after-health reorder, `.git`
  exclusion, first-party payload completeness, supervised handoff with
  auto-rollback; 7 handoff + updated slots/install/CLI tests, all green;
  lifecycle 25/25, panel 7/7 still green. New pending TASK-0133 owns
  production dependency materialization + real boot/rollback acceptance; the
  Development apply guard stays until then.
- Full-suite + smokes + live restart still outstanding (next: one consolidated
  `pnpm test`, `smoke:cli`, `smoke:package`, `smoke:action`, doctor/task
  doctor/scan, exact-head CI watch). Updater scope stays NO-GO; no
  false-success is reported anywhere (panel `restarting`, lifecycle pending
  target, supervisor journal outcomes).
- Process-note (Rule 9): Round-04 implementation preceded these task-doc
  updates; the violation is recorded here (and in TASK-0128/0130/0125)
  instead of rewriting history. TASK-0133 was planned before any of its
  implementation.

Round-05 (2026-12-02, HEAD `7c92678`):
- Full suite on the near-final tree: 182 files, 1220 passed / 3 failed /
  5 skipped. Two failures were own-change fallout, fixed at the root cause:
  (a) `cli-update` install fixture now mirrors the full runtime allowlist
  (local-tools entries) — 8/8 green; (b) the repo text-hygiene failure was
  the known stray BEL, already removed (current tree `check-text-hygiene`
  exit 0). The third (`managed-broker` decline 60s timeout) reproduced
  deterministically in isolation, so it was NOT load flake: a rejected
  native presentation left the broker request pending until the 60 s consent
  timeout while the test budget was also 60 s. Fixed in
  `native-approval.ts` (rejection now records explicit broker deny —
  fail-closed fast; unit-pinned, no re-presentation) — 3/3 green in ~8 s.
- Remaining gates on the final tree: `smoke:package` + `smoke:action`
  running; exact-head CI runs queued/in-progress (lint→hygiene all green on
  the prior HEAD; hygiene-fix HEAD re-running).

Round-06 (2026-12-02, HEAD `9da3c30`): exact-head CI (hygiene-fix HEAD) ran
the test stage for the first time and surfaced 16 failures beyond the two
fixed above — all environment coupling, fixed at the root cause with no
production changes and no skips:
- `product-update-controller` ×3: fixtures hardcoded win32/x64 assets while
  the engine resolves for `process.platform`/`process.arch` → fixtures now
  build asset names from the host platform (identical on win-x64).
- `settings-ui` ×4: Turkish assertions followed the host OS language →
  those tests now pin `ACKIT_DESKTOP_UI_LANGUAGE=tr` (env override wins by
  design); stored-`de` and system-default tests untouched.
- `tunnel` ×4 + `lifecycle` tunnel ×3: fixture binary was always named
  `tunnel-client.exe`, which the platform-aware locator honestly rejects on
  Linux/macOS → fixtures now use the host platform's binary name.
- Verified locally: controller 7/7, tunnel 8/8, settings-ui 32/32,
  lifecycle 25/25, gates all green. Exact-head CI re-run pending (queue
  backlogged); prior CI failures are all addressed above.

## Archive closure (2026-12-22)

Maintainer-directed archive after check: this task was unfinished at archive time (see criteria above). Archived uncompleted to empty docs/tasks/active/ per maintainer instruction; record preserved verbatim. Reopen by moving back to active/ when resuming.

