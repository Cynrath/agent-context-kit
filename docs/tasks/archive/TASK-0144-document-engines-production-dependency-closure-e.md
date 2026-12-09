---
id: "TASK-0144"
title: "Document engines production dependency closure exceljs pptxgenjs replacement"
status: completed
schemaVersion: 2
dependencies: []
createdAt: "2026-12-04"
completedAt: 2026-12-04
---

## Purpose

Permanently close the production dependency blocker: remove `exceljs@4.4.0` (deprecated chain via archiver/glob/inflight/unzipper/fstream/rimraf/fast-csv/lodash.isequal + `uuid@8.3.2` GHSA-w5hq-g745-h8pq) and `pptxgenjs@4.0.1` (`image-size@1.2.1` GHSA-5p2g-fcmc-qvqq + GHSA-w3rx-r6r-pgpr). No overrides, no audit hiding, no consumer-side patch, no local-only pnpm lockfile trick. Replace with sustainable pizzip-based engines (pizzip already direct, maintained, offline) preserving Office compat, read/write/edit, styles, and security boundaries. Scanner changes from TASK-0143 are preserved untouched.

Reference: HEAD `bcef4a9` + uncommitted TASK-0143 scanner work (preserved, not rewritten). No new branch, no push/merge/publish.

## Scope

- `package.json`, `packages/local-tools/package.json`: remove `exceljs`, `pptxgenjs`; add no new runtime deps (use `pizzip` already present).
- `packages/local-tools/src/documents/xlsx.ts`: rewrite create/read on `pizzip` (sharedStrings, styles with header fill/banded/borders, column widths, numFmt allowlist incl. `₺`, freeze, filter, pageSetup, types, bounds, ZIP integrity proof). Keep `CellValue`, `SheetStyleOptions`, `SheetInput`, `createWorkbookGated`, `readWorkbook` signatures.
- `packages/local-tools/src/documents/pptx.ts`: replace `pptxgenjs` create path with `pizzip` builder producing masters/layouts/themes, 16:9 `p:sldSz`, `p:sldIdLst`, positioned `<a:xfrm>` + `<a:t>` bodies; keep `outlinePptx`, `pptxSlideXmlParts`, `validatePptxOfficePackage`, `editPptxGated`, measure-based pagination, typed kinds (section/columns/cards/table/flow), bounds, approval/TOCTOU/staging/audit. Keep `pizzip`, `pdf-lib`/`fontkit` measure usage.
- `packages/local-tools/THIRD-PARTY-NOTICES.md`: drop exceljs/pptxgenjs lines, note pizzip-based XLSX/PPTX.
- `pnpm-lock.yaml`: regenerate with real pnpm (no hand edit); `scripts/vendor-workspaces.mjs` closure must pass (root/workspace ranges in sync).
- Tests: `tests/unit/local-tools/documents.test.ts` + `tests/integration/mcp/managed-documents.test.ts` focused; keep all existing assertions (values/types, Turkish, pagination, cards paragraphs, no autofit, malformed bounds, digest/approval, ZIP PK).
- Docs: `docs/reference/mcp.md` + `docs/security/managed-tool-mapping.md` only if producer wording is stale (minimal); `docs/evidence/TASK-0144*` redacted.
- Evidence/paths: no personal absolute paths in committed files; use `<disposable-temp>` / repo-relative placeholders.

## Out of scope

- No scanner rule changes (TASK-0143 preserved as-is; only docs hygiene already done).
- No new producer per format beyond pizzip-based XLSX/PPTX; no Chromium/Office runtime/Python/paid API; no native deps.
- No `master` push/merge, no tag/publish/release/deploy, no CI dispatch, no GIO mutation, no global npm/VS Code/Desktop state changes.
- No `npm audit fix --force`, no `overrides`/`resolutions`, no consumer `node_modules` patch, no advisory disable, no lockfile hand edit, no devDependency hiding, no fork/prerelease, no blind SheetJS pick.
- No full `pnpm test` in this session (1357-pass gate already recorded; final broad verification via GitHub CI per instruction).

## Dependencies

- None (standalone; TASK-0143 scanner work is preserved input, not rewritten).

## Affected files / expected areas

- `package.json`, `packages/local-tools/package.json`, `pnpm-lock.yaml`
- `packages/local-tools/src/documents/xlsx.ts`, `packages/local-tools/src/documents/pptx.ts`
- `packages/local-tools/THIRD-PARTY-NOTICES.md`
- `tests/unit/local-tools/documents.test.ts` (read-only unless engine API forces minimal update — prefer no test change)
- `docs/evidence/TASK-0144*`, `docs/tasks/active/TASK-0144*`
- Disposable only: new pack/consumer/audit dirs (never committed)

## Acceptance criteria

