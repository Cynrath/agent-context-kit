---
id: "TASK-0130"
title: "ACKit unified product updater - D CLI resident panel scheduler restart handoff"
status: pending
schemaVersion: 2
dependencies:
  - "TASK-0129"
createdAt: "2026-12-01"
completedAt: null
---

## Purpose

Expose the shared engine through the root CLI (`ackit update ...`), the resident/web panel (Settings → Updates), the idle scheduler, and the restart handoff — all on the same store + typed controller. `status/help/version` and normal CLI/MCP functions make no network requests; `check` is the explicit remote step; `apply` re-confirms the exact candidate; `rollback` restores only the owned previous-good slot.

## Scope

- Root CLI group `ackit update` (names adapted to the command parser; docs/UI follow the same contract):
  - `ackit update check [--json]`, `apply [--json]`, `status [--json]`, `rollback [--json]`, `channel stable|preview|development`, `auto on|off`, `import <local-artifact-or-manifest>`; typed `install/migrate` only if bootstrap needs it, with clear error + safe exit on ambiguous installation kind.
  - JSON stable schema, secret/path redaction, consistent exit codes. `check` explicit remote; `status` never egresses; manual `apply` honors the same lock/quiescence as scheduler.
  - Document `ackit-desktop update` vs product-update naming: existing native `ackit-desktop update/rollback/auto-update` remains local-prepare maintenance; product contract lives under `ackit update`.
- Web panel Settings → Updates (authenticated loopback, exact Host/Origin, capability session, CSP + typed action whitelist preserved; updater is NOT exposed as an MCP tool):
  - Current version/commit/channel, remote candidate, plain-text release notes (no remote HTML injection), last check, last result, installation kind.
  - Stable/Preview/Development selector (branch field only on development); existing preferences preserved; default Stable + manual, background network off. Old `auto-update.enabled=true` (local prepare) never silently becomes remote auto-update; explicit new consent required.
  - Manual `Check for updates` + `Update and restart` + `Roll back`; staging/check/build/verification/activation/restart states read from durable backend; concurrent ops disabled with clear redacted errors; page close never loses job/state; tray uses the same engine/controller; native approve/deny popups, hotkey, sound, folder picker, language/theme prefs preserved.
  - Auto on/off + 1/6/12/24h interval (default 24h) + restart-consent option (default off or post-consent); scheduler runs only while the resident/owned updater runs; off means no new checks; in-flight cancellation at safe boundary; rate limit/backoff/jitter, no infinite retries; check/staging separable from activation; activation deferred on active update, pending approval, active MCP call, owned process, proven active task, or uncertain idle (fail closed without reliable quiescence).
  - Restart never reuses old security approvals; tunnel restore is separate opt-in (stored credential + root/profile/capability revalidation + explicit reconnect consent), else disconnected + "reconnect"; memory-only credentials never saved or moved to argv; no automatic retry of 429; process-running ≠ live hosted MCP verified.
  - TR/EN/DE catalog + panel conventions; no new framework/dependency.
- Resident integration: scheduler owned by resident; `launch`/`stop`/`restart` coordination; single transaction owner; activation handoff verified to run the new slot (health test).

## Out of scope

- No engine/integrity logic changes (TASK-0128/0129 own them); this task only wires UX to the typed controller.
- No release/tag/publish, no master merge, no deployment.
- No MCP updater tools; no nonlocal unauthenticated panel access (rejected).

## Dependencies

- "TASK-0129" (distribution + adapters must exist to wire meaningful check/apply).

## Affected files / expected areas

- `src/cli/commands/update.ts` (new), `src/cli/program.ts` (registration), `src/cli/commands/desktop.ts` (compat note, if needed)
- `packages/desktop/src/product-update/controller.ts` (UX-facing typed methods, if gaps found)
- `packages/desktop/src/lifecycle.ts` (scheduler ownership, restart handoff, quiescence hooks — minimal diff)
- `packages/desktop/src/web-panel.ts` + `packages/desktop/assets/panel/*` (snapshot fields, typed actions, durable state reads)
- `packages/desktop/src/locale.ts`, `packages/desktop/assets/locales/catalog.json` (TR/EN/DE keys only as needed)
- `tests/unit/desktop/product-update-cli.test.ts`, `tests/unit/desktop/product-update-panel.test.ts`, scheduler tests
- `docs/reference/update-channels.md`, `packages/desktop/README.md` (usage docs)

## Implementation checklist

