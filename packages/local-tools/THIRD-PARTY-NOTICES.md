# Third-party notices (packages/local-tools)

## Direct port source

- `chatgpt-local-mcp` `mcp/src/policy/core.ts`, `files.ts`, `commands.ts`,
  `settings.ts`, `mcp/src/local-policy.ts` (reachability/classification),
  terminal/process helpers — MIT, Copyright (c) 2024-2025 Eduard Ruzga and
  Desktop Commander Contributors. See `LICENSE` in this package.
- Reviewed revision: `c399fd38b19b280acf375387ec8448e648e650a3`.
- Live source, credentials, hosted transport, remote telemetry, installer and
  historical transcripts were excluded per ADR-0036.

## Runtime dependencies (resolved via workspace lockfile)

- `@modelcontextprotocol/sdk` — MIT (Model Context Protocol authors).
- `zod` — MIT (Colin McDonnell and contributors).
- `pizzip` — MIT (Stuk.io). DOCX zip handling (pure JS, offline).
- `exceljs` — MIT (ExcelJS contributors). XLSX workbook handling (pure JS, offline).
- `pdf-lib` — MIT (Andrew Dillon and contributors). PDF creation/manipulation (pure JS, offline, no browser).
- `unpdf` — MIT (unjs contributors). PDF text parsing (PDF.js-based, offline, no browser).

Excluded per ADR-0036: `md-to-pdf` (downloads Chromium), `sharp` (native
build), `tiptap`/`remark` editor stacks, hosted transport and telemetry
packages. PDF rendering is self-contained via `pdf-lib`; parsing via `unpdf`
with a network guard refusing external/remote content.
