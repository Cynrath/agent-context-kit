# TASK-0146 Evidence (redacted, no secrets)

## Root causes

- `packages/desktop/src/legacy-producer.ts` carried a local `BROKER_CHOICES` set that drifted from the canonical contract (missing `persistent`). `LocalCore.authorize()` offers `persistent` for eligible tunnel-session reads, so the bridge silently skipped those valid requests and consent timed out after 60s. Broker (`broker.ts`) and WebView presenter already supported it.
- `src/mcp/managed-documents.ts` `ackit_text_read` used `safePath` + `readText` with no approval: full file bytes returned without any consent when auto-approve was off.

## Fixes

- `packages/desktop/src/native-approval.ts`: new canonical `APPROVAL_CHOICES` (+ `APPROVAL_CHOICE_SET`) as the single source of truth.
- `packages/desktop/src/broker.ts`: `ALLOWED_CHOICES` now aliases the canonical set (same 10 choices, no behavior change).
- `packages/desktop/src/legacy-producer.ts`: consumes the canonical set (adds `persistent`); invalid requests are skipped fail-closed with a safe redacted diagnostic (request id + reason code only, never target/preview/content), reported once per file.
- `src/mcp/managed-documents.ts` `ackit_text_read`: full managed read contract (`approvedPath` → digest → `filePolicy authorize-read` → equality + digest TOCTOU recheck → `readText`), identical to `ackit_doc_read`/`read_file`.
- `packages/local-tools/src/policy/files.ts` `read_text_file`: size preview via `stat` instead of pre-approval `readText` (no bytes observable pre-consent).
- `src/mcp/managed-fileops.ts` `ackit_fs_read_many`: digest-bind every target before `authorize-read`, then verify the exact authorized set + per-file digests unchanged before reading (TOCTOU mirroring `read_file`).
- Checked siblings: `ackit_doc_read`, `read_file` already contracted; `ackit_fs_list` is names-only; `search` content mode is approval-bound on the root by design; `get_file_info` is authorize-only metadata.

## Regression test

- New `tests/integration/mcp/managed-read-approval.test.ts` (8 tests, synthetic fixtures only): real broker + real legacy producer + scripted presenter + real `LocalCore`/MCP server over `InMemoryTransport`:
  - `once` → content; `deny` → error with no secret bytes; `persistent` via `read_text_file` → content (pre-fix: silent skip → 60s timeout); `block` → deny + persisted block, no content; `session` → content; no active marker → deny with no content; invalid request → skipped, no decision file, diagnostic carries id + `choices` reason and no secret/target text; direct `core.authorize` persistent end-to-end.

## Gates (this session; focused only, no full `pnpm test` per instruction)

- Focused: new chain 8/8; `legacy-producer` 10/10; `native-single-popup` 8/8; `managed-documents` 4/4; `managed-fileops` (in task scope, run in pre-smoke batch); `policy-core` 18/18; scanner parity (`secrets` 11 + `acceptance-matrix` 10 + `suppression-precision` 43 + `catalog` 4).
- `pnpm lint` 0, `pnpm format:check` 0, `pnpm typecheck` 0, `pnpm build` 0, `pnpm gen:schemas` no drift.
- `pnpm run smoke:package` PASS (single run, includes installed-layout MCP entry + tunnel contract regression from TASK-0145).
- `node dist/cli/index.js scan --ci` exit 0 (readiness 98/100, Security 100/100, only pre-existing ADR-0015 HIGH); `doctor` + `task doctor` PASS; `git diff --check` clean.
- Broad verification left to GitHub CI per instruction.

## Candidate package (kept, not deleted)

- Tarball: `<disposable-temp>/ackit-pack-TASK-0146-20261205/cynrath-agent-context-kit-0.5.5.tgz`
- SHA256: `c18564e7b83faecb14db24213dd320cea76ac4efac0ebdd92a2cd554b2a7be7a`
- Disposable consumer: `<disposable-temp>/ackit-consumer-TASK-0146-20261205` — `npm install` 124+12 packages, `found 0 vulnerabilities`; `npm audit --omit=dev` 0/0/0/0/0; installed `defaultMcpEntry()` → installed `dist/mcp/stdio.js` exists; installed `installedProductVersion()` → `0.5.5`.
- Real npm Desktop/MCP acceptance deltas verified on this installed closure (tunnel entry resolves; status version no longer `0.0.0 stable unknown`).
