---
id: "TASK-0138"
title: "npm-first single-package closure for CLI Desktop MCP document tools"
status: completed
schemaVersion: 2
dependencies:
  []
createdAt: "2026-12-03"
completedAt: 2026-12-04
---


## Purpose

Implement the npm-first distribution contract (user decision, this goal):
`npm install -g @cynrath/agent-context-kit` + `ackit` is the single normal
entry; the published root tarball must run CLI + Desktop + managed MCP +
document tools with no repo checkout, no devDependencies, no pnpm
workspace, and no pre-seeded AppData runtime. User state/config/vault/
logs/approvals/tunnel registry stay in OS state paths; program files live
under the active npm global root with one product identity per version.

Verified gap (HEAD `96a2d43`, 2026-12-03): `pnpm pack` tarball
`cynrath-agent-context-kit-0.5.5.tgz` holds 680 files; packed manifest
`dependencies` lack `@cynrath/ackit-local-tools` /
`@cynrath/ackit-desktop`; `devDependencies` workspace entries are stripped;
`files` is `dist/templates/schemas/README/CHANGELOG/LICENSE`; zero entries
match `local-tools|ackit-desktop|fonts|NotoSans|packages/desktop`. Source
uses lazy `import("@cynrath/ackit-local-tools")` /
`import("@cynrath/ackit-desktop")` (`src/mcp/managed-*.ts`,
`src/cli/commands/desktop.ts`), so the npm consumer fails closed on every
document/Desktop/MCP path. `smoke:package` still passes because it only
smokes `--version`/help/config/doctor/scan, never documents/Desktop.
ADR-0039 still assumes managed-runtime slots as the default; it needs a
governed addendum for the npm-first contract (no security/rollback
governance removal).

## Scope

- Decide + implement the minimum safe closure: either bundle
  workspace outputs + vendored OFL fonts + THIRD-PARTY-NOTICES into the
  root `dist`/`files` with rewritten relative imports, or promote the
  workspaces to real published dependencies with pinned versions and
  registry provenance (single-package user experience preserved via the
  root installer path). No `workspace:*` in the packed manifest.
- Prod JS/dependency closure, platform native asset/prepare script,
  tray/autostart entrypoints, locales, Unicode font/OFL + notices, and
  `files` list updated together; `prepack`/`prepublishOnly` verified in
  the isolated export.
- `src/cli/commands/desktop.ts` + managed MCP lazy imports resolve from
  the packed closure; missing-closure failure (if ever) is explicit, not
  a shadow launcher or AppData fallback.
- State/config/vault/logs/PID/socket/session/rollback-cache stay in OS
  state paths; npm package dir stays read-only at runtime (no token/
  setting/log writes). Native helper cache scope documented or shipped.
- ADR-0039 addendum + capability/contract docs updated; `smoke:package`
  extended (or a new closure smoke) to prove documents + Desktop
  entrypoint + MCP discovery from the packed consumer with
  `NODE_PATH`/repo `node_modules`/managed-slot fallback removed.
- Tests: packed-consumer document create/read/edit (all six formats),
  Desktop entrypoint help, MCP tool discovery (typed tools present),
  update/rollback smoke, state preservation.

## Out of scope

- No `master` push/merge, no tag/release/npm publish, no Marketplace
  action, no workflow dispatch, no deployments (all user-authorized
  external gates, separate tasks).
- No AppData full-runtime default (removed per user decision); legacy
  managed slots only survive as explicit opt-in with visible consent.
- No new standalone npm packages unless release governance explicitly
  allows; no ücretli servis, telemetry, AI calls, or network in product.
- No user file/state mutation in tests; no live-user bypass probes; no
  broad recursive deletes; no PATH/prefix mutation.

## Dependencies

- []

## Affected files / expected areas

- `package.json` (`files`, dependencies, `prepack`/`prepublishOnly`,
  publishConfig), `pnpm-workspace.yaml`, `pnpm-lock.yaml`
- `tsconfig*.json`, build/bundle scripts (`scripts/isolated-package.mjs`,
  `scripts/package-smoke.mjs`, new closure smoke as needed)
- `src/cli/commands/desktop.ts`, `src/mcp/managed-*.ts` (import
  resolution), `src/cli/commands/update/*`,
  `packages/desktop/src/product-update/*` (npm owner/prefix detection,
  guarded package-manager handoff)
- `packages/local-tools/assets/fonts/*`,
  `packages/local-tools/THIRD-PARTY-NOTICES.md`, license notices
- `docs/decisions/ADR-0039-*.md` (addendum), capability/contract docs
  (`docs/reference/mcp.md`, managed-tool-mapping location),
  `docs/evidence/TASK-0138*`
- `tests/**/package*`, `tests/**/closure*`, updater smoke suites
  (verify names before editing)

## Acceptance criteria

- [x] AC-001 Packed tarball manifest carries no `workspace:*`; the file
  list contains the full Desktop/MCP/document closure (prod JS, native
  assets, fonts/OFL + notices).
