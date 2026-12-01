# TASK-0129 distribution slice evidence (Round-02, 2026-12-01)

Scope: Stable/Preview/Development distribution, packaging contract, offline
import, installation adapters. No real release/tag/publish; no master
merge/deploy; no legacy artifact changes. No secrets or machine-absolute
paths in this evidence.

## What was built

- `product-update/sources.ts`: `ReleaseTransport` (injected; fake in
  tests) + real `createGitHubTransport` — canonical GitHub API/release
  hosts + trusted npm registry only, redirect/host allowlist (max 3
  hops), TLS validation, 15s timeout, bounded sizes, no credentials
  attached, signed-URL query strings redacted from errors, 429 surfaced
  (never retried here). Tag→SHA via matching-refs (annotated tags
  refused, not peeled); CI via check-runs mapping.
- `product-update/manifest.ts`: `produceManifest` (explicit inputs,
  validated before return) + `parseManifestBytes` (bounded).
- `product-update/archive.ts`: strict USTAR `tar.gz` extraction (files +
  dirs only; traversal/absolute/symlink/hardlink/duplicate/oversize/
  setuid refused; pre-validation pass + `wx` writes).
- `product-update/slots.ts`: immutable slots, `SLOT_ENTRY_REL` contract
  (`packages/desktop/dist/cli.js`), atomic active pointer, previous-good
  retention, explicit prune, `restartIntoSlot` (verify→activate→spawn→
  prove health, pointer rollback on failure).
- `product-update/git.ts` + `build.ts`: exact-SHA staging in owned dirs
  only (init/remote/fetch/checkout/log/ls-remote, canonical origin,
  exact argv, minimal env, bounded time) + frozen isolated builds
  (allowlisted `pnpm install --frozen-lockfile --ignore-scripts`, `build`).
- `product-update/adapters.ts`: typed install/migrate plans per
  installation kind; source-checkout overwrite refused; npm guidance is
  text, never executed.
- `product-update/controller.ts`: `check` (exact resolution, downgrade
  consent flag), `stageRelease` (manifest identity + digest gates),
  `stageDevelopment` (branch→SHA, CI gate, clone, build, adopt),
  `applyStaged` (re-verify + activate), `rollback` (owned previous only).
- Egress gate: narrow ADR-0039 exception for exactly
  `product-update/sources.ts` (+ compiled counterpart), `node:https`
  only. `node:http` types removed from the module (structural types).
  `git.ts` needs no exception (no adjacent `git <network-verb>` text).

## Tests (isolated fixtures, fake transports, no network)

- distribution: 10/10 (manifest, naming, redaction, adapters, git seam).
- slots: 8/8 (stage/verify/activate/rollback/prune/pending/handoff/entry).
- controller: 6/6 (resolve, offline NO-GO, downgrade gate, stage, identity
  refusal, rollback refusal).
- scheduler: 6/6 incl. new onCandidate staging hook + error bound.
- archive: 4/4. Resolver/verify/store suites still green (36/36).
- CLI contract `cli-update.test.ts`: 8/8 incl. bundle-dir import,
  `--offline` gates (no network in tests), and managed-install bootstrap
  with second-install refusal.
- Install unit tests: 4/4 (allowlist, symlink refusal, install + refuse,
  root resolution).

## Live verification (explicit, bounded, isolated state, temp dir removed)

- `update check` (preview): real API fetch → `no-preview-artifact`,
  exit 1, no channel switch. No preview releases published.
- `update check` (stable): real API fetch → `no-stable-artifact`,
  exit 1. Current releases ship no platform tarballs (VSIX only), so
  NO-GO is the correct answer per the release-governance rule.
- `update install --commit <HEAD-SHA>` from the real checkout into a
  disposable state dir: slot `0.5.5-<short-sha>-win32-x64` adopted +
  activated, status reports `installation: managed`; checkout untouched;
  temp state removed afterwards.
- No credentials attached (public endpoints, static UA); no 429 hit;
  no state beyond the disposable dir was touched.

## Gates

- `tsc -p tsconfig.build.json` (root): exit 0. Desktop `tsc`: only the
  2 pre-existing `ui-prefs.ts` errors (untouched file, proven on HEAD).
- `biome check` on all touched files: clean after autofix.
- `check-offline-egress.mjs`: PASS with the single documented exception.
- Full `pnpm test` + smokes: running/pending in TASK-0131.
