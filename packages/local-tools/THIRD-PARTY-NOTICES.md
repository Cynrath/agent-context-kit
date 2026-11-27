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

Document renderers (`pizzip`, `pdf-lib`, `exceljs`) and native helpers are
introduced only with their own license review in the document/desktop commits;
they are not part of this policy-core commit.