- [x] AC-002 Isolated clean consumer (temp prefix + project-local + npx)
  runs `ackit --version`, doctor, task doctor, CLI help, real Desktop
  entrypoint, MCP tool discovery (typed tools with schemas), and all
  six document create/read/edit paths with no repo checkout, no
  `NODE_PATH`, no workspace, no managed-slot fallback.
- [x] AC-003 Identity: single product identity per version; CLI/Desktop/
  MCP resolve to the same installed package; restart/reboot keeps the
  same entrypoint; no shadow launcher.
- [x] AC-004 Updater: npm-owned install detected via real prefix/owner;
  update/rollback smoke passes (corruption, failed activation, state
  schema compatibility, previous-good archive); no self-update for npx/
  SDK/CI/project-local consumers; no silent downgrade/elevation.
- [x] AC-005 State preservation: permanent state/vault/roots/prefs/
  tunnel registry survive update/rollback via schema-aware backup/
  migration; old launcher disabled only after new-entrypoint health +
  tool-inventory proof.
- [x] AC-006 Gates green on the final tree (`lint`, `format:check`,
  `typecheck`, `build`, `gen:schemas` drift, `test` no regress,
  `smoke:cli`, `smoke:package`/closure smoke, updater smoke,
  hygiene/egress/parity, repo-built doctor/task doctor/config/skills/
  instructions/`scan --ci`, `git diff --check`); no gate weakened.

## Test steps

1. Reproduce the gap on a disposable tarball: packed manifest + file
   list assertion (workspace absent, closure present).
2. Implement the closure; re-pack via the isolated export; assert
   manifest/files + licenses/fonts.
3. Clean-consumer acceptance (temp prefix, project-local, npx):
   version/doctor/help/Desktop/MCP discovery/six-document round-trip
   with env isolation (`NODE_PATH` unset, no repo `node_modules`).
4. Updater update/rollback smoke with corruption/failed-activation
   fixtures + state-preservation check.
5. Final consolidated gate (AC-006 list) with exact counts + HEAD.

## Security considerations

- Package-manager handoff only for the owned package/prefix with user
  approval + platform gates; no global-prefix writes, no foreign
  dependency/lockfile edits, no arbitrary script execution.
- Approval-bound document mutations, expected digests, atomic staging,
  TOCTOU guards unchanged; offline-first preserved (no network beyond
  the authorized registry fetch during install/update).
- No secrets/absolute user paths in tasks/evidence; redacted logs.

## Risks

- Bundling rewrites import graphs → mitigate with typecheck + closure
  smoke + no-suppression rule; revert the dep bump if closure fails.
- Dual-artifact confusion (npm vs managed slots) → single source of
  truth per install kind; npm user never auto-migrates to AppData.
- Windows file-lock/half-update → controlled external handoff +
  shutdown/health-check + previous-good archive.

## Rollback plan

Focused `git revert` of TASK-0138 commits (newest-first); no user state
migrated; packed-consumer scratch dirs are disposable temp prefixes.

## Completion notes

Planned 2026-12-03 before implementation (task-first). Gap reproduced
2026-12-03 on HEAD `96a2d43` (0.5.5 tarball, 680 files, zero
workspace/font entries; manifest deps without the two workspace
packages). Status stays pending (TASK-0135 holds the single active
slot) — no force-complete, no implementation in this task yet.