- [x] AC-001 XLSX pizzip engine: styled tables (header fills/borders, banded rows, bounded widths, wrap, freeze/filter), types/precision/booleans/nulls/multi-sheet, safe numFmts incl. `₺`, Turkish Unicode, no hidden formulas, Office open with no repair (validator + roundtrip).
- [x] AC-002 PPTX pizzip engine: real 16:9 package (size/masters/layouts/themes, valid rels, positioned geometry), typed section/columns/cards/table/flow, measured pagination without clipping, cards as separate `<a:p>` with no autofit, edit/outline parity.
- [x] AC-003 Prod closure clean: disposable `npm pack` + isolated install shows `npm audit --omit=dev` 0 vulns, no deprecated exceljs/pptxgenjs chain (`npm explain`/`ls` proof), no new vulns, no hidden warnings.
- [x] AC-004 Security/offline preserved: approval-bound digests, TOCTOU recheck, same-dir staging, atomic publish, ZIP re-open proof, sensitive-pattern refusal, resource bounds, no network calls.
- [x] AC-005 Gates: focused docs suites + lint/format/typecheck/build + `smoke:package` + `doctor`/`task doctor` + `scan --ci` green; `git diff --check` clean; evidence redacted with no personal paths.

## Test steps

1.-stage `pnpm install` after manifest edit (real pnpm, lockfile regenerated); `pnpm build` clean.
2. Focused: `tests/unit/local-tools/documents.test.ts`, `managed-documents` integration, plus scanner/suppression quick parity (no scanner change expected).
3. `npm pack --pack-destination <new disposable dir>` once; SHA256; disposable install; `npm explain`/`ls`/`audit --omit=dev --json` + deprecated check.
4. `node dist/cli/index.js scan --ci`, `doctor`, `task doctor`, `git diff --check`, `git status -sb`.
5. No full `pnpm test`; CI does broad verification.

## Security considerations

- Same hardening as TASK-0137: expected digests, authorize before write, TOCTOU re-resolve+digest, same-dir staging (0o600, wx), atomic rename, ZIP re-open, audit; original preserved on failure.
- Parsers: ZIP-bomb/malformed/OOM guards, slide/row/col/cell caps, no external fetch, no formula execution (normal strings never formulas), no remote images.
- No secrets/PII in tests/evidence; redaction downstream unchanged.

## Risks

- Pizzip manual OOXML missing an Office-required part → mitigated by `validatePptxOfficePackage` + outline roundtrip + existing rich/Turkish/pagination tests.
- Style fidelity loss (ExcelJS→manual styles) → mitigated by preserving header/banded/border/numFmt/freeze/filter/pageSetup semantics; tests assert values + Office open shape, not byte-identical ExcelJS output.
- Scope creep into DOCX/PDF → keep DOCX (`docx`) and PDF (`pdf-lib`) untouched.

## Rollback plan

Focused `git revert` of TASK-0144 commits (newest-first); disposable pack/consumer dirs deleted; no user state touched.

## Completion notes

- Engines replaced with `pizzip`-based builders (no new runtime deps): `xlsx.ts` rewritten (writer + reader, styles/freeze/filter/pageSetup/numFmt allowlist incl. `₺`, types, bounds, ZIP proof); `pptx.ts` create path rewritten (masters/layouts/themes, 16:9 `12188952x6858000`, positioned `<a:xfrm>`/`<a:t>`, typed kinds + measured pagination, cards as separate `<a:p>`, no autofit); `outline`/`validate`/`edit`/`write` gates untouched.
- Manifests: removed `exceljs` + `pptxgenjs` from root + `packages/local-tools`; `pnpm-lock.yaml` regenerated via real `pnpm install`; `THIRD-PARTY-NOTICES.md` updated; vendor closure passed in `prepack`.
- Closure proof (disposable): pack `<disposable-temp>/ackit-pack-TASK-0144-20261204/cynrath-agent-context-kit-0.5.5.tgz`, SHA256 `93B320A97FF9F00B52D355CB502A533E4FCED69ADEEE7EB77844DDC8D1806F3B`; consumer `<disposable-temp>/ackit-consumer-TASK-0144-20261204` (124 packages, 0 vulns); `npm audit --omit=dev` 0/0/0/0; `npm explain` for removed engines: no dependencies found; deprecated-chain grep: no hits; no overrides/hides/patches.
- Gates (focused only): `documents.test.ts` 12/12, `managed-documents` 4/4, scanner parity 68 passed; `build`/`typecheck`/`lint`/`format:check`/`gen:schemas` clean; `smoke:package` PASS; `scan --ci` exit 0 (98/100, Security 100/100); `doctor`/`task doctor` PASS; `git diff --check` clean. Full `pnpm test` skipped per instruction (CI does broad verification).
- Scanner work from TASK-0143 preserved untouched (only engine + mapping + manifests changed here).
