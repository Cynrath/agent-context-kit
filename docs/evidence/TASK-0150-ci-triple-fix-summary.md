# TASK-0150 — CI triple gate fix (evidence, 2026-12-09 day precision)

Branch: `feat/unified-local-toolkit`. Fix commit `a3cc68a` (on top of
`a3b54c8`; pushed — equals `origin/feat/unified-local-toolkit` at report
time). Prior red baseline: `0fc2d9f`
([CI 48270138126](https://github.com/Cynrath/agent-context-kit/actions/runs/48270138126),
[Dogfood 48270138250](https://github.com/Cynrath/agent-context-kit/actions/runs/48270138250)).
New validation: exact HEAD `a3cc68a`
([CI 48291143186](https://github.com/Cynrath/agent-context-kit/actions/runs/48291143186),
[Dogfood 48291142898](https://github.com/Cynrath/agent-context-kit/actions/runs/48291142898) success).
Scope: three common CI roots only; no gate weakening.

## A. ACKIT003 scanner false positive

- CI symptom: `packages/desktop/src/lifecycle.ts:1556:15 credential-like
  assignment with literal value` (locally `1574:15` after slice 5).
- Root cause: `GENERIC_ASSIGNMENT` matched the TS declaration fragment
  `apiKey: string` (colon + 6-char type word `string`) as a secret assignment.
- Fix: `src/core/scanner/rules/secret-rules.ts` — `:` + TS type-keyword
  matches are skipped as declarations; a same-line `= <literal>` tail is
  still judged (so `const apiKey: string = "…"` stays a finding). Keyword set
  stays narrow (type words only); no `apiKey`/`string`/lifecycle/test ignores.
- Cache: `src/core/cache/cache.ts` `RULE_SCHEMA_VERSION` 6 → 7 (rule
  semantics changed; stale caches must recompute).
- Regression: `tests/security/secrets/acceptance-matrix.test.ts` TASK-0150
  block — `decl.ts`/`iface.ts`/`plain.ts` silent (0), `typed-lit.ts`/
  `bare-lit.ts`/`yaml.yaml`/`obj.js` firing (>0). Prior TASK-0142/0143 cases
  untouched and green.
- Proof: `secrets.test.ts` 11/11 + `acceptance-matrix.test.ts` 11/11 PASS;
  `node dist/cli/index.js scan --ci` exit 0 (Security 100/100, readiness
  98/100; only LOW TODO/context-heavy remain). Self-scan self-comment FP
  (`"secret"` example in a code comment) removed — comments use non-firing
  placeholders. Real-CI closing evidence on exact HEAD `a3cc68a`:
  `self-scan (dogfood)` success
  ([job 148258627537](https://github.com/Cynrath/agent-context-kit/actions/runs/48291143186/job/148258627537)).

## B. Offline-egress gate + tunnel-client explicit install

- CI symptom: `packages/desktop/src/tunnel-client.ts:919:28` and
  `packages/desktop/dist/tunnel-client.js:727:32 [fetch-remote-dynamic]
  fetch dynamic variable refused: current`.
- Contract: ADR-0042 explicit user-initiated install only (pinned `v0.0.22`
  manifest, HTTPS allowlist, no off-host redirects, size/SHA256, staging +
  verification + atomic activation, previous version preserved, opt-in).
- Fix: `scripts/check-offline-egress.mjs` narrow exception — exact paths
  (`src` + `dist` parity), exact `fetch(current,` + `redirect: "manual"`,
  all 5 guards present (`assertAllowlisted`, `isAllowedDownloadResult`,
  `redirect: "manual"`, `allowlistedBaseUrl`, `maxArchiveBytes`). Missing
  guards or any other dynamic fetch still FAILs. No general dynamic-fetch
  allow, no desktop-wide allow, no string hiding, no scanner bypass.
- Parity: `tests/security/offline-egress-contract.test.ts` mirrors the same
  narrow logic + guard-presence assertions + exactly-one-dynamic-fetch
  negative (per file). `fetchReleaseAsset` takes only `(url, manifest,
  asset)` — runtime key never flows into the downloader (managed run passes
  `CONTROL_PLANE_API_KEY` to the child env only, verified by test).
- Proof: `node scripts/check-offline-egress.mjs` PASS (363 files);
  `offline-egress-contract.test.ts` 9/9 PASS;
  `tunnel-client.test.ts` 33/33 PASS (redirect guard intact). Real-CI closing
  evidence on exact HEAD `a3cc68a`: `Offline-egress static gate` success in
  every verify job observed, plus `Offline-egress extension audit` success
  inside `extension / node-22`
  ([job 148258732522](https://github.com/Cynrath/agent-context-kit/actions/runs/48291143186/job/148258732522)).

## C. macOS package-smoke canonical path

- CI symptom: `installed MCP entry mismatch:
  /private/var/folders/.../dist/mcp/stdio.js != /var/folders/.../dist/mcp/stdio.js`
  (`scripts/package-smoke.mjs:418` `path.resolve` comparison).
- Root cause: macOS `/var` → `/private/var` symlink; `path.resolve` does not
  resolve symlinks/aliases.
- Fix (test-only, no runtime change): `scripts/package-smoke.mjs` compares
  `realpathSync` canonical paths for both entries, enforces installed-closure
  containment (`startsWith(realpathSync(pkgDir) + sep)`), and keeps the
  `dist/mcp/stdio.js` layout check. Escapes and repo fallbacks still fail.
- Proof: `node --check scripts/package-smoke.mjs` clean. Real-CI closing
  evidence on exact HEAD `a3cc68a`
  ([CI run 48291143186](https://github.com/Cynrath/agent-context-kit/actions/runs/48291143186)):
  `package-smoke macos-latest` success
  ([job 148258732752](https://github.com/Cynrath/agent-context-kit/actions/runs/48291143186/job/148258732752)),
  `package-smoke ubuntu-latest` success; windows smoke still in-progress at
  report time. No local fake PASS was claimed for macOS.

## Focused verification (this session)

- `pnpm test:unit`: 80 files / 630 tests PASS.
- Focused: secrets 11/11, acceptance-matrix 11/11, offline-egress-contract
  9/9, tunnel-client 33/33, live-grant 3/3 + panel-live-grant 4/4 PASS.
- `pnpm lint` exit 0 (1 pre-existing warning in untouched
  `session-grants.ts`), `format:check` exit 0, `typecheck` exit 0, `build`
  exit 0, `git diff --check` clean.
- `scan --ci` exit 0, `doctor` PASS, `task doctor` PASS.
- Full broad matrix (`pnpm test`, 6 verify + 3 smoke + extension) left to CI
  per repo rule; no repeated full local runs.
