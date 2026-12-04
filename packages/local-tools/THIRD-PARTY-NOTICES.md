# Third-party notices (packages/local-tools)

## Direct port source

- `chatgpt-local-mcp` `mcp/src/policy/core.ts`, `files.ts`, `commands.ts`,
  `settings.ts`, `mcp/src/local-policy.ts` (reachability/classification),
  terminal/process helpers — MIT, Copyright (c) 2024-2025 Eduard Ruzga and
  Desktop Commander Contributors. See `LICENSE` in this package.
<!-- ackit-ignore:ACKIT005 reviewed upstream revision pin, not a credential -->
- Reviewed revision: `c399fd38b19b280acf375387ec8448e648e650a3`.
- Live source, credentials, hosted transport, remote telemetry, installer and
  historical transcripts were excluded per ADR-0036.

## Runtime dependencies (resolved via workspace lockfile)

- `pizzip` — MIT (Stuk.io). DOCX zip handling (pure JS, offline).
- `exceljs` — MIT (ExcelJS contributors). XLSX workbook handling (pure JS, offline).
- `pdf-lib` — MIT (Andrew Dillon and contributors). PDF creation/manipulation (pure JS, offline, no browser).
- `unpdf` — MIT (unjs contributors). PDF text parsing (PDF.js-based, offline, no browser).
- `pptxgenjs` — MIT (Brent Ely and contributors). PPTX presentation generation (pure JS, offline, no Chromium/Office runtime).
- `docx` — MIT (dolanmiu and contributors). DOCX document generation (pure JS, offline).
- `@pdf-lib/fontkit` — MIT (Andrew Dillon and contributors). Custom font embedding/measurement for `pdf-lib` (pure JS, offline).

## Bundled fonts (vendored under `assets/fonts/`, shipped in the package)

- Noto Sans Regular/Bold (`NotoSans-Regular.ttf`, `NotoSans-Bold.ttf`) —
  SIL Open Font License 1.1 (see `assets/fonts/OFL.txt`). Source: Google
  Fonts Noto Sans via `@expo-google-fonts/noto-sans@0.4.2` (MIT AND OFL-1.1),
  vendored so the packed runtime embeds Turkish-complete Unicode fonts with
  no network access and no system-font dependency. `pdf-lib` embeds these
  via `@pdf-lib/fontkit` for all generated PDFs.

No MCP SDK or schema library is required here: this package validates with
narrow hand-written checks at every schema boundary, keeping the optional
install small and offline-friendly. The MCP transport and zod schemas live
in the root package, which dynamically imports this one.

Excluded per ADR-0036: `md-to-pdf` (downloads Chromium), `sharp` (native
build), `tiptap`/`remark` editor stacks, hosted transport and telemetry
packages. PDF rendering is self-contained via `pdf-lib`; parsing via `unpdf`
with a network guard refusing external/remote content.
