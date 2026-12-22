---
id: "TASK-0148"
title: "ChatGPT integration settings Secure MCP Tunnel client setup and profile management"
status: blocked
schemaVersion: 2
dependencies:
  - "TASK-0147"
createdAt: "2026-12-08"
completedAt: null
---

## Purpose

Let a clean-machine ACKit npm install configure ChatGPT Secure MCP Tunnel
entirely from Settings → Integrations → ChatGPT: official tunnel-client
install/locate/verify, tunnel-ID entry, profile create/select/validate, and
runtime-key vault management — with no manual ZIP download, env-var setup,
PowerShell profile creation, or source-checkout dependency. Move ChatGPT-owned
persistent settings off the Overview card (Overview keeps usage + session
access only). Revise/supersede the ADR-0038 no-download/no-bundle decision for
explicit user-initiated install only (automatic background download stays
forbidden; offline-first core stays intact).

## Scope

- Settings → Integrations → ChatGPT section (existing design system, accordion/
  navigation, theme, responsive, dynamic localization): status (missing/
  installed/compatible/installing/verify-error/incompatible/update-available),
  installed version, platform/arch, source (ackit-managed/system/user-selected);
  explicit `Install`, re-detect/select-external, check-for-update (separate
  from install) actions; install dir aligned with the existing managed-tool
  location preference, platform-configurable.
- Upstream `openai/tunnel-client` `v0.5.5`-era verified `v0.0.22` contract kept:
  `init`/`profiles list`/`doctor`/`run --help` verified; exact-version +
  pre-verified SHA256 manifest in-repo (no big binaries, no Go codebase copy;
  no per-install/latest auto-fetch; no postinstall network/exec; no startup
  network); platform/arch mapping validated for win-x64/arm64 + linux/macos
  only where officially supported (Homebrew/Gatekeeper/notarization respected;
  unsupported → explicit error + official guidance); full-CLI vs runtime-only
  vs cloudflared-companion archive distinction; license/NOTICE/attribution kept;
  HTTPS allowlist, redirect/traversal/symlink/size/count limits, staging +
  version/arch/executable verification, atomic activation, old-version
  preservation on failure/cancel/rollback; safe `LOCAL_MCP_TUNNEL_CLIENT`/
  system/managed canonical resolver; no PATH/env guessing of suspicious paths.
- Tunnel configuration: local `tunnel_...` ID field (never confused with the
  runtime key); profile name/select/status (`local-readonly` stays valid, not
  an access type); secret-free minimal profile creation via the official
  contract on missing profile (reuse compatible, never silent overwrite, safe
  migration of incompatible imports); multi-profile select without touching the
  current tunnel ID; tunnel-ID/profile/key/client changes require explicit
  save, validated reconnect honoring pending approvals and the existing
  stop/reconnect contract with an effective-when notice; docs links (tunnels,
  runtime keys, ChatGPT connectors) open on user action only; no auto tunnel
  creation, no admin-key request.
- Credential + vault: move Overview `Bağlantı anahtarı`/`Anahtar kayıtlı`/
  vault-save/forget fields to ChatGPT settings (no duplicate); masked key
  field, default empty; snapshots/DOM/API return status only
  (stored/missing/invalid/re-enter); opt-in save keeps session-memory + vault
  semantics; delete needs explicit confirm + active/next-connection impact
  note; never clear the working key on empty input; Windows DPAPI or real
  platform store only (no plaintext fallback; fail-closed/session-only);
  compatible migration (unreadable post-format vault → re-entry request,
  no secret exposure); key reaches only the owned child env; never in argv/
  YAML/logs/evidence/browser-storage/repo/telemetry/MCP results/errors/remote;
  key management not reachable over MCP.
- Overview simplification to `ChatGPT bağlantısı / Secure MCP Tunnel (ChatGPT)`:
  config status, selected profile (short read-only), authorized root, cwd,
  session read-grant TTL, write/search session toggles, Connect/Disconnect,
  live health; broker/pending cards kept; remove client install, ID entry,
  profile config, key fields; missing client/profile/ID/key → disabled Connect
  with setup deeplink (`Open ChatGPT settings`) + redacted readiness only;
  keep permission/workspace tab meanings; `Okuma izni süresi: Kapalı` stays
  auto-read-off (not approvals-off); internal debug (`nav allow:
  http://ackit.localhost/approval`) never overrides connection status.
