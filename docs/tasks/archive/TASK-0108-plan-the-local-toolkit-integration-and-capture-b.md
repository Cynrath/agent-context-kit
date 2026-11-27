---
id: "TASK-0108"
title: "Plan the local toolkit integration and capture baselines"
status: completed
schemaVersion: 2
dependencies:
  []
decisionRefs:
  - "docs/decisions/ADR-0035-evidence-based-scan-and-readiness.md"
  - "docs/decisions/ADR-0036-local-mcp-workspace-and-permission-boundary.md"
  - "docs/decisions/ADR-0037-project-mcp-client-setup.md"
createdAt: "2026-11-27"
completedAt: 2026-11-27
---

## Purpose

Establish an auditable integration plan and current behavioral, packaging, security and token baselines for the unified ACKit CLI, MCP and Desktop.

## Scope

- Inventory both repositories, their live-source usage, public contracts, licenses, task stores, tools, test infrastructure, configuration formats and runtime boundaries.
- Record baseline exits, tests, scan evidence, egress, package contents, sourced client formats and measurable documentation/context/MCP results.
- Create and validate the complete dependent ACKit task chain before writing implementation.

## Out of scope

- Source application changes, credential or settings migration, user config edits, remote repository mutations, and publication.

## Affected files

- `docs/tasks/active/**`
- `docs/decisions/ADR-0035-evidence-based-scan-and-readiness.md`
- `docs/decisions/ADR-0036-local-mcp-workspace-and-permission-boundary.md`
- `docs/decisions/ADR-0037-project-mcp-client-setup.md`

## Implementation checklist

- [x] Execute and verify the scoped work.

## Acceptance criteria

- [x] Record verified source and destination revisions, published contracts, source usage, immutable scope and import attribution.
- [x] Record the Windows baseline checks and actual source preparation outcomes; disclose independent platform or infrastructure limits.
- [x] Capture a repeatable local documentation, context pack and MCP stdio baseline and commit this complete dependency graph before implementation.

## Test steps

1. Read both Git states, CLI help, manifests, task/config docs, actions, MCP listings, package and CI state.
2. Run pinned frozen install, lint, format, typecheck, build, full tests, CLI/package/Action smoke, text hygiene and offline egress; run report-only scans before policy gates.
3. Use an isolated source checkout and settings for `node control/start.mjs --prepare-only --rebuild`; never start the live operator.
4. Verify approved task graph with `node dist/cli/index.js task doctor`, `node dist/cli/index.js doctor`, `node dist/cli/index.js scan --ci` and `git diff --check`.

## Risks and security

Baseline or sanitized test environment differs by platform; record toolchain and placement and retest in a valid fixture location. Existing blocked release tasks remain independent.

## Rollback plan

Reverse only the integration branch planning commits if the work is abandoned. The two canonical branches and live state are unchanged.

## Completion notes

Baseline on Windows x64, Node 26.13.1, PowerShell 7.6.9 and pnpm 11.22.0.
The npm launcher was used from an isolated prefix because the first executable
on PATH was broken. The frozen lockfile installed successfully.

- Destination `874c5537808527a8b0d0c55c2e8e9513c5faa4bb`, clean `master`
  tracking `origin/master`. Source `c399fd38b19b280acf375387ec8448e648e650a3`,
  clean `main` tracking `origin/main`. The standalone backend and a hosted
  transport process were present. Neither checkout's remote or live state was
  edited. The ACKit canonical checkout has the scoped npm package, `ackit`
  bin, root and `./mcp` exports, root Action and separate VS Code workspace.
  Registry metadata for the immutable published 0.5.5 returned 590 files
  and 2,116,510 unpacked bytes with the observed bin and exports.
- ACKit exits 0 for frozen install, lint, format, typecheck, build, test
  (126 files, 778 passed, 3 skipped), CLI scaffold, isolated package and
  external Action smokes, text hygiene and offline egress (204 files).
  Configuration, doctor, task list, task doctor, skills validation (four),
  instructions, status, diagnostics and diff check also returned 0.
  `sync --check` returned 1 for the three existing user-owned files without a
  managed block. Schema generation was not required for the unchanged
  baseline. The GitHub CI and Action Dogfood runs 44163979677 and 44163979588
  passed on the recorded baseline commit.
