# TASK-0144 Evidence (redacted, no secrets)

## Closure (new pack, disposable consumer)

- Pack: `<disposable-temp>/ackit-pack-TASK-0144-20261204/cynrath-agent-context-kit-0.5.5.tgz`
- SHA256: `93B320A97FF9F00B52D355CB502A533E4FCED69ADEEE7EB77844DDC8D1806F3B`
- Consumer: `<disposable-temp>/ackit-consumer-TASK-0144-20261204`, CLI `0.5.5`, `desktop --help` OK
- Install: `added 124 packages` (was 302 prod), `found 0 vulnerabilities`
- `npm audit --omit=dev --json`: `info 0, low 0, moderate 0, high 0, critical 0, total 0` (`prod 124`)
- `npm explain exceljs|pptxgenjs|image-size|uuid`: no dependencies found (removed from closure)
- `npm ls --all` deprecated-chain grep (`exceljs|pptxgenjs|archiver|glob@|inflight|fstream|rimraf@2|fast-csv|lodash.isequal|unzipper`): no hits
- No overrides, no audit hiding, no consumer patch, no devDependency move, no lockfile hand edit (real `pnpm install` regenerated `pnpm-lock.yaml`; `prepack` vendor closure passed)

## Engines

- XLSX: `pizzip`-built workbooks (sharedStrings, styles with header fill `FF176D67`/banded `FFF4F7F8`/borders, bounded widths 12–48, wrap, freeze `ySplit 1`, autoFilter, landscape `fitToWidth 1`/`paperSize 9`, allowlisted numFmts incl. `"₺"#,##0.00`, types string/number/boolean/null, no formulas). `readWorkbook` parses shared/inline strings, numbers, booleans, formula-result values; `Total` row convention preserved.
- PPTX: `pizzip`-built 16:9 decks (`p:sldSz cx="12188952" cy="6858000"`), `slideMaster1`/`slideLayout1`/`theme1`, valid rels, positioned `<a:xfrm>` + `<a:t>` bodies, no autofit. Typed section/columns/cards/table/flow with measure-based pagination (Noto Sans proxy); cards keep heading/body in separate `<a:p>`; flow arrows `→`; tables as header + row paragraphs.
- Removed: `exceljs@4.4.0` (+ `uuid@8.3.2`, `archiver`, `glob@7`, `inflight`, `unzipper`, `fstream`, `rimraf@2`, `fast-csv`, `lodash.isequal`), `pptxgenjs@4.0.1` (+ `image-size@1.2.1`). Added: no new runtime deps (`pizzip` already direct).
- Security/offline preserved: approval-bound digests, TOCTOU recheck, same-dir staging (`0o600`, `wx`), atomic rename, ZIP re-open proof, `sensitivePattern` refusal, row/col/cell/slide caps, 20 MiB payload cap, no network/fetch, no remote images.

## Gates (this session, focused only per instruction)

- `pnpm build` 0, `pnpm typecheck` 0, `pnpm lint` 0, `pnpm format:check` 0 (after biome fixes), `pnpm gen:schemas` no drift
- Focused: `tests/unit/local-tools/documents.test.ts` 12/12; `tests/integration/mcp/managed-documents.test.ts` 4/4; scanner parity `secrets 11 + acceptance-matrix 10 + suppression-precision 43 + catalog 4` all pass
- `pnpm smoke:package` PASS (during pack); `node dist/cli/index.js scan --ci` exit 0 (readiness 98/100, Security 100/100, only pre-existing ADR-0015 HIGH); `doctor` + `task doctor` PASS; `git diff --check` clean
- Full `pnpm test` NOT run in this session per instruction (1357-pass gate from TASK-0143 preserved; broad verification left to GitHub CI)
- DOCX (`docx`) and PDF (`pdf-lib`/`fontkit`/`unpdf`) untouched; Office real-open stays user-gated pending (not claimed)

## Remaining

- Push/merge/publish: user-owned, not done here.
- Office/GUI real acceptance: still pending user-gated.