- Locale/i18n: all UI strings via existing catalog (TR/EN real text minimum,
  other-locale fallback/parity rules kept); no provider-independent core/CLI/
  MCP/task breakage.

## Out of scope

- No Claude/Gemini/Copilot adapters, empty provider screens, generic plugin
  framework, second runtime/permission engine (future-proofing = separation +
  reusable settings patterns only).
- No automatic tunnel creation, admin-key flow, background auto-download,
  postinstall exec, auto-reconnect loops, paid-service creation.
- No arbitrary URL/shell/key-export/remote-config surface; local-only panel
  auth, Host/Origin, CSRF, command/argv, root-containment boundaries stay.
- No document/scanner engine rewrite; no ExcelJS/PptxGenJS re-add; global
  settings/permission/workspace/auto-update semantics unchanged.
- No `master` push/merge, tag/publish/release/deploy, workflow dispatch,
  Marketplace action (user-executed only).
- No full `pnpm test` per scope (focused + affected only; broad matrix to CI).

## Dependencies

- "TASK-0147" (approval-window lifecycle fix first; settings connect/disconnect
  and live approval depend on a non-stranding presenter).

## Affected files / expected areas

- `packages/desktop/src/tunnel.ts` (managed install/locate/verify resolver)
- New `packages/desktop/src/tunnel-client-install.ts` (or equivalent) +
  `packages/desktop/tunnel-client-manifest.json` (exact version + SHA256 per
  platform/arch + upstream URLs/attestations/licenses)
- `packages/desktop/src/tunnel-profile.ts` (secret-free create/select/migrate)
- `packages/desktop/src/lifecycle.ts` (canonical resolver, save/validate/
  controlled reconnect, owned single runtime)
- `packages/desktop/src/settings-ui.ts` + `packages/desktop/assets/panel/*`
  (ChatGPT section vs Overview slimming; status-only credential fields)
- `packages/desktop/src/locale.ts` +
  `packages/desktop/assets/locales/catalog.json` (TR/EN + parity)
- `packages/desktop/src/vault.ts` (migration/fail-closed, no plaintext)
- `docs/decisions/ADR-0038*` revision/supersede (explicit-install vs
  background-download split) + `docs/reference/*`, `docs/guides/*`,
  `packages/desktop/README.md` (first-run/migration/health disclosure)
- Tests: tunnel install/profile/panel/settings/broker/policy/webview/packaging
  (focused, fixture-only; no live tunnel/key/user-state mutation)
- `scripts/package-smoke.mjs` (managed asset closure, no tunnel download/exec
  at install), `docs/evidence/TASK-0148*`

## Acceptance criteria

- [ ] AC-001 Clean/missing-client: Settings → ChatGPT shows missing-client +
  Install; Overview has no key field and links to ChatGPT settings; post-
  install resolves without env/terminal/repo build. No auto-download anywhere.
- [ ] AC-002 Existing client+profile+vault: migration keeps `local-readonly`
  connection, no re-download/duplicate profile; key never in GET/snapshot/DOM/
  log/evidence; ID/profile create/save/change are explicit actions; matrix
  (missing id/key/profile/client, incompatible client, offline, cancel, hash
  mismatch, traversal, platform mismatch, rollback, keep-current) tested.
- [ ] AC-003 Profile/MCP contract: canonical root/cwd → correct installed
  `dist/mcp/stdio.js` via `process.execPath`-safe resolution (no stale repo/
  prefix/home path); upstream argv/env compatible with the verified version;
  only the managed child runs; key plaintext never persisted; spawn ≠ live-MCP
  success (local ready vs ChatGPT live call separated).
- [ ] AC-004 UI: ChatGPT settings navigation, save/reopen, missing-client
  routing, credential status/masking, delete confirm, connected-state changes,
  localization, existing permission screens; no fake other-provider UI.
- [ ] AC-005 Security/offline: panel responses redacted; MCP cannot reach
  settings/installer; offline-first core untouched; no new runtime dep without
  proven need + license/security/packaging impact; no weakened gates.