- [x] product-panel dispatch + snapshot (6 unit tests); lifecycle wiring (scheduler ownership, quiescence, `restartIntoSlot` + `--takeover` handoff); tray update/auto-update mapped to product
- [x] Panel assets (Updates card: check/apply-restart/rollback, channel/branch/interval/autorestart) + `extra` locale keys; desktop CLI compat text; `ackit-desktop update` stays local-prepare
- [x] Supervised handoff replaces the deadlocking takeover wait (Round-04,
  tests green, mechanism only — bootable payloads still pending TASK-0133)
- [~] Evidence + focused commit; live restart/scheduler acceptance in TASK-0131

## Acceptance criteria

- [ ] AC-001 CLI contract: `check/apply/status/rollback/channel/auto/import` behave per section 4; `status/help/version` make no egress; JSON schema stable + redacted; exit codes consistent; ambiguous install kind fails safely.
- [ ] AC-002 Panel: version/commit/channel, candidate, plain-text notes, last check/result, kind visible; channel selector + development branch field correct; manual buttons + rollback drive the durable backend; concurrent ops disabled; state survives page close; dynamic buttons/locale/theme correct; nonlocal unauthenticated requests rejected.
- [ ] AC-003 Scheduler: interval persistence (1/6/12/24h, default 24h), manual vs auto separation, busy/defer, auto-off stops checks, backoff/jitter, cancellation boundary, restart consent, no automatic 429 retry.
- [ ] AC-004 Lifecycle/quiescence: activation deferred on pending approval/active MCP/owned process/active task/uncertain idle; CLI manual apply honors the same rules; restart handoff health-proves the new slot.
- [ ] AC-005 Compatibility: `ackit-desktop update` semantics documented and preserved as local-prepare; product names never confused; tray + panel share the controller.

## Test steps

1. CLI contract tests (JSON schema, redaction, exit codes, offline `status`, explicit `check`, re-confirm `apply`, owned-only `rollback`, channel/auto/import validation).
2. Panel snapshot/action tests (typed allowlist, auth/origin rejection, durable-state reads, concurrency guard).
3. Scheduler tests (persistence, defer/busy/off/backoff/cancel/consent, no 429 retry).
4. Quiescence/restart-handoff tests with fake owned processes and pending approvals.

## Security considerations

- Authenticated loopback only; exact Host/Origin; capability session; CSP; typed action allowlist; no MCP exposure.
- Release notes rendered as plain text; no remote HTML injection.
- Credentials never in argv/logs; tunnel restore is separate consent; approvals never reused across restart.

## Risks

- Old `auto-update.enabled` silently enabling remote updates → explicit migration + consent gate.
- Page-close losing in-flight work → durable journal + resumable controller.

## Rollback plan

Focused `git revert` of TASK-0130 commits (newest-first); engine remains; panel/CLI revert to prior local-prepare-only behavior; no user preference auto-migration.

## Completion notes

Round-02 panel slice (status: pending — live restart/scheduler acceptance
in TASK-0131): panel dispatch 6/6 green; lifecycle + tray suites 40/40
green (no regressions); web-panel/settings-ui/update-state/cli-entry
green (only the known pre-existing workspace-settings failure remains).
Live resident restart and multi-hour scheduler behavior not yet observed;
handoff is failure-atomic by test (pointer rolls back, old process kept).
Evidence: `docs/evidence/TASK-0130-panel.md`.

Round-04 supervised handoff (2026-12-02, HEAD `03ed8d9` + working tree;
status stays pending until TASK-0131/TASK-0133 acceptance):
- Root cause fixed: `launch --takeover` blocked until the predecessor exits
  while `restartHandoff` blocked until the successor was ready — a guaranteed
  mutual wait broken only by timeouts into failure. The old resident now
  verifies the staged slot (digest + entry) while still serving, records
  pending-activation + `handoff-started` journal, spawns a detached supervisor
  from its own proven entry, and stops immediately without waiting.
- New `packages/desktop/src/product-update/handoff.ts` (`superviseHandoff`
  with injected deps): waits for predecessor exit (bounded, abort leaves the
  pointer untouched), verifies + boots the new slot entry, proves health via
  the panel predicate, commits the pointer only then; on any failure stops
  only the owned failed child pid (never predecessor/self/arbitrary pids)
  and boots the previous-good slot when one exists (first activation without
  previous reports failure with the pointer untouched). Re-runs are
  idempotent; crash/power-loss leaves explicit pending state for the user's
  next manual apply/rollback, never silent auto-activation.
- New hidden CLI command `ackit-desktop __supervise-handoff <state> <new>
  <prev|-> <oldPid> [--no-tray]` with strict argv validation (exit 2 on
  malformed input, no side effects; covered by `cli-entry` tests). The
  `--takeover` primitive is kept as the supervisor child's bounded wait.
