---
id: "TASK-0123"
title: "Desktop workspace lifecycle scope and integration matrix"
status: blocked
schemaVersion: 2
dependencies:
  - "TASK-0122"
createdAt: "2026-11-30"
completedAt: null
---

## Purpose

Resolve the workspace/authorization confusion and the original unified-toolkit vs ADR-0036 scope gap. Separate `ACKIT_DESKTOP_STATE_DIR` (state/IPC root) from managed MCP authorized workspace roots and default cwd in code, UI, docs and tests; wire safe workspace add/remove/revoke via the existing explicit authorization path; and publish an evidence-backed capability matrix (standalone reference vs ACKit Desktop) so hosted-tunnel expectations are decided openly, never faked in the GUI.

## Scope

- Discover and document current cwd/config/store resolution: repo config/store, runtime cwd resolution, `ACKIT_DESKTOP_STATE_DIR` vs `ACKIT_LOCAL_STATE_DIR` vs authorized roots; fix UI labels that conflate them.
- Native FolderBrowser workspace pick with validation: exists, canonical/realpath, access, current authorization; default-cwd change only inside the authorized root; new-root authorization only via the existing explicit local mechanism (no auto-grant); UNC/reparse/symlink/junction/traversal tested per current policy (no boundary widening).
- Root removal/revoke + workspace switch: pending/in-flight validity, stale consent fail-closed, atomic/concurrency-aware/validated stores, save/cancel + restart persistence; no silent migration/deletion/overwrite of test or real user state.
- Capability matrix standalone (`<local-source-checkout>` read-only parity reference) vs ACKit Desktop: UI, config, workspace, transport, permission, notification, update, install, logging, lifecycle — each row implemented/partial/missing/excluded + code/test/ADR ref; hosted tunnel stays excluded per ADR-0036 until an explicit product decision lands; no fake tunnel buttons.
- Read-only ChatGPT connector `Session terminated` diagnosis: correct standalone instance, registered session PID, expected loopback liveness, disposable-profile stdio initialize/tools/list only if needed; no token/session/secret exfiltration; never stop/reset live standalone processes; GUI fix never gated on connector success.
- Redaction/privacy: no machine paths, temp state, screenshot secrets, raw logs in git/evidence/exports; TASK-0121 history rules honored (no rewrite/force-push in this task).

## Out of scope

- No push, merge, tag, release, publish, deployment, history rewrite, workflow dispatch, or pnpm/Node changes.
- No hosted transport, provider credentials, cloud sessions, telemetry, or network product code (REQ-GOV-001/002).
- No global hotkey, autostart production mutation, or live-install contact.
- No unrelated release/growth/marketplace tasks; TASK-0114 stays blocked until its own gates pass.

## Dependencies

