# TASK-0141 legacy inventory (reference-based, no deletions in this round)

HEAD: `f95cd62` · Date: 2026-12-04 · Method: read-only `grep` over `packages/desktop/src` + `src/`,
call-graph notes from TASK-0141 Round-02. Nothing was deleted; every row needs the
disposition stated before any removal commit. Historical ADR/changelog/evidence/archived
tasks are out of scope (never rewritten/deleted).

## (a) Internal code — remove only after common-UI parity proves (TASK-0141 AC-005)

| Item | References | Disposition |
|---|---|---|
| Legacy approval producer + public re-exports + lifecycle wiring | `packages/desktop/src/legacy-producer.ts:2`, `packages/desktop/src/index.ts:50-51`, `packages/desktop/src/lifecycle.ts:63,937,993-1004,1608` | Remove file, exports, and wiring after the WebViewJS producer passes the same decide-gated publish + fail-closed deny contract; update `tunnel`/`lifecycle` tests that assert pass-through |
| C# approval/settings sources + manifests | `packages/desktop/native/Approval.cs`, `packages/desktop/native/Settings.cs`, `packages/desktop/native/*.manifest` | Remove after parity; `broker.ts` allowlist + `catalog.json` labels stay (contract, not C#) |
| Native build/prepare pipeline + consumers | `packages/desktop/src/native-build.ts:4-25`, `packages/desktop/scripts/prepare-native.mjs`, consumers `folder-picker.ts:2`, `lifecycle.ts:4,74`, `native-approval.ts:8,22`, `settings-ui.ts:40`, `vault.ts:27`, `index.ts:125` | Remove pipeline + call sites after parity; `vault.ts` DPAPI use is (d), not this row |
| Tray helpers + dispatcher | `packages/desktop/tray/{tray-windows.ps1,brand.ps1,tray-macos.swift,tray-linux.js}`, `packages/desktop/src/tray.ts:7-8,72,83,87` | Remove after common framework proves tray/menu/notification on each OS (or records explicit capability gaps) |
| Packed `dist/native/*.exe` artifacts | `packages/desktop/dist/native/*` (build outputs) | Never ship; `vendor-workspaces.mjs` already excludes `.exe` — verify exclusion again at removal time |

## (b) Dual production paths — one must win, other retires with migration proof

| Item | References | Disposition |
|---|---|---|
| `updateLocal` legacy local-prepare vs product-update controller/store | `packages/desktop/src/product-update/types.ts:8`, `store.ts:4,98,137`, `controller.ts:49,77-109`, `product-panel.ts:43,106`, `packages/desktop/src/cli.ts:72` (compat text) | Product-update wins per npm-first decision; `legacyLocalPrepareAuto` becomes a read-only migration input, then removed; needs ADR-0039 addendum |
| Legacy 30-minute grant alias vs explicit `readGrant` | `packages/desktop/src/lifecycle.ts:754,1842` | `readGrant` wins; alias removed after panel + tunnel tests prove the explicit knob |
| `legacyAuto` preference plumbing | `packages/desktop/src/lifecycle.ts:854`, `product-update/controller.ts:77-109` | Same as above; no silent widening |
| Legacy boolean switches / root-only migration skips | `packages/desktop/src/migrate.ts:14,17,302-317` | One-shot migration only (scope + end + rollback documented); never a second live backend |
| Obsolete workspace/default-cwd readers | `packages/desktop/src/workspace-prefs.ts:82,124,144,199`, `packages/desktop/src/settings-ui.ts:511-514` | Read-compatible readers stay until a version-bounded retirement; never auto-add subdirs as roots |
| Resident-log plain-text fallback | `packages/desktop/src/resident-log.ts:21-22,233-258` | Keep as (d) degraded reader OR retire with a dated log-format cutover — decision still open |
| Old `{url, wave}` sound cache readable | `packages/desktop/src/approval-sound.ts:22` | Same class as above; failed imports already keep old cache (fail-closed) |
| `managed slot` user-facing string | `src/cli/commands/update/maintenance.ts:55` | Reword to npm-first entrypoint once ADR-0039 addendum lands (no user confusion) |

## (c) Published compat surface — needs real compatibility analysis, no silent break

- `LegacyDecision` / `LegacyProducerOptions` / `startLegacyProducer` exports (`index.ts:50-51`):
  internal today but exported; removal needs a semver-bounded retirement or a canonical-impl alias, never a second permission engine.
- `ackit-desktop update` local-prepare compat text (`cli.ts:72`): keep until the product-update path is the documented default.
- `broker.ts:330` "legacy session shape" comment: type name only — keep, no action.

## (d) Real platform difference / safe degraded behavior — stays, not legacy

- `tunnel.ts:27` SIGTERM→bounded-SIGKILL fallback; `autostart.ts:16` defined fallback (`false`);
  `workspace-prefs.ts:13,18,64` no home/system fallback; `settings-ui.ts:586` no silent start directory.
- `vault.ts` DPAPI/keyring credential store: OS-native security function — stays, never converted to plaintext for C# removal.
- `product-update/store.ts:98` "never touches legacy files": boundary that makes migration safe — stays.
- Narrow adapters (credential store, autostart, global shortcut) are not legacy even after C# removal;
  Wayland tray/shortcut limits get explicit capability status + safe alternative, never silent failure.

## Explicitly NOT removed in this round

- Old standalone local MCP (TASK-0126 `blocked`): no new acceptance + no explicit retirement authority —
  connector stays until both exist.
- `broker.ts`, `policy/core.ts`, `policy/commands.ts`, `policy/settings.ts` gates (TASK-0135/TASK-0140):
  untouched.
- `%LOCALAPPDATA%\ACKit` state dir: state, not a runtime — never deleted.
- No orphan-import/script/asset/env/doc/fixture/test/build/lock cleanup was attempted; that ships with
  the parity-removal commit(s), which must also re-verify the vendor closure + smoke.