- Tests: 7 handoff decision tests (success/abort/rollback/no-previous/
  ownership/idempotency/tamper) + CLI argv validation, all green; lifecycle
  25/25 and panel 7/7 still green. `restartIntoSlot` commit-after-health
  reorder covered in TASK-0128's suite.
- NOT claimed: bootable product payloads (needs TASK-0133 materializer), so
  the Development apply guard stays; live restart still user-gated in
  TASK-0131.
- Process-note (Rule 9): implementation preceded this task-doc update; the
  violation is recorded here instead of rewriting history.

### Live Development selector correction

Live connection at 2c73c64: ackit_version returns 0.5.5 and authorized git status
shows a clean feature checkout. User observed Development selection reverting
to Stable: the change handler returns for an empty branch while the branch
field remains hidden, and polling restores persisted state. CLI channel
selection worked. Correct this UI deadlock with an explicit local draft/save
boundary, preserve draft across polling and provide localized channel labels.
Do not persist a channel with no explicit branch. Clear stale candidate when
the channel changes; check results must not produce a false success toast.

The controller currently returns development-needs-sha without resolving the
branch. Wire the explicit check to the existing canonical branch resolver and
exact-SHA CI gate (no bypass). Expose observed SHA and CI refusal, do not stage
or activate from a check. Keep activation disabled when check is NO-GO.
Development apply must consume a checked exact SHA and refuse a stale branch;
do not replace the live checkout. Audit current managed-slot prerequisites
and takeover protocol: do not claim verified restart/rollback or enable
untested destructive runtime switching. Current CI and Dogfood are red at
2c73c64; no live upgrade attempt. Focused controller/panel regressions and
browser draft test, full affected gates before completion. Rollback via
normal revert. No master/tag/release/publish or permission widening.

### Remaining live blockers

Development selection and exact-branch CI check corrected. Regression coverage added; live tests and required gates remain open. Development apply in the panel is explicitly refused until runtime packaging and takeover are proven. The existing staging implementation walks the whole checkout including .git and dependency links; the takeover child waits for predecessor exit while predecessor waits for child readiness. Do not treat staging or a new pointer as working activation. Complete runtime packaging, independent boot and rollback under TASK-0129/0131 before enabling this action. No actual upgrade or rollback was attempted in the connected user state.

### Branch selector refinement

Replace typed branch input with a bounded dropdown. Read current branch and local/origin-tracking refs from the enclosing ACKit source checkout only, not an authorized customer workspace. Preserve the saved branch, prefer current checkout branch for a new draft, and avoid guessing a default when unavailable. Explicit Development selection or branch refresh may list canonical remote heads through the existing git adapter (read-only, no checkout/fetch/pull, no caller URL); no background egress. Offline fallback uses local/cached refs and reports remote failure. Preserve drafts across polling and require explicit save. Validate branch syntax, limit results, render text only, keep activation guard. Add fixture tests for parsing, local preference, selection and failure; no real network in tests. No release or master changes. Rollback via revert; task remains pending until Windows and CI evidence.

Branch selector candidate implemented. Isolated actual panel handler/render test passed for automatic current-branch selection, preserved alternate selection on poll and explicit save payload. JS syntax check passed. Vitest regression fixtures authored; full TypeScript/build/CI and Windows live branch discovery not yet verified. Network list is triggered only by explicit channel selection or refresh; already-saved Development initially uses local refs. Activation remains blocked pending the existing packaging/handoff corrections.

### Development observation versus activation

Live user screenshot shows development-ci-not-green as an untranslated fatal toast. Exact-head CI at 1d6d0a3 failed lint and self-scan; package smoke passed on three platforms. Separate read-only branch observation from stage eligibility: return exact remote SHA and CI status even when CI is not green; panel/CLI report successful observation without claiming an installable update, scheduler must not count observed non-green CI as transport failure or stage it. Localize panel status/toast codes in TR/EN/DE. Retain all existing activation gates and exact-SHA resolver checks; packaging/restart remains blocked. Add regression covering observed failed CI and no stage eligibility. No checkout, merge, release, or bypass. Verify isolated panel behavior and record any unavailable build/test gates. Rollback via revert.

Windows user build at c33857c: desktop and local-tools compilation passed; root compilation failed TS2339 because the independent CLI CheckResultLike structural contract omitted developmentObservation. Corrected the optional field with the exact engine shape. Existing task remains open; full build not yet rerun.

## Archive closure (2026-12-22)

Maintainer-directed archive after check: this task was unfinished at archive time (see criteria above). Archived uncompleted to empty docs/tasks/active/ per maintainer instruction; record preserved verbatim. Reopen by moving back to active/ when resuming.

