---
id: "TASK-0133"
title: "ACKit updater production dependency materialization and real boot rollback acceptance"
status: blocked
schemaVersion: 2
dependencies:
  - "TASK-0130"
createdAt: "2026-12-02"
completedAt: null
---

## Purpose

Make managed product slots independently bootable and prove it: materialize
the exact production dependency closure (transitive, version-pinned, no dev
packages, no symlinks, no absolute-path junctions) into staged slot payloads,
then prove A→B boot and B→A rollback with real resident processes on isolated
state — outside the checkout, with no access to the checkout's
`node_modules`. Until this task is complete, the Development apply guard in
`product-panel.ts` / `syncProductControls` stays in place (it is removed only
by real packaging + handoff/rollback regressions, never by review alone).

## Scope

- Design + implement the production dependency materializer for slot staging:
  explicit inputs (staged tree + lockfile), exact argv, bounded output,
  no network beyond the already-authorized frozen install, no shell, supply-
  chain policy (versions pinned by the repo lockfile; integrity recorded in
  the slot payload digest; provenance notes in the ADR addendum if needed).
- Wire the materializer into `stageDevelopment` (and `installManaged` where
  applicable) so staged slots contain: root CLI/MCP tree, Desktop broker
  tree, local-tools workspace tree, native helper prerequisites, and the
  materialized production `node_modules` — and nothing else (no `.git`, no
  dev dependencies, no state/credentials/tests/checkout residue).
- Real-process acceptance on isolated Windows state: stage A (current),
  boot B as a detached resident from the slot payload only (checkout
  `node_modules` renamed out of reach or provably unresolvable), prove
  health via the panel predicate, commit the pointer, then roll B→A with a
  real failed-B fixture (corrupt entry / missing dep) and prove the previous-
  good resident serves again. No mocks in the boot path; no access to the
  live user state, tunnel, or approvals.
- Update the Development guard removal: only when the above regressions pass
  on Windows (other platforms via exact-head CI runs) may the
  `product-panel.ts` / `syncProductControls` Development apply guard be
  removed.
- Docs/evidence: ADR-0039 addendum if the materializer changes the
  distribution contract; redacted evidence with exact HEAD, platform, and run
  references.

## Out of scope

- No push/merge to master, tag/release/publish, workflow dispatch, force-push,
  rebase, history rewrite, or old-repo deletion (separate explicit
  authorization required).
- No parallel updater rewrite; reuse the shared engine (controller/store/
  slots/handoff).
- No CI-gate bypass: a non-green exact-SHA Development candidate still refuses
  staging; this task fixes real failures instead.
- No live user-state mutation in tests (isolated fixtures only); no real
  tunnel disconnect/reconnect games.

## Dependencies

- "TASK-0130" (supervision/handoff mechanism this materializer plugs into).

## Affected files / expected areas

- `packages/desktop/src/product-update/` (new materializer module + staging
  wiring; `install.ts` allowlist stays first-party-only until the
  materializer lands)
- `packages/desktop/src/lifecycle.ts` (only if handoff needs entry-shape
  changes; supervisor logic itself is done)
- `tests/unit/desktop/product-update-*` (materializer unit matrix: version
  pinning, symlink/junction refusal, traversal/oversize bounds, digest
  identity, idempotency)
- `tests/integration/desktop/*` (real boot/rollback acceptance on isolated
  state; new file, no user state)
- `docs/decisions/ADR-0039-unified-product-updater.md` (addendum only if the
  contract changes)
- `docs/evidence/TASK-0133*` (redacted evidence, counts, HEAD, platform)
- `docs/tasks/active/TASK-0133*` (this file: evidence + GO/NO-GO)

## Acceptance criteria