- `scan --format json` and `scan --ci` on the destination scanned 985 files.
  There were 8 active low findings and 174 suppressed originals. The gate
  returned 0 and Readiness was 89. The read-only source scan scanned 592
  files and reported zero active originals, 42 suppressed originals and 42
  ACKIT099 advisories. Its report exit was 0, its low-threshold CI exit was 1
  and Readiness was 89. The legacy JSON stdout included a sentence after the
  JSON when the source gate failed. Both scores included unsupported
  instruction/context deductions and classified a suppressed advisory as a
  secret. One destination pack duplicate was supported by an actual
  content-hash exclusion.
- Source preparation `node control/start.mjs --prepare-only --rebuild` in a
  disposable clone first returned 1 (10 backend pass, 12 fail) because its
  AppData parent is a protected path. No guard was changed. A new disposable
  clone outside protected system paths with isolated AppData and temp
  overrides returned 0: 22/22 backend tests, 44/45 operator tests, one
  opt-in visible modal check skipped, and 26/26 advertised tools exercised.
  No operator was cut over. Hosted source runs 45962307135 and 45962307131
  report failure with zero executed steps in all six jobs; the check runs
  have no cause in their API summaries. The earlier billing attribution
  remains historical. Fresh native Linux/macOS and visible Windows tests
  belong to the integrated verification tasks.
- The source is already TypeScript and Node.js. The MCP package uses SDK 1.x
  and Zod 3, the destination uses SDK 1.32.2 and Zod 4. The operator requires
  Node 24 or newer and builds the native Windows helper outside the backend.
  Source MCP is MIT, copyright 2024–2025 Eduard Ruzga and Desktop Commander
  Contributors. The source operator combines a hosted transport lifecycle
  with loopback approvals, native helpers and Git-backed updating. The
  managed ACKit profile requires a transport-independent lifecycle. No
  source credential, historical transcript or generated output is planned
  for import.

### Local context measurement

Read tracked README and Markdown/MDX files under the `context7.json` included
folders, apply its folder and basename exclusions, and normalize CRLF to LF.
Sum UTF-8 bytes and the deterministic `estimateTokens` in
`src/shared/tokens.ts` per file. Split by blank lines, collapse whitespace,
and count repeated blocks of at least 120 characters across distinct files.
Repeat with the baseline manifest for the fixed comparison, and separately
with the revised index configuration for index-size change.

The initial corpus contained 53 files, 291,591 bytes and 72,505 estimated
tokens. The paragraph measure identified zero duplicate tokens under those
rules. Six fixed spot checks looked up setup, a scan threshold, task start,
suppression, MCP launch and workspace security anchors. The reference for the
scan threshold and the task-start anchor were missing. These are factual
lookup checks, not hosted retrieval or billing metrics.

Run `node dist/cli/index.js --quiet pack --max-tokens 3200 --format json` on the
source checkout of ACKit at the baseline revision. The budget reported
3,199 included tokens, 1,007 manifest entries and 270,622 serialized JSON
bytes. With an SDK stdio client bound to the same checkout, serialize each
unformatted result with `JSON.stringify`: tools/list contained 16 tools and
4,398 bytes. Tool calls returned 352 bytes (status), 161 (doctor), 172
(policy), 122,294 (scan) and 13,996 (pack with `maxTokens: 3200`).
None returned `isError`. Re-run with the same inputs during the docs task.

### Task controls

The planned dependency graph is recorded in TASK-0108 through TASK-0114.
TASK-0113 can proceed after TASK-0111 without depending on native migration.
Managed examples require an observed TASK-0112 or TASK-0114 smoke before
publication claims. Local commits on `feat/unified-local-toolkit` are
authorized. Remote changes, publishing and live client/operator migration
have their own authorization boundary.
The VS Code extension's typecheck, lint, build and unit test at the initial
source state returned 0 (8/8 unit tests). The Git plan commit is 2e0cda4.
Task doctor, doctor, staged diff check and the scanner gate passed before
that commit. The normal remote CI authorization remains outside this task.
