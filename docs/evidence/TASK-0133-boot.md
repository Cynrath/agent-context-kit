# TASK-0133 real boot evidence (heavy closure, Windows)

- HEAD: `4ff015a` (feature branch), platform `win32-x64`, Node `26.14.0`, pnpm `11.22.0`.
- Materializer on the real checkout closure (frozen install output):
  `37011` files / `267` packages / `~193MB` / `~21s`, `excluded: []`.
  Method: `materializeProductionDeps({ stagedDir: <repo>, lockfileText })`
  over `node_modules` + workspace `node_modules` (root/desktop/local-tools),
  shared root store `.pnpm`, BFS over sibling junctions incl. `@scope` groups.
- Managed install from the real checkout to an isolated `%TEMP%` state dir
  (exact 40-hex fixture commit, redacted):
  `1` slot, `verifySlot` ok, recursive `lstat` walk finds no symlinks,
  `104977ms` wall (materializer + 38k-file adopt on Windows).
- Slot boot independence (minimal env, `cwd` = slot `payload`, no `NODE_PATH`):
  slot root CLI `dist/cli/index.js --version` exit `0` reports the staged
  version; `require.resolve('commander')` from the slot resolves inside the
  slot `payload/node_modules` (not the checkout). Desktop entry
  `packages/desktop/dist/cli.js` present.
- Automated fast gate: `tests/integration/desktop/product-update-boot.test.ts`
  `2/2` (real spawned processes + file readiness, A→B→A and failed-B).
- Note: the heavy install above is manual evidence (not part of every CI run
  to avoid +100s per platform); the automated test covers the mechanism with
  real processes on fixture payloads. No secrets, no absolute machine paths.