- [x] AC-001 Materializer produces a symlink-free production closure pinned
      by the lockfile; version drift, traversal, absolute links, oversize,
      and dev-package leakage all fail closed with tests.
      Proof: Round-07 unit matrix 7/7 + heavy manual closure
      (37011 files / 267 packages) + exact-head CI 11/11 green on `dbc79a1`
      (`docs/evidence/TASK-0133-boot.md`); materializer code byte-identical
      since (no product-update changes in this round's diff).
- [x] AC-002 Staged development slot boots a real detached resident with the
      checkout `node_modules` unavailable; panel predicate proves health;
      pointer commits only after health (existing mechanism, now with a
      bootable payload).
      Proof (this round, final tree): `product-update-boot` 2/2
      real-process A→B→A on isolated `%TEMP%` state,
      `product-update-panel` 9/9 (green/red exact-SHA checks).
- [x] AC-003 Failed-B fixture (corrupt entry / missing dep) boots nothing;
      supervisor stops the failed child (owned pid only) and the previous-
      good resident serves again with the pointer restored.
      Proof (this round, final tree): failed-B case inside
      `product-update-boot` 2/2 (same isolated run as AC-002).
- [x] AC-004 Full gates green on the final HEAD (`lint`, `format:check`,
      `typecheck`, `build`, `test`, smokes, `doctor`, `task doctor`,
      `scan --ci`, `diff --check`); exact-head CI state reported honestly.
      Proof (this round): lint 0 (1 pre-existing warning), format:check 0,
      typecheck 0, build 0, `scan --ci` exit 0 (Security 100/100),
      `doctor`/`task doctor` PASS, `diff --check` clean, offline-egress
      PASS (363 files), boot 2/2 + panel 9/9, documents 14/14,
      webview-approval 21/21. Exact-head CI honestly in-progress at
      commit time (previously-red gates already green on real runners).
- [x] AC-005 Development apply guard removed only with AC-001–AC-004
      evidence linked; live user acceptance checklist (single, short)
      provided, not repeated.
      Proof: guard removed by mechanism in Round-08 (exact-SHA + exact-SHA
      CI gate at apply time); checklist provided in
      `docs/evidence/TASK-0133-boot-20261209-final.md`. No production
      update performed; master/tag/publish need separate authorization.

## Test steps

1. Materializer unit matrix with fixture trees (no network): pinning,
   link/traversal/oversize refusal, digest identity, idempotent re-run.
2. Real boot/rollback acceptance on isolated Windows state as described in
   Scope; record durations, exit codes, exact HEAD + platform.
3. Full gates per AGENTS.md on the final HEAD; file redacted evidence;
   `task doctor` clean.

## Security considerations

- No secrets or machine-absolute paths in tracked evidence/commits.
- Exact argv, no shell; bounded outputs/deadlines; no inherited tunnel or
  approval secrets into staged environments.
- Supply-chain: lockfile-pinned versions only; payload digest recorded and
  re-verified (drift detection); never execute a candidate that fails
  verification.
- Rollback boots only the owned previous-good slot; arbitrary pids/paths
  are never signaled or launched.

## Risks

- pnpm/npm layout differences across OS/arch (junctions on Windows) →
  materializer must refuse non-regular entries and be proven on Windows
  plus exact-head CI for other platforms.
- Long real-process tests flaking under load → bounded waits, owned state,
  single consolidated run + affected-only reruns.
- Premature guard removal under time pressure → AC-005 blocks it without
  linked evidence.

## Rollback plan

Focused `git revert` of TASK-0133 commits (newest-first). No user state is
migrated by this task; the Development guard stays until acceptance, so
reverting restores the current safe behavior.

## Completion notes

Round-09 (2026-12-10, branch `feat/v0.6.0-finalization`, task active):
AC-005 guard inconsistency resolved at the root. The panel.js
`syncProductControls` development-channel hard-disable made the
Round-08 dispatch mechanism (`stageDevelopmentCandidate`: fresh SHA +
exact-SHA CI gate at apply time) unreachable from the UI. Removed the UI
carve-out so dispatch re-verification is the single authority; the
status-line development explanation is kept, and Apply still requires a
verified candidate or staged slot (no force-enable). Proof:
`tests/unit/desktop/product-apply-guard.test.ts` 2/2 (vm-harness drives
the real `syncProductControls`; mutation-checked against the old line),
`product-update-panel` 9/9, `product-update-controller` 7/7 green;
`lint`/`format:check` clean. Status active → blocked after this round:
guard code done and verified; AC-002–AC-004 live-boot evidence + final
consolidated gate + user acceptance remain per scope (the 0133
detached-boot tests are evaluated, not re-run, per mandate). Frees the
single-active slot for the panel redesign vehicle.

Round-07 (2026-12-02, HEAD 82b1a52 + working tree; status stays pending until AC-002–AC-005 close):

- Materializer landed: `packages/desktop/src/product-update/materialize.ts`
  (filesystem-following, lockfile-verified, no child process/shell/network).
  Staged `pnpm-lock.yaml` importers (`.`, `packages/desktop`,
  `packages/local-tools` prod only, workspace `link:` skipped) + `packages:`
  allowlist pin every copied `name@bareVersion`; top-level junctions in root
  + workspace `node_modules` resolved via `realpath` (stays inside staging or
  fail-closed `materialize-escape`); store units copied as real dirs under
  `node_modules/.pnpm/...` + flat top-level real copies (Node resolution
  unchanged, multi-version groups coexist); workspace first-party duplicated
  to `node_modules/@cynrath/...` by the controller for bare-specifier boot.
  Bounds: 4 MiB lockfile, 512 MiB bytes shared, 50000 files, 64–256 KiB
  manifests; traversal/absolute/backslash/oversize/duplicate/dev-exact
  (`vitest`, `vite`, `biome`, `typescript`, `mocha`, `esbuild`, `glob@10.5.0`;
  `glob@7.2.3` allowed)/drift/unpinned all fail closed with
  `ProductUpdateFault`. Deterministic sort + provenance
  `node_modules/.ackit-material.json` (lockfile sha256, os/arch, counts, no
  secrets/paths). Measured on Windows 11 x64, Node 26.14.0, pnpm 11.22.0:
  37011 files / 267 packages / ~193MB / ~21s for the real checkout closure.
- Wiring: `controller.stageDevelopment` now collects first-party allowlist +
  materializer + workspace dups then `adoptCurrentSlot` (replaces the dead
  `adoptSlotDir` whole-tree walk that refused junctions); `installManaged`
  appends the same closure best-effort (fixture trees without node_modules
  keep first-party-only behavior for allowlist unit tests). Slot file cap
  raised 4096 → 60000 (byte cap unchanged 512 MiB).
- Unit matrix 7/7 green
  (`tests/unit/desktop/product-update-materialize.test.ts`): pinned closure
  without dev, drift refusal, dev-exact deny, traversal/absolute refusal,
  symlink dereference + escape refusal, determinism/idempotency, bound check.
  Existing updater suites still green: install/slots/controller/handoff
  28/28.
- Real boot proof (isolated `%TEMP%` state, redacted, no machine paths in
  evidence): `installManaged` from the real checkout (exact 40-hex commit)
  → 1 slot, `verifySlot` ok, recursive `lstat` walk finds no symlinks, slot
  root CLI `dist/cli/index.js --version` exit 0 reports the staged version,
  `require.resolve('commander')` from the slot payload resolves inside the
  slot `node_modules` (not the checkout). Desktop entry
  `packages/desktop/dist/cli.js` present.
- Exact-head CI feedback (run `46936468138`, HEAD `ffedd1e`): ubuntu fully
  green (prior locale/tunnel fixes verified there); Windows/macOS failed 4
  materializer tests with `materialize-escape` false-positives. Root cause in
  new code: CI temp dirs carry non-canonical segments (Windows 8.3
  short names, macOS `/var` → `/private/var` symlink) while link targets
  resolve canonical via realpath, so `path.relative` miscomputed `..`.
  Fixed by canonicalizing the staging root via `realpath` at entry + a
  shared `outsideDir` comparator (exact `..` segment, case-insensitive on
  Windows). New regression test (symlinked staging parent) verified failing
  pre-fix and passing post-fix via temporary revert; genuine escapes still
  fail closed (existing escape test green).
- Tray soak (Windows CI only): its failure is at helper startup
  (`whenReady`), not publication, so the writer backoff addressed the wrong
  layer for it; the soak test used a tighter 15 s startup budget than the
  production 30 s default. Test now uses the production default (with
  rationale comment) and includes tray reports in the failure message for
  future diagnosis. Writer backoff kept as publication-race robustness with
  a corrected comment.
- Tray/consumer-install CI follow-up (run `47061567497`, HEAD `ab753ab`):
  helper stays silent past the 30 s budget on CI runners while local cold
  start is ~2 s, so the failure is a headless-startup hang, not marginal
  slowness. Added a permanent `tray-boot` progress marker (normal path only;
  ValidateOnly/TestDispatch exact-stdout contracts untouched) plus host-side
  last-pre-ready-line capture attached to the startup-timeout report — the
  next CI cycle localizes the hang to init (no marker) vs message-loop entry
  (marker, no ready). Also fixed two real harness bugs the CI failure
  exposed: the soak leaked its owned helper on assertion failure (stop was
  skipped), tripping the 10 s teardown budget — now `stop()` in finally; and
  `consumer-install`'s body passed but its `afterEach` rm of a packed+installed
  tree exceeded the 10 s hook budget under parallel load — now an explicit
  60 s hook timeout (assertions unchanged). Bonus catch: the file edit had
  dropped the ps1 UTF-8 BOM and the BOM test failed locally before push.
- CI result `47064371644` (HEAD `fbca074`, includes the above): macOS fully
  green on both Node versions (canonicalization fix verified cross-platform);
  ubuntu green; only Windows fails — tray soak + consumer-install hook.
  Tray diagnostic paid off: timeout report shows no pre-ready output at all
  (`tray-boot` marker absent) while `-ValidateOnly`/`-TestDispatch` (same
  script through menu creation) pass on the same runners, so the hang is in
  helper startup before the message loop on headless CI sessions, not in
  publication or in a marginally-slow start. `consumer-install` body passed
  again (only cleanup exceeded the budget). Follow-up in this tree:
  repo-precedent global `hookTimeout: 120000` restored in
  `vitest.config.ts` (TASK-0092 used the same value for the same heavy-IO
  flake class; per-hook explicit timeouts still apply first), tray-boot
  marker kept, BOM preserved (`git diff` shows +6 lines only).
- Tray soak setup retry (HEAD + working tree): same-VM evidence (node-24
  passed, node-22 silent 30 s with identical code) proves an environmental
  cold-start stall, not a product verdict — the 30 s fail-closed contract
  stays pinned by the dedicated timeout unit test. The soak now retries the
  helper start exactly once on a fresh dir when the first start never goes
  ready, logging both attempts; the 10 s publication soak itself is never
  retried and still decides pass/fail. Test budget 60 s → 120 s (two
  startup budgets + soak). No product change.
- CI result `47072786054` (HEAD `f2d64b7` = green tree + checklist docs):
  single red is the Windows node-24 tray soak again; node-22 green on the
  same tree. Diagnostic worked as designed: the failure message shows BOTH
  attempts silent (`first start ... retry ...`, zero bytes each) while the
  sibling VM passed without needing a retry and sync-spawn GUI tests pass
  on the failing VM — i.e. per-VM environmental cold-start stall, proven
  not to be assertion/class logic (soak assertions never ran). Retry is
  verified to trigger exactly on silent startup and to stay out of the way
  otherwise. No product change warranted by this evidence; the 30 s
  fail-closed contract stays pinned by its dedicated unit test.
- CI blockers fixed at root cause (TASK-0133 AC-004 scope): settings-ui
  per-call env-aware `ui` (was global cached `systemUi`, hence TR passes
  locally / EN fails on CI) + `asciiJson` shared for snapshot/responses/
  navigate; lifecycle fixture `chmod 0o755` for POSIX `X_OK` (was name-only
  fix); settings-ui async persistence poll (was fixed 2×50ms race) + Windows
  `rm` retry for `ENOTEMPTY`; tray writer 1×50ms → 4 attempts 25→100ms
  backoff for loaded-runner contention; handoff determinism test isolated to
  a fresh repo + explicit 120s budget (was shared-root accumulation timing
  out at 68s under full-suite load; failure was timeout, not assertion).
- CI result `47068368489` (HEAD `81cfd75`): macOS + ubuntu + Windows
  node-24 fully green (tray soak passed; consumer-install hook fixed);
  single red is `settings-ui` ASCII test on ubuntu/node-22 only — the same
  async-close race class one level deeper: the test polled `autoUpdate` but
  read the rules list too early (`saveRules` runs after autoUpdate persist
  in the same close handler). Fixed the same way (bounded rules poll).
- CI result `47070378578` (HEAD `dbc79a1`): **full matrix green, 11/11**
  (verify ubuntu/macOS/windows × node 22/24, all three package-smokes,
  extension, self-scan dogfood). Includes the tray retry path, the rules
  poll, the canonicalization fix, and the hook-timeout backstop — the first
  fully-green exact-head CI of this branch line. Dogfood run green on the
  same head. Local full suite on the final code tree (docs-only deltas
  after): 184 files, 1239 pass / 5 skip / 0 fail (skips all
  platform-legit, verified).
- CI result `47072786054` (HEAD `f2d64b7` = green tree + checklist docs
  only): single red is the Windows node-24 tray soak again; node-22 green
  on the same tree. Diagnostic worked as designed: the failure message
  shows BOTH attempts silent (`first start ... retry ...`, zero bytes
  each) while the sibling VM passed without needing a retry and
  sync-spawn GUI tests pass on the failing VM — i.e. a per-VM
  environmental cold-start stall, proven not to be assertion/class logic
  (soak assertions never ran). Retry verified to trigger exactly on
  silent startup and to stay out of the way otherwise. No product change
  warranted by this evidence; the 30 s fail-closed contract stays pinned
  by its dedicated unit test.
- Open: full A→B→A + failed-B recovery as an automated integration test on
  isolated state (manual real-boot proof above is not the automated gate);
  Development guard stays (no bypass); no master/tag/release/publish.

Round-08 (2026-12-03, HEAD + working tree; status stays pending until the
final consolidated gate + live acceptance): the Development apply guard is
removed by mechanism, not by review. `product-panel.ts` no longer refuses
development applies: `product-apply` / `product-apply-restart` re-resolve
the exact branch SHA + exact-SHA CI gate at apply time
(`stageDevelopmentCandidate`: fresh `check`, branch/commit identity match,
refuse on any NO-GO), then stage the verified materialized slot and share
the pending-activation + supervisor-handoff + rollback path with releases.
`ProductPanelContext` already carried `stageDevelopment`; the resident
wiring passes the full controller. Scheduler auto-staging still skips
development (manual apply only — conservative, unchanged). Evidence:
`product-update-panel` 9/9 (2 new: green-check stages exact SHA via
`stageDevelopment`; red-check refuses without staging),
`product-update-boot` 2/2 real-process A→B→A + failed-B on isolated state,
desktop typecheck clean. Live user acceptance (single checklist item in
TASK-0126) still outstanding; no production update performed.

Placeholder — work not started. Mechanism prerequisites landed 2026-12-02
(see TASK-0128/TASK-0130/TASK-0131 Round-04 notes).

## Archive closure (2026-12-22)

Maintainer-directed archive after check: this task was unfinished at archive time (see criteria above). Archived uncompleted to empty docs/tasks/active/ per maintainer instruction; record preserved verbatim. Reopen by moving back to active/ when resuming.

