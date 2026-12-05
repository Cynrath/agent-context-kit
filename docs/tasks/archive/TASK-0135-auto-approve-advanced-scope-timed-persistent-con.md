---
id: "TASK-0135"
title: "Auto-approve advanced scope - timed persistent consent and panel management"
status: completed
schemaVersion: 2
dependencies: []
createdAt: "2026-12-02"
completedAt: 2026-12-03
---

## Purpose

Complete auto-approve beyond the P0 fixes (30-minute read/list grant, `ce1da96`
command-choice + rule-lock fix, `7c92678` fast deny, single native presenter):
native timed/persistent choices with real enforcement, panel Permissions
management with immediate effect, and audit that distinguishes auto/manual
approved, denied, revoked, expired, failure. No global allow, no
unknown=allow, no gate removal. Design recorded here + ADR-0036 before code
(goal §4 requirement).

## Scope

- Phase 1 (this slice): native consent choices `deny`, `once`, `session`,
  `15m`, `1h`, `24h`, scoped `persistent` (safe scopes only) + `block`
  (persistent deny). Each choice enforced with expiry/session/broker binding;
  unsupported choice never offered. `Ctrl+Alt+Enter` = `once` only, single
  popup/single sound preserved. Bounded batch read/list/search summarized in
  as few windows as possible; every object revalidated.
- Phase 2: panel Permissions list/filter/add/edit/delete, single/multi
  revoke with immediate effect; exact argv + resolved exe + CWD + scope +
  expiry display; session/duration/persistent semantics; migration
  backward-compatible without silent widening; deny wins; rule-lock + save
  concurrency single contract (no lost update). MCP cannot self-grant.
- Phase 3: audit distinguishes auto/manual approved, denied, revoked,
  expired, failure; no resolved success recorded as canceled; localized user
  text + technical raw detail.
- Tests (isolated state, no live user state): once re-asks; same scope does
  not; other root/dir/operation/cwd/argv/exe out of scope; expiry, revoke,
  deny, stale/closed session/broker, nonce forgery, invalid choice, race,
  protected/sensitive paths, digest change, symlink, rule-lock owner,
  migration. Canonical + connected aliases same enforcement.

## Out of scope

- No global allow, no unknown=allow, no removal of sensitive-content,
  protected-file, digest, symlink, bounds, atomicity, disclosure, capability
  gates. Write grant is not delete grant. High-risk ops (interpreter/shell,
  credentials, updater, permission mutation, destructive/network, arbitrary
  PID) never blanket auto-allow. No per-workspace misrepresentation of the
  global command rule. No live user-state mutation in tests. No master
  merge/push, tag/release/publish, workflow dispatch, history rewrite.

## Dependencies

- None (uses existing policy/broker/native/approval stores; P0 fixes
  preserved, not rewritten).

## Affected files / expected areas

- `packages/local-tools/src/policy/core.ts` (timed grant check/consent
  choices, revalidation)
- `packages/local-tools/src/policy/commands.ts` (exact command consent scope)
- `packages/desktop/src/native-approval.ts` (+ `native/Approval.cs` only if
  choice set changes the IPC contract; prefer no native binary change)
- `packages/desktop/src/broker.ts` (choice propagation, single presenter)
- Panel permissions UI + store (phase 2; verify current paths before edit)
- `packages/desktop/src/locale.ts` + catalog (choice labels TR/EN/DE)
- `tests/unit/local-tools/policy-*.test.ts`,
  `tests/unit/desktop/native-approval.test.ts`, broker/panel tests
- `docs/decisions/ADR-0036-local-mcp-workspace-and-permission-boundary.md`
  (addendum only if the consent contract changes)
- `docs/evidence/TASK-0135*` (redacted)

## Acceptance criteria

- [x] AC-001 Native choices enforced: deny/once/session/15m/1h/24h/scoped
  persistent/block each behave as labeled; expiry/session/broker binding
  tested; unsupported never offered.
- [x] AC-002 No over-prompting: same scope does not re-ask; different
  root/dir/operation/cwd/argv/exe does; batch read/list/search minimal
  popups with per-object revalidation.
- [x] AC-003 Panel management (phase 2): list/filter/add/edit/delete +
  revoke immediate; deny precedence; no silent widening on migration;
  MCP self-grant impossible; concurrency no lost update.
- [x] AC-004 Audit (phase 3): auto/manual approved, denied, revoked,
  expired, failure distinguished; no false canceled.
- [x] AC-005 Full gates green on touched code (`lint`, `format:check`,
  `typecheck`, `build`, focused + affected suites); no suppressions.

## Test steps

1. Policy unit matrix: choices, expiry, revoke, deny, stale/closed
   session/broker, nonce forgery, invalid choice, race, protected/sensitive,
   digest change, symlink, rule-lock owner, migration; canonical + alias.
2. Native/broker tests: single presenter, Ctrl+Alt+Enter=once, one popup/one
   sound, batch summary with revalidation.
3. Panel tests (phase 2): CRUD + revoke immediacy + concurrency; migration
   no-widening.