- "TASK-0122" (P1 panel hosts the workspace UI; P0 kodu tree'de per TASK-0120 Round-38. Gerekce Round-39: 0120'nin kalani user/CI-gated, teknik onkosul degil; final kabul TASK-0114'te.)

## Affected files / expected areas

- `packages/desktop/src/settings-ui.ts`, `packages/desktop/src/lifecycle.ts`, `packages/desktop/src/locale.ts` (workspace fields only as needed)
- `packages/desktop/native/Settings.cs` (workspace section only; P1 owns overall layout)
- Managed MCP store/config resolution docs + `packages/desktop/README.md` (workspace vs state distinction)
- `docs/decisions/*` (only if a scope decision is explicitly authorized; otherwise matrix references ADR-0036)
- `docs/evidence/**` for TASK-0123 (redacted capability matrix + read-only connector notes)
- Tests: workspace validation/revoke/fail-closed regressions; matrix is docs, not code

## Implementation checklist

- [x] Phase 1 — snapshot/apply plumbing: workspaces + unknown + external_approval + categories + defaultCwd in snapshot; validated save (new roots need explicit flag), atomic per-store, idempotent. Done 2026-11-30: `ui-prefs`-pattern `workspace-prefs.ts` (defaultCwd always inside authorized roots, else refused/invalid), snapshot carries workspaces/unknown/categories/cwd+validity, apply validates-then-single-save (+explicit new-root confirm gate, silent revoke allowed); `workspace-settings.test.ts` 5/5 + settings-ui 27/27 green; gates green.
- [x] Phase 2 — native UI done 2026-11-30: workspace GroupBox (list + Dizin ekle/Düzenle/Sil + FolderBrowser, dup-case-insensitive guard, remove clears matching default), default-cwd ComboBox + "..." browse (empty = none, Node maps ""→null), explicit new-root confirm checkbox (unchecked default, backend requires `newRootsConfirmed:true`), unknown deny/ask/allow + external_approval checkbox, 5 category combos (read/write/network/danger/other, fail-closed ask default), rule editor Update (Güncelle) added to Add/Delete + enable checkbox; state-dir row relabeled Durum dizini (AC-001); refresh path replaces workspaces/unknown/external/categories/defaultCwd; 5 new catalog keys TR/EN/DE (Durum dizini, Varsayılan çalışma dizini, Yeni köklere açık onay veriyorum, Düzenle, Yok). Geometry: WorkspaceGeometryOk + editor now covers updateRuleBtn; --validate 12/12 (4 tabs × System/Light/Dark, GUI exe digest 06592fedf93a8f9379d3437f).
- [x] Phase 3 — revoke/consent matrix + restart persistence regressions done 2026-11-30: 3 new tests in `workspace-settings.test.ts` (8/8): restart re-read from disk, revoke→`resolveCwd` PolicyFault + unknown-deny, panel rules→`permission()` wiring. User-gated visible walkthrough still open (human acceptance).

## Acceptance criteria

- [ ] AC-001 Separation: state dir, broker dir, default cwd, and authorized roots are distinct concepts in code, UI labels, docs and tests; no UI path conflates state-directory change with cwd change.
- [ ] AC-002 Workspace safety: add/select/remove/revoke validated (exists/canonical/access/authorization); outside-root default change refused; new roots require explicit authorization; symlink/junction/traversal denied per policy; cancel mutates nothing; restart persists safely.
- [ ] AC-003 Fail-closed: root removal/revoke invalidates stale consent; pending/in-flight approvals cannot authorize via removed roots; stores atomic + validated; audit reflects changes without secrets.
- [ ] AC-004 Matrix honesty: capability matrix published with per-row status + refs; hosted tunnel marked excluded per ADR-0036 with open product-decision note; GUI contains no fake tunnel/credential/remote-update affordances.
- [ ] AC-005 Gates: focused tests green, then standard gates (`install --frozen-lockfile`, lint, format, typecheck, build, full suite, smokes, hygiene, egress, doctor/task-doctor/scan --ci, `git diff --check`); connector notes read-only + redacted; no fabricated proof.

## Test steps

1. Resolution survey: record current env/config/store/cwd precedence from code (no live mutation).
2. Validation matrix: missing dir, file-not-dir, outside-root, symlink/junction, UNC/traversal, unauthorized root, authorized add/remove/revoke, cancel-no-mutation, restart persistence — all against isolated state + disposable authorize flow.
3. Consent: pending request against a root, then revoke root, then decide must fail-closed; replay/expiry/late-decision negatives where applicable.
4. Matrix: fill every row from source (file/test/ADR), mark honestly, link refs; connector check read-only (status/session-pid/loopback, disposable stdio only if justified).
5. Gates per AC-005 with exit codes/counts/HEAD/platform; redacted evidence only.

## Security considerations

- No auto-grant, no `allow *`, no approval weakening, no shell bypass; explicit authorization path only.
- Canonical/realpath checks, symlink/junction/traversal denial per policy; atomic validated stores; 0600 + symlink-checked session/state files.
- No secrets, tokens, session JSON, full user paths, or raw payloads in evidence/logs/exports; redacted local diagnostics only.

## Risks

- Workspace vs state confusion persists → fix labels + docs together with code, not code alone.
- Scope-creep into hosted transport → hard stop; record decision need instead of implementing.
- Live standalone disturbance → read-only by default; disposable profiles only; never signal foreign PIDs.

## Rollback plan

- Focused `git revert` newest-first of TASK-0123 commits; remove disposable state dirs; `task doctor` + `git status --short --branch` clean; TASK-0120/0122 linkage unchanged; master/source/live-install/remote refs untouched.

## Blocked on

User-gated visible walkthrough (real human on Windows, TR/EN/DE + dark/light): the only remaining item. Code phases (Phase 1 plumbing, Phase 2 native UI, Phase 3 regressions) are committed and tested; parity-matrix notes updated. Unblocks on human acceptance; no code action pending.

## Completion notes

Phase 2 (2026-11-30, HEAD 35b396a + uncommitted): `packages/desktop/native/Settings.cs` workspace/categories/defaultCwd/confirm/rule-update UI; `catalog.json` +5 keys x TR/EN/DE. Evidence: `--validate` 12/12 green (System/Light/Dark x settings/permissions/approvals/audit); `workspace-settings.test.ts` 5/5; `settings-ui.test.ts` 27/27 (incl. in-suite --validate); policy-valid scratch E2E (seed 2 roots + deny/ext-false/categories/cwd, revoke, revoke-all stale-flag) green; `tsc -p packages/desktop` clean; biome catalog clean. Phase 3 (2026-11-30): `tests/unit/desktop/workspace-settings.test.ts` 8/8 — restart re-read, revoke fail-closed (PolicyFault), panel-rules wiring green; biome + re-run clean. Remaining: capability-matrix docs row completion, user-gated visible walkthrough (AC-001/004 human-acceptance parts open).

### 2026-12-01 corrective implementation plan — workspace selection regression

User reports authorized project path selection is unusable. Native `AddWorkspace`/`EditWorkspace` only update default-cwd options; tunnel root choices are created from the initial snapshot and are not updated when workspaces change. Fix list selection, synchronize root/cwd choices on add/edit/remove/refresh, retain valid choices, clear removed root choices, and use the modern Windows Shell picker. Remember successfully saved default-cwd selections in the existing local preference store, bounded and revalidated against current authorized roots before display; history never grants authority. On explicit Connect, validate/save the selected tunnel profile against already authorized roots before connecting, rather than requiring a hidden close/reopen round-trip. Keep explicit new-root confirmation; never auto-authorize. Tests: saved recent-cwd round-trip, revoke filtering, native layout/action state checks and real Windows selection/connect test. Rollback: revert corrective feature commits; old preference documents remain readable. No actual local paths or credentials in evidence. User authorizes normal feature-branch commits via GitHub only; local CLI and live GUI checks remain required, no completion claim.

Implementation candidate: synchronize workspace-derived choices, focus added root, require fresh explicit confirmation, keep bounded authorized cwd MRU and filter revoked roots, validate/save selected profile before explicit Connect. Added regression for cwd history, deduplication, clear and revoke. No runtime test or live connector acceptance claimed. User must still save explicit root authorization before Connect; no silent grant. TASK remains blocked.

### Save/authorization correction — 2026-12-01

User repro on the latest feature branch: root selections vanish after Save; resident log records "New workspaces need explicit confirmation" and "Tunnel root is outside authorized roots". Corrective slice: explicit native path confirmation when adding/replacing a root; save roots immediately through a narrow acknowledged request, preserve unrelated settings, reject stale root lists, never convert failed policy reads into empty lists. Keep explicit authorization and backend canonical validation. Add regressions for partial patches, stale/denied root changes, and live save failure/retry. Windows and exact-head gates remain open.

Implementation candidate: root add/edit uses explicit exact-path native confirmation and immediately saves the scoped workspace patch. Removed roots save immediately; stale root lists and corrupt stores fail instead of overwriting current authority. Regression added for stale/unconfirmed patches and preserving unrelated rules. Windows verification pending.

## Archive closure (2026-12-22)

Maintainer-directed archive after check: this task was unfinished at archive time (see criteria above). Archived uncompleted to empty docs/tasks/active/ per maintainer instruction; record preserved verbatim. Reopen by moving back to active/ when resuming.