- [ ] AC-006 Gates: focused/affected (tunnel/client-install/profile, panel/
  settings, approval/broker/policy, webview, packaging), lint/format-check/
  typecheck/schema/package-smoke clean; single tested artifact kept only if
  smoke-green (path+SHA256+commit reported); no repeated independent builds;
  new vs pre-existing CI failures separated; no network/CI polling loops.

## Test steps

1. Fixture matrix for install/locate/verify + profile create/select/migrate +
   credential status/masking/delete + Overview routing + localization (mocked
   upstream archives; no live download/key/tunnel in tests).
2. `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`,
   `pnpm gen:schemas` drift check, one `smoke:package` (repo-flow, no tunnel
   exec), `scan --ci`, `doctor`, `task doctor`, `git diff --check`.
3. No full `pnpm test`; CI does broad verification.
4. Live acceptance (user-gated, not claimed until done): clean-state ChatGPT
   install → profile init → vault key → ChatGPT live `ackit_version`/
   capabilities/read; Overview session toggles; disconnect/reconnect notice.

## Security considerations

- Exact argv, `windowsHide`, bounded owned stop; raw stdout/stderr never
  retained/logged; fixed redacted failure classes; single owned runtime per
  tunnel ID; pending-approval-aware disconnect; no auto-reconnect/rate-limit
  bypass; `development-ci-not-green` never shown as tunnel error.
- DPAPI/platform store only; plaintext fallback forbidden; session-only or
  fail-closed; migration never exposes the key; empty input never wipes.
- IPC/panel allowlist unchanged; Host/Origin/CSRF re-checked; renderer gets
  no key/token/FS/process/MCP; loopback health (if any) loopback-only, owned
  process, random non-colliding port.

## Risks

- Upstream `v0.0.22` drift/latest temptation → pin exact version; change only
  on proven incompatibility + test evidence.
- macOS Gatekeeper/Homebrew/notarization bypass risk → respect platform
  constraints; untested OS gets explicit unsupported, never fake PASS.
- Silent profile overwrite/duplicate runtime → reuse-compatible-first,
  explicit create/save, single-runtime guard.
- Install failure breaking the working client → stage + verify + atomic swap,
  keep-current on error/cancel.

## Rollback plan

Focused `git revert` of TASK-0148 commits (newest-first); managed state via
canonical store (no duplicate); disposable pack/consumer dirs removed; no
user client/profile/vault/state auto-delete or overwrite.

## Completion notes

- Round 2 backend slice: manifest + `tunnel-client.ts` resolver/installer +
  `tunnelId` profile field + snapshot passthrough + ADR-0042 +
  `tunnel-client` 11/11 + `tunnel-profile` 8/8; gates green. Evidence:
  `docs/evidence/TASK-0148-chatgpt-backend-slice-summary.md`.
- Round 3 panel slice (this session): ChatGPT settings page (client,
  tunnel config, credential, doc links) + Overview slimming (session use
  only + readiness + setup deeplink) + `chatgpt` snapshot with 5-minute
  probe cache + `client-check/select/install` ops + `connect` without
  forced profile + nav-diagnostic status filter + provider strings in the
  panel-local map (catalog stays neutral) + smoke closure assertions.
  Evidence: `docs/evidence/TASK-0148-chatgpt-panel-slice-summary.md`.
  Tests: panel-chatgpt 4/4 new, status-diagnostic 2/2 new, panel-toast
  real-contract update; full affected batch green (131/131 incl. lifecycle
  25/25); `lint`/`format:check`/`typecheck`/`build` clean; `scan --ci`
  exit 0; single `smoke:package` PASS; kept candidate tarball (not deleted,
  SHA256 in evidence).
- Remaining (not claimed): profile `init` orchestration via the managed
  client (explicit create path), update/rollback actions, live user
  acceptance (clean-install setup, real GUI hide/re-show, ChatGPT live
  calls), final exact-head CI.
- Round 4 (this session): `buildMcpCommand` export + `ensureTunnelProfile`
  (doctor-gated init, exact argv, redacted errors) + `profile-init` op +
  `Profili oluştur` button + README flow docs; `tunnel-client` 17/17;
  affected 132/132; gates green; smoke PASS; kept candidate recorded in
  evidence (supersedes round-3 tarball).
- Still open: update/rollback explicit actions beyond install/check
  separation, live user acceptance, final exact-head CI.
- Round 5 (this session): review fix — ChatGPT Connect now sends the typed
  form in the same action (no silent ignore); manual acceptance script added
  to evidence; push/accept block handed to the user (user-executed).