Round-02 inventory 2026-12-03 (HEAD `c4078d6`, read-only, no mutation):
- `%LOCALAPPDATA%\ACKit`: `local-tools\` + empty `mcp-setup\` only; 20
  files, 48.5 KB total, zero `*.exe/*.cmd/*.ps1/*.node`; no
  `product-slots\`, no payload, no `node_modules`. `local-tools\
  ackit-desktop\` holds state (access/categories/command-rules JSON,
  audit JSONL, broker active/lock/audit, native/session/transport/tray/
  tunnel/prefs JSON, DPAPI credential, resident log) — a state dir
  despite its name, not a second runtime. `ACKIT_DESKTOP_STATE_DIR`
  unset in this shell (test scratch dirs are never production).
- CLI help: `desktop [args...]` (optional, delegates to
  `ackit-desktop --help`), `mcp` (official SDK, stdio), `update`
  (Stable/Preview/Development channels) — public commands intact.
- ADR-0039: managed slots/launcher/pointer assumed; npm appears only
  for version identity + foreign-package protection — the npm-first
  closure needs the planned addendum, no governance removal.
- Release chain (`release.yml`): tag-gated, full gate + VSIX audit +
  MANUAL Marketplace gate before npm (OIDC), then GitHub Release;
  parity verified 0.5.5 = 0.5.5, publisher `Cynrath`, ext
  `ackit-vscode`. No tag/publish attempted.

Implementation landed (HEAD + working tree; Windows 11 x64,
Node 26.14.0, pnpm 11.22.0; no force, no gate weakened):
- `scripts/vendor-workspaces.mjs` (new, runs in `prepack`): copies the
  built workspace trees into `dist/vendor/<name>/{dist,assets,native,
  tray,notices,licenses}` preserving intra-package relative layout
  (fonts, locales, panel assets, C# sources all resolve untouched) and
  rewrites only cross-package bare specifiers to relative paths
  (18 files; deterministic — re-runs produce byte-identical trees).
  Native `*.exe` are never shipped; `prepare` rebuilds them on the
  consumer machine from the shipped sources (digest-pinned).
  `package.json` is NOT rewritten by the script: the root manifest
  permanently declares the 8 workspace prod deps (`@audio/decode-mp3`,
  `@pdf-lib/fontkit`, `docx`, `exceljs`, `pdf-lib`, `pizzip`,
  `pptxgenjs`, `unpdf`) with identical ranges (asserted every pack;
  `zod` was already a root dep; `workspace:*` remains dev-only and is
  asserted absent from packed sections).
- `scripts/clean-dist.mjs` (new, first prepack step): deletes tsc-owned
  outputs (`.js`/`.d.ts`/`.js.map`/`.tsbuildinfo`) under the three dist
  dirs. Reason found while implementing: tsc never deletes stale
  outputs — a removed `src/cli/commands/update.ts` (now `update/`)
  left a dead `dist/.../update.js` that would have shipped in the
  tarball. Verified gone after clean+build.
- `prepack` is now clean → build → gen:schemas → vendor. `pnpm test`
  unchanged (full suite, CI gate); new `test:unit` (76 files, 47 s,
  was 252 s) / `test:heavy` split is selection-only, timeouts/workers
  (maxWorkers 2) and coverage untouched.
- `scripts/isolated-package.mjs` packs the two new scripts into the
  isolated export (else its `pnpm pack` prepack would fail).
- `scripts/package-smoke.mjs` extended (AC-002/AC-003/AC-004 evidence):
  installed-tree closure assertions (vendor entries, fonts+OFL,
  notices, C# sources, locales; no `node_modules/@cynrath`, no
  `workspace:` in the installed manifest, all 8 prod deps, no shipped
  `.exe`); installed `ackit desktop status` (vendored module resolves,
  exit 0, isolated state dirs); installed-MCP discovery (45 tools incl.
  all 7 typed doc tools + schemas) + `write/read` xlsx, `write/edit`
  docx, `write` pdf (pages ≥ 1), `write/read` pptx through the installed
  server + installed SDK with an auto-approving broker harness;
  reinstall preserves task state; corrupted entry fails; uninstall +
  fresh install restores byte-identical entry + version.
- Full `pnpm smoke:package` run: PASS —
  `package smoke OK — cynrath-agent-context-kit-0.5.5.tgz (v0.5.5)`.
  `pnpm lint` + `format:check` clean, `git diff --check` clean.
  Task stays active: V3 demo set via installed MCP + final full gate
  remain; no push (acceptance pending), no publish.

Round-02 evidence (same HEAD line; Windows 11 x64, Node 26.14.0):
- V3 acceptance set built ONLY through the installed npm-tarball MCP
  (temp-prefix install of `cynrath-agent-context-kit-0.5.5.tgz`,
  1.6 MB): 7-slide PPTX (section/bullets/columns/cards/flow/table/
  kurulum, demo palette, fixed card paragraphs), 2-page Turkish PDF
  (Noto Sans embedded, 83 subsets, header repeat), 36-paragraph DOCX
  with styles/header/footer/table + one truthful post-verification
  edit, 3-sheet XLSX (typed numbers/strings/booleans, integer/date
  formats, `Bekliyor` everywhere, zero `1267`, zero formulas),
  MD + TXT. Independent verification 25/25 green
  (OOXML parts/master/layout/theme/16:9, no shape overlaps, Unicode
  extraction, styles preservation, sheet types). Files live outside
  the repo (machine-local acceptance dir); v2 fixtures untouched.
- Final full gate on the implementation tree: `pnpm test` 186/186
  files, 1289 passed, 5 skipped, 0 failed (480 s). `pnpm typecheck`
  0, `pnpm build` clean, `pnpm lint` + `format:check` clean,
  `git diff --check` clean, `task doctor` integrity OK.
- `pnpm smoke:package` PASS again after the final tree (isolated
  export + clean build + vendor closure + temp-prefix install + MCP
  discovery/write/read/edit + Desktop entrypoint + reinstall/state-
  preservation + corruption recovery):
  `package smoke OK — cynrath-agent-context-kit-0.5.5.tgz (v0.5.5)`.
- Remaining external gates (no user action yet): real Office opens +
  visual acceptance of the v3 set, single bulk push, exact-head CI +
  Dogfood, controlled merge/release (tag-gated, Marketplace manual
  gate), Pages/profile/Docs7 publication (TASK-0139 plan ready).
- Closure 2026-12-04 (HEAD `ef83470`): `evidence sync` + 6 `evidence verify`
  (AC-001 build, AC-002..006 test, refs to scripts + Round-02 records above)
  → `evidence validate` = complete. Source freshness: `git diff 99c20e3..HEAD`
  shows only the TASK-0141 doc — implementation tree unchanged, so Round-02
  gate/smoke evidence still binds this HEAD (docs-only change needs no full
  suite rerun). AC boxes ticked to match the verified registry; completing via
  the canonical CLI next, no --force.
