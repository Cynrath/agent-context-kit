# Unified local toolkit — user acceptance package (single session)

Branch: `feat/unified-local-toolkit`. No push, merge, release, or old-repo
deletion is authorized by this package; it only drives local verification.
The human runs every live step; the agent never auto-approves permissions,
never touches the old checkout beyond read-only, never kills foreign
processes.

## 0. Preconditions

- Windows 11 x64, Node >= 22, pnpm pinned (`packageManager` in `package.json`).
- Old operator verifiably STOPPED (ownership check only — never kill):
  no `ChatGPTLocalMCP` tray process of yours running, no live
  `operator-runtime/session.json` session. If a live foreign PID exists,
  stop it yourself through the old product; the agent must not signal it.
- Clean tree on the branch (`git status --short --branch` shows only the
  branch, no modifications).

## 1. One copy-paste start block (PowerShell 7)

```powershell
git checkout feat/unified-local-toolkit
git status --short --branch
pnpm install --frozen-lockfile
pnpm build
node packages/desktop/scripts/prepare-native.mjs
node .\dist\cli\index.js --version
node .\dist\cli\index.js doctor
node packages/desktop/dist/cli.js status
node packages/desktop/dist/cli.js start
node packages/desktop/dist/cli.js status
```

Expected: version matches `package.json`; doctor reports health; `status`
shows `running: yes`, `transport: stopped` (opt-in, never auto-connected).
The `status` output also prints the state directory: `resident.log`
(owner-only, rotated) inside it holds the detached resident's log; tail it
with `Get-Content <stateDir>\resident.log -Tail 20` when diagnosing.

## 2. Live ChatGPT connector (USER-GATED, old operator stopped)

1. In the form/tray: save a tunnel profile (name, authorized root, cwd
   inside the root), then **Bağlan**. Status must become `Bağlı`; on
   failure the message names the cause (no profile / invalid root /
   client missing) — never a fake connected state.
2. In ChatGPT, connect the MCP endpoint for the running tunnel and call:
   - `ackit_version` → matches the built version.
   - authorized `git status` inside the repo → succeeds.
   - benign file read (small text file in an authorized root) → succeeds.
   - an unauthorized action → **deny** (or ask → deny it yourself).
   - `/ask` once → approve once in the native popup → succeeds once.
3. Revoke the root (Permissions → remove, Save), restart the resident
   (`stop` + `start`), repeat the call → must fail closed.
4. **Bağlantıyı kes** → status `Kapalı`; resident `stop` for detached close.

If the deployment needs a key: the form has no secret field by design —
connect reports it explicitly; keyed-auth UX is an open product decision
(TASK-0125). Do not improvise credentials.

## 3. UI CRUD (USER-GATED visible walkthrough)

- Settings tab: language tr/en/de + theme System/Light/Dark persist across
  reopen; autostart/auto-update toggles persist; lifecycle buttons work.
- Permissions tab: workspace add/edit/remove (FolderBrowser), default-cwd
  picker, explicit new-root confirm, unknown/external selectors, all five
  category combos, rule add/update/delete + enable/disable → Save applies,
  Cancel discards, reopen shows saved state.
- Tunnel section: profile name/root/cwd edit → Save persists (see
  `tunnel-profile.json`); Connect/Disconnect round-trip.
- Audit tab shows bounded entries; approvals tab deny/once round-trip.

## 4. Migration (USER-GATED, explicit opt-in only)

```powershell
node packages/desktop/dist/cli.js migrate --from '<old-state-dir>'
node packages/desktop/dist/cli.js migrate --from '<old-state-dir>' --apply
node packages/desktop/dist/cli.js migrate --from '<old-state-dir>' --apply
node packages/desktop/dist/cli.js migrate --rollback
```

Expected: dry-run preview lists steps with `<root-N>` tokens (no absolute
paths); first `--apply` imports, second apply reports nothing to migrate
(idempotent); `--rollback` restores pre-apply stores. Secrets are never
listed or carried (`tunnel-key.dpapi` stays behind). Categories import only
with `--include-categories`, and any widening additionally needs
`--allow-widen`. Pass `--from` with the real old state dir; never point it
at live user state for a trial.

## 5. Plugin refresh (only if ChatGPT tools are stale)

If the connector still lists the old toolset after a new tunnel connect:
in ChatGPT, refresh/reconnect the MCP connector (or remove and re-add the
endpoint), then re-run `tools/list`. No agent-side plugin install is
required; do not run the old operator to "refresh" anything.

## 6. GO / NO-GO for old-repo retirement

GO only if ALL hold: clean isolated install + build + smoke trio green;
live MCP calls above succeed against the new ACKit with the old operator
stopped; required parity rows verified; migration dry-run/apply/rollback
proven and secrets untouched. Otherwise NO-GO — currently NO-GO (live
connector call and visible walkthrough are still open human proofs).
The old repository is removed only by the user, afterwards, with their own
backup.