- Round 6 (this session): no-redundant-download guard — Install reuses a
  verified pinned-version client (`reused`, zero fetches); Kur toasts
  verified vs installed; sterile fixture env; `tunnel-client` 18/18; gates
  green; smoke + pack re-run, new candidate hash in evidence.
- Round 7 (this session): failed-replacement rollback test — previous
  working install keeps resolving after a redacted setup failure
  (`tunnel-client` 19/19). Test/evidence-only delta; kept candidate
  tarball unchanged and still representative.
- Round 8 (this session, real Windows/npm acceptance fixes): (1) version
  parsing accepts official `0.0.22+build` spelling (with and without leading
  `v`), prerelease/dirty still rejected; `tunnel-client` 20/20 incl. real
  output regression. (2) Upstream profile detection scans every platform
  home (Roaming + Local AppData, XDG/`~/.config`), tolerates quotes and
  trailing comments, never logs file content; panel offers one-way import
  (`cg-import`) only when no managed ID is set, conflicts require explicit
  clear. (3) `ensureTunnelProfile` passes the runtime key only via child
  env (typed or vault, never argv/log; missing key is its own actionable
  error), refuses to recreate on any invalid doctor result alone
  (absent-file + clean signals required), and never overwrites an existing
  upstream file; profile-init compares managed vs upstream tunnel ID first.
  Existing client never re-downloaded; settings + vault untouched. Gates
  green; single `smoke:package` PASS; new kept candidate + SHA256 below.
- Round 8 continued (same session): +metadata versions narrowed
  (prerelease/dirty rejected), multi-home upstream lookup (Roaming antes Local
  AppData, XDG/home), comment-tolerant tunnel_id scan with absent vs
  unreadable split, key-by-env verify + mismatch guard; panel import armed
  only on success path. Final: `tunnel-client` 33/33, panel-chatgpt 6/6,
  gates green, smoke PASS.
- Round 9 (v0.6.0 branch, `feat/v0.6.0-finalization`): §6 development-resolver
  branch check — old `feat/unified-local-toolkit` is deleted but the resolver
  carries no stale binding: product source has zero references, default state
  is `stable`/`""`, explicit branch+SHA+origin+green-CI required, missing
  branch degrades to explained `development-branch-not-found` NO-GO.
  Evidence: `docs/evidence/TASK-0148-development-resolver-branch-check.md`.
  No code change required by this check.
- Round 10 (v0.6.0 branch): §6 Apply-button disabled-reason analysis —
  passive Apply always traces to real state (pending slot / verified
  candidate / mapped `noGo` / development-channel standing explanation);
  no force-enable path; updater literals fully covered in TR/EN/DE panel map.
  Focused updater suites 45/45 PASS on this branch.
  Evidence: `docs/evidence/TASK-0148-apply-button-reason-analysis.md`.
- Round 11 (v0.6.0 branch): §6/§8 reconciliation finding — panel.js
  unconditionally disables Apply on the development channel
  (`syncProductControls`), while the dispatch layer serves development
  applies via re-verified `stageDevelopmentCandidate`; TASK-0133 Round-08
  "guard removed by mechanism" refers to dispatch only, leaving the UI path
  unreachable from the panel while the live checklist describes pressing
  Apply. Guard owned by pending TASK-0133: NOT changed here.
  Evidence: `docs/evidence/TASK-0148-development-apply-inconsistency.md`.
- Round 12 (v0.6.0 branch): status transition active → blocked.
  Implementation slices (rounds 2-8 pre-merge + rounds 9-11 verification on
  this branch) are recorded with evidence. Remaining items are all
  externally gated: live user acceptance (clean-install, real GUI
  hide/re-show, ChatGPT live calls) and final exact-head CI at PR time;
  dependency TASK-0147 is likewise blocked on user-gated GUI acceptance.
  No code gate weakened; resume here for the acceptance pass. This frees
  the single-active-task slot for the goal-ordered next work (TASK-0153).

## Archive closure (2026-12-22)

Maintainer-directed archive after check: this task was unfinished at archive time (see criteria above). Archived uncompleted to empty docs/tasks/active/ per maintainer instruction; record preserved verbatim. Reopen by moving back to active/ when resuming.

