# §7 document engines verification on v0.6.0 branch (no state change)

Date: 2026-12-09 (day precision only). Branch: `feat/v0.6.0-finalization`.
HEAD at check: `bddea12` (+`master ba10541` merge content).

## Purpose

Verify the TASK-0134/0137 document-engine fixes survived the PR #47 squash
merge and hold on this branch. Office visual sign-off stays user-gated;
final exact-head CI stays pending for the v0.6.0 PR run.

## Findings (code, read-only)

- PDF fail-closed glyph gate present and wired: `assertPdfFontCoverage`
  (`pdf.ts:96-121`) rejects any codepoint missing from BOTH embedded Noto
  faces with `PDF_UNSUPPORTED_GLYPH`; invoked from `createPdfGated`
  (:218). The `→`-as-NUL root cause (unmapped `.notdef` → U+0000) cannot
  silently recur.
- Vendored fonts unchanged: NotoSans Regular/Bold + OFL.txt
  (`packages/local-tools/assets/fonts/`); no dependency bloat.
- PizZip/OOXML path intact (`documents/pptx.ts`, `docx.ts`, `xlsx.ts`,
  `xml.ts`); no heavy dependencies reintroduced.

## Test evidence (this branch, exact HEAD)

- `tests/unit/local-tools/documents.test.ts` + `tests/integration/mcp/
  managed-documents.test.ts`: **18/18 PASS** (11.8 s), including:
  - arrow glyph refusal instead of NUL;
  - covered-symbol round-trip without NUL;
  - Turkish Unicode rich outputs (DOCX/XLSX/PPTX/PDF) with no data loss;
  - 46-tool registry parity (post-TASK-0153 count).

## Still open (not claimed)

- Real Office open/repair + visual quality (needs Word/Excel/PowerPoint;
  user-gated acceptance set per §7, pending).
- New disposable acceptance sample set (deferred to the pre-PR round;
  must live outside the commit tree).