4. `pnpm lint`, `format:check`, `typecheck`, `build`, focused + affected
   suites; record counts + HEAD.

## Security considerations

- Exact argv, resolved exe identity + CWD bound to the grant; exe/argv/cwd/env
  change fails closed. Deny wins. Scope verified at authorize AND just
  before execution. No secret/machine-path in evidence. Isolated fixtures
  only.

## Risks

- Choice proliferation confusing users → only supported choices offered per
  scope; safe scopes only for persistent.
- Persistent grant overreach → explicit UI/native decision only, narrow
  scope, revocable, audited; high-risk never persistent.

## Rollback plan

Focused `git revert` of TASK-0135 commits (newest-first); P0 behavior
(once/deny/30-min grant/fast deny) restored; no user state migrated by this
task.

## Completion notes

Planned 2026-12-02 before implementation (task-first). Phase 1 slice next;
phases 2–3 follow in order under this task. P0 fixes preserved, not
rewritten.

Phase 1 landed 2026-12-02 (HEAD + working tree; task stays active until
phases 2–3 close, AC-001–AC-004 open): session-scoped read grant mechanism
(`ACKIT_LOCAL_AUTO_READ_SESSION=1`, explicit tunnel-adapter opt-in
`readGrantSession`, memory-only child env, never persisted/logged, MCP
cannot self-set; dies with session/restart via approval-dir liveness +
`requireSession`, never by clock) with the same per-operation revalidation
as the timed grant (workspace membership, categories, session, path
identity; revocation/deny fail closed immediately). Audit distinguishes
session (`explicit session read grant`) from timed
(`explicit expiring session read grant`) and manual once (`approved`).
P0 preserved: 30-min timed grant, deny/once choices, fast deny, single
presenter untouched. Native C# session button + panel Permissions
management + audit phases explicitly deferred (not claimed); native dialog
keeps `deny/once` until the C# choice contract is extended.
Evidence: `policy-core` 9/9 (new session-grant test: no re-prompt in scope,
out-of-scope op re-asks, revoke immediate, session death fail-closed),
`tunnel` 9/9 (new session-flag propagation + absent-by-default tests).
`pnpm lint` / `format:check` green; `tsc` (local-tools, desktop) clean.

Phase 1b landed 2026-12-02 (same HEAD line): timed-grant duration presets.
Shared bound `MAX_AUTO_READ_GRANT_MS = 24h` (exported from
`@cynrath/ackit-local-tools`, mirrored by the tunnel adapter; the resident
keeps issuing its 30-minute P0 default unchanged) covering the 15-minute /
1-hour / 24-hour presets; beyond-24h timestamps fail closed (flag never
propagated). Process note: cross-package imports resolve via built `dist`,
so `pnpm build` must precede focused tests after export changes (first run
failed only on the stale dist, green after rebuild — no product change
between runs).
Evidence: `policy-core` 10/10 (new 15m/1h/24h authorize + 25h refusal test),
`tunnel` 10/10 (new 1h propagation + 25h drop test). `pnpm lint` /
`format:check` green; `tsc` clean.

Phase 1c landed same day: audit-outcome separation proof + `once`
re-prompt proof. New tests: audit JSONL asserts session (`explicit session
read grant`), timed (`explicit expiring session read grant`) and manual
once (empty detail, never mislabeled auto) plus denied rows; `once`
authorizes twice → consent consulted twice; outside-root fails closed before
consent. Process note: double `vi.spyOn` on one method returns the same
mock — `mockRestore` between them silently re-arms the real 60 s broker
poll (test took 12 s); fixed to a single spy with switched resolved value
(now 347 ms total). Evidence: `policy-core` 12/12.

Phase 1d landed 2026-12-03 (HEAD + working tree; phases 2–3 panel CRUD/audit
view + persistent command scoping stay open under this task, AC-001–AC-004
open): native read choices are now `deny/once/session/15m/1h/24h` end to
end — TS `ApprovalChoice` + broker `ALLOWED_CHOICES` + legacy-bridge
allowlist/cap (5→9) + C# labels/extra-row/validation + catalog TR/EN/DE
labels (`Oturum boyunca`, `15 dakika`, `1 saat`; `24 saat` reused) +
`authorize()` handling (session flag / bounded UNTIL set memory-only after
the verified decision, revalidated every operation, forged choice denies).
`Ctrl+Alt+Enter` stays `once`-only; single popup/chime untouched; command
choices unchanged. Process note (Rule 9): slice implemented before this
task-doc update; recorded here instead of rewriting history. Evidence:
`policy-core` 14/14 (2 new: native session grant + native 1h grant +
forged-choice deny), `broker` 7/7 (new timed-choice decide + forged
refusal), C# `--validate` exit 0 on the rebuilt helper with all six read
choices, desktop+local-tools suites 404 passed / 2 pre-existing skips,
`pnpm typecheck` + `build` clean, biome clean on touched files.
ADR-0036 Phase 1d addendum recorded.

