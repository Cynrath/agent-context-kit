# TASK-0143 Evidence (redacted, no secrets)

## Baseline (old candidate `bcef4a9`, disposable consumer `ackit-accept-bcef4a9-20261204-175123/consumer`, 2026-12-04)

- `filesScanned 1284`, `totalFindings 155`
- Active `ACKIT003:act 25 + ACKIT005:act 65 + ACKIT040:act 7 = 97`
- Suppressed `27 + 2 = 29`, audit `ACKIT099:act 29`
- Diagnostics `58× SCAN-SUPPRESSION-UNUSED + 1× SCAN-BINARY-SKIPPED = 59`
- Readiness `98/100` (Security 90, only READINESS-SEC-SECRET-001)
- JSON: `<disposable-temp>/ackit-baseline-bcef4a9-20261204/gio-baseline.json` (disposable, not committed)

## After (new pack `7CCCC87595344370E06C4FBBA55CB2371BDA47CE1E3AD773419564A4B5956F35`, disposable consumer `ackit-consumer-TASK-0143-20261204`, same GIO snapshot)

- `filesScanned 1284`, `totalFindings 133`
- Active `ACKIT003:act 38 + ACKIT005:act 24 + ACKIT040:act 7 = 69`
- Suppressed `31 + 1 = 32`, audit `ACKIT099:act 32`
- Diagnostics `54× SCAN-SUPPRESSION-UNUSED + 1× SCAN-BINARY-SKIPPED = 55`
- Readiness `98/100` (same shape, Security 90)
- Warm/cold parity: `gio-after.json` vs `gio-after-warm.json` byte-identical (`98975` bytes)
- JSONs: `<disposable-temp>/ackit-pack-TASK-0143-20261204/gio-after.json` (disposable, not committed)

## Scanner delta (same snapshot, redacted)

- ACKIT003 +13 active: dotted/paren/bracket literals, `db_password`/`app_secret` compounds, quoted spaces/escapes, multi-match per line now fire.
- ACKIT005 −41 active: GUID exact, digest-labelled SHA, markdown link targets, generic file-path dirs, `data`/`expected`/`digest`/`commit` key proximity now silent outside credential slots.
- Credential slots (`password`/`secret`/`api_key`/`token`/`pwd`, quoted JSON keys, `*_hash`/`*_KEY` suffixes) still fire even when GUID/SHA/path/markdown-shaped.
- No GIO-specific allowlists; ambiguous stays finding; ACKIT001/002/004 untouched.

## Dependency closure (new pack, disposable consumer)

- Direct: `@cynrath/agent-context-kit 0.5.5` (file tarball)
- Transitive: `exceljs 4.4.0 → uuid 8.3.2`, `pptxgenjs 4.0.1 → image-size 1.2.1`
- `npm audit --omit=dev`: `moderate 2, high 3, total 5`, `fixAvailable:false` on all 5 nodes
- Advisories: `GHSA-5p2g-fcmc-qvqq` (image-size JXL/HEIF, high, in range `0.6.3-2.0.2`), `GHSA-w3rx-r6r6-pgpr` (image-size ICNS, high, in range), `GHSA-w5hq-g745-h8pq` (uuid v3/v5/v6 buffer, moderate, `<11.1.1` in range)
- Registry truth: `image-size 2.0.3+` exists (`latest 2.3.0`), `uuid 11.1.1+` exists (`latest 14.0.3`), but `exceljs 4.4.0` pins `uuid ^8.3.0` and `pptxgenjs 4.0.1` pins `image-size ^1.2.1`; `exceljs latest-stable 4.4.0`, `pptxgenjs latest 4.0.1`; no safe upstream stable today.
- Reachability: `exceljs` uses only `uuidv4()` without buffer (`cf-rule-ext-xform.js:1,43,77`); ACKit never calls `addImage`, so `image-size` JXL/HEIF/ICNS parsers unreachable via ACKit code. Packages remain installed, so audit still fails. Explicit technical blocker, no fake patch.
- No `audit fix --force`, no overrides, no devDependency hide, no lockfile manipulation, no fork/prerelease, no blind SheetJS swap, no PptxGenJS rewrite.

## Gates (final tree, except noted comment/docs hygiene)

- Full gate: `pnpm test` 192 files, 1357 passed, 4 skipped, 0 failed (496.85 s, log `<disposable-temp>/ackit-fullgate-TASK-0143.log`)
- Focused re-verify after comment/docs hygiene: 68 passed (secrets 11 + matrix 10 + suppression-precision 43 + catalog 4)
- `pnpm lint`, `format:check`, `typecheck`, `build`, `gen:schemas` (no drift), `smoke:cli` PASS, `smoke:package` PASS, `doctor` + `task doctor` PASS, `scan --ci` exit 0 (readiness 98/100, Security 100/100, only pre-existing ADR-0015 HIGH), `git diff --check` clean
- New pack: `<disposable-temp>/ackit-pack-TASK-0143-20261204/cynrath-agent-context-kit-0.5.5.tgz`, SHA256 `7CCCC87595344370E06C4FBBA55CB2371BDA47CE1E3AD773419564A4B5956F35`, consumer CLI `0.5.5`, `desktop --help` OK
- Document engines untouched: `documents.test.ts` 12/12 + `managed-documents` 4/4 in full gate; Office open stays user-gated pending (not claimed).

## Remaining blockers

- Prod deps: 3 GHSA / 5 audit nodes remain (range walls, no safe upstream stable). Upstream watch: `pptxgenjs >4.0.1` with `image-size ^2.0.3+`, `exceljs >4.4.0` with `uuid ≥11.1.1`.
- Office/GUI acceptance: real Word/Excel/PowerPoint opens, PDF/slide render review, VS Code consumer regression beyond headless tests, Desktop/MCP next steps — pending user-gated, not claimed.