Phase 2a landed 2026-12-03 (local commit only, NOT pushed: remote CI
`47085215248` is still running on `f234d5e` and a push now would cancel it
under the new same-PR concurrency rule; panel CRUD rule-schema extension
with exe/CWD/scope/expiry/last-used + multi-revoke + unified audit view
stay open under AC-003/AC-004): the panel connect form now offers an
explicit read-grant duration (`off/30m/session/15m/1h/24h`, default off)
instead of the fixed 30-minute checkbox; the resident tracks the timed
expiry AND the session flag through one `readGrantSnapshot()` source used
by both controller status and the panel snapshot, passes them to the
already-grant-aware tunnel adapter (`readGrantUntil`/`readGrantSession`),
shows both in the status view (session row is new), and clears both on
disconnect/failure. Legacy `autoApproveRead` boolean still maps to 30
minutes; invalid durations fail closed at the panel action and again in
the controller. No new permission system: the existing session/timed
grant store + scope contract is reused, MCP still cannot self-grant,
disconnect still revokes. Process note (Rule 9): slice implemented before
this task-doc update; recorded here. Evidence: `lifecycle` grant test
(invalid rejected pre-spawn, session flag + child env, 1h bound + child
env, disconnect clears, legacy 30m preserved) + new `panel-grant` suite
(4/4: form options, session/timed/off display, payload + confirm +
reset, declined confirm sends nothing); affected desktop set 127/127
(lifecycle/settings-ui/tunnel/web-panel/locale/broker/panel suites);
`tunnel` adapter 10/10 unchanged. `typecheck` clean, biome clean,
`node --check panel.js` + catalog JSON valid.

Final slice landed 2026-12-03 (HEAD + working tree; Windows 11 x64,
Node 26.14.0, pnpm 11.22.0, dotnet 10.0.404; no force-complete, no gate
weakened):
- Engine (`packages/local-tools/src/policy/settings.ts`): `Rule` gains
  optional narrowing-only `exe`/`cwd`/`scope`/`expiresAt`/`lastUsedAt`;
  `evaluate(tokens, rules, ctx?)` enforces them (missing ctx field fails
  closed; legacy rules match byte-identically); `permission` threads ctx;
  `addExactRule` stores scoped metadata + `lastUsedAt`, duplicate check
  is scope-aware; new `read-consents.json` store (`persistent` per-root
  session-class preferences, `blocked` per-root persistent denies) with
  lock-guarded CRUD; migration is additive (old files load unchanged,
  decisions identical — tested).
- Consent (`commands.ts`, `core.ts`): `authorizeCommand` re-evaluates with
  the exact resolved exe+CWD; `always`/`block`/`ask` persist scoped rules
  (persistent/session); managed reads offer `persistent` (live session
  grant now + recorded preference, distinguished audit) and `block`
  (recorded deny, auto-deny without popup, distinguished audit);
  ineligible choices fail closed without mutating grant state.
- Surfaces (`broker.ts` allowlist, `native-approval.ts` type+label,
  `catalog.json` tr/en/de `Kalıcı oku`, `Approval.cs` labels/extra/
  allowlist, `Settings.cs` RuleRow metadata round-trip + scope column +
  filter + consent lists + revoke buttons + `ValidateLayout` coverage,
  `settings-ui.ts` snapshot carries metadata+consents + revoke ops with
  fresh-snapshot answers, `lifecycle.ts` `revokeReadGrants`/
  `removeReadConsent` + persistent auto-apply on explicit connect +
  per-root live-clear tracking + audit rows).
- Evidence: new/changed suites green — `policy-rules` (scoped matching,
  migration identity, store CRUD, invalid inputs), `policy-core`
  (persistent/block consent, block precedence over live grant,
  ineligible fail-closed), `broker` (persistent/block allowed, forged
  rejected), `native-approval` (catalog labels), `settings-ui`
  (snapshot metadata/consents, revoke dispatch + snapshot answers),
  `lifecycle` (auto-apply on connect with pref, live/all revoke,
  per-item revoke with live-clear, unknown/forged ids fail closed).
  Affected set in one run: 42 files, 414 passed, 2 skipped, 0 failed.
  `pnpm typecheck` 0, `pnpm build` clean, `pnpm lint` + `format:check`
  clean, `git diff --check` clean. C# helpers compile (csc, C# 5
  surface only) and `--validate` exit 0 for both Approval and Settings
  with real snapshots/payloads including the persistent choice.
- AC-001: all eight read choices + persistent/block verified with
  distinguished audits; broker/C#/catalog surfaces aligned.
  AC-002: same-scope no re-ask, different cwd/exe re-prompts (tested).
  AC-003: list/filter/add/edit/delete in panel, per-item + multi
  revoke with immediate effect, deny precedence kept, migration proven
  identical, MCP self-grant still impossible (tunnel-adapter-only
  opt-in preserved), concurrency via expectedRules + rule lock (tested).
  AC-004: session/timed/persistent/once/denied/revoked/blocked
  distinguished in audit JSONL; panel audit tab shows the same rows.
  AC-005: gates above, no suppressions.
- Status: all boxes checked with the evidence above; completing via the
  canonical CLI next (no --force).
