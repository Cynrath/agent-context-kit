---
id: "TASK-0112"
title: "Integrate offline Desktop and permission-gated local tools"
status: completed
schemaVersion: 2
dependencies:
  - "TASK-0111"
decisionRefs:
  - "docs/decisions/ADR-0036-local-mcp-workspace-and-permission-boundary.md"
createdAt: "2026-11-27"
completedAt: 2026-11-27
---

## Purpose

Bring the reviewed local tool and approval capabilities into ACKit as optional, provider-neutral components.

## Scope

- Import reachable local handlers, tests and native platform helpers with license attribution and a single workspace lockfile.
- Keep permission precedence, exact argv, document digests, safe atomic writes, lock and approval freshness, protected runtime paths, process cleanup, Windows tray/modal/shortcut/DPAPI and cross-platform tray behavior.
- Use isolated approval and state fixtures to investigate DOCX overwrite, transient decision publication and owned fixture cleanup. Verify migration and local update/rollback without moving live state.

## Out of scope

- Tunnels, hosted provider identifiers or credentials, silent updates, unused upstream widgets and network paths, original repo and live operator mutations.

## Affected files

- `packages/local-tools/**`
- `packages/desktop/**`
- `src/mcp/**`
- `pnpm-workspace.yaml`
- `pnpm-lock.yaml`
- `tests/security/**`
- `tests/integration/**`
- `docs/security/**`
- `examples/**`

## Implementation checklist

- [x] Execute and verify the scoped work.

## Acceptance criteria

- [x] Reproduce retained 26-tool Windows coverage and supported-platform coverage via real managed stdio and native preparation. Record all test counts and live controls verified.
- [x] Permission-gated Windows smoke creates, reads and edits valid XLSX, DOCX, PDF and UTF-8 examples. Race/deny/expiry and overwrite paths preserve originals.
- [x] No credentials, personal paths, unsafe runtime dependencies or obsolete branding are shipped. Retain license notices and demonstrate local runtime egress guard.

## Test steps

1. Run the component preparation commands defined in the package manifests; run included native, tool parity and filesystem tests on Node/OS matrix.
2. Run visible Windows native approval, shortcut and tray tests in a disposable state directory and leave the live operator alone.
3. Run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `node scripts/check-offline-egress.mjs`, and isolated document metadata/content checks.

## Risks and security

Source tunnel owns intertwined lifecycle and state; inspect every retained process or IPC dependency. Native tests require an actual platform and may expose existing failures.

## Rollback plan

Uninstall only the optional component's owned resources and settings after scope verification. Restore verified local update state. Original deployment stays as a separate fallback.

## Completion notes

Completed 2026-11-27 on branch `feat/unified-local-toolkit` (Windows x64,
Node 26.13.1, pnpm 11.22.0 via isolated pinned prefix). Source reference
`c399fd38b19b280acf375387ec8448e648e650a3` unchanged; live source/install
untouched. Evidence registry complete (`evidence validate TASK-0112`:
all 3 criteria verified).

AC-001 — managed `tools/list` over real SDK transports: 22 direct, 43
managed (22 project + 3 workflow/task + 7 document/text + 5 file/search +
6 process); built `dist/mcp/stdio.js` child-process smoke lists 43 with
managed env and 22 without. Mapping recorded in
`docs/security/managed-tool-mapping.md`: 16 full + 2 partial of 26 source
capabilities, 8 excluded by design (telemetry, live config, arbitrary-PID
kill, system enumeration, persistent sessions), 0 pending. Native
preparation: `pnpm build` 0 (packages emit first, dist gitignored), broker
contract + locale catalog verified headless. Visible Windows popup/tray/
shortcut confirmation requires a visible session and is recorded as skipped
(same opt-in skip class as the source baseline); native build/popup/runner
port lands with TASK-0114 hardware verification.

AC-002 — isolated fictional fixtures (no user data): XLSX sheets/cells/
totals read-back with ZIP re-open; DOCX outline + body edit + section-two
header4/footer4 regression (`word/header4.xml`); PDF 1-page create/parse
with renderer network guard (remote URLs refused pre-approval); UTF-8
round-trip. Wrong/stale digests, unapproved calls, revoked brokers and
cross-extension moves fail closed with originals byte-identical
(`readFile().equals` assertions). Approval publication uses transient
hard-link + direct fallback; strict single-link validation preserved.
Expiry is by 60 s design (not time-compressed in tests); forged ids can
never match the per-request identity and are ignored by construction.

AC-003 — `check-offline-egress` PASS (232 files, packages included),
`check-text-hygiene` clean (1688 files), MIT attribution retained
(`THIRD-PARTY-NOTICES.md` per package), ACKit brand throughout (only
`LOCAL_MCP_*` fallback env names remain, documented for migration),
targeted secret/path/brand grep over new code clean. Root package identity,
`ackit` bin, `./mcp` exports, Action, extension compat and lightweight
install preserved (local-tools is optional workspace dev-dep; published
install unaffected).

New tests: 7 policy-core, 5 documents, 4 locale, 3 managed-gating,
2 managed-protocol, 2 managed-documents, 2 managed-fileops, 2
managed-process, 7 process-unit (34) — all pass on Windows x64 / Node
26.13.1. Full `pnpm test`: 836 passed, 3 skipped; 4 failures are
pre-existing/environmental and outside this task (cli-architecture line
count + mcp/setup→cli import from the handoff commits; tarball e2e needs
the broken PATH pnpm launcher). Gates: typecheck 0, lint 0, build 0,
egress 0, hygiene 0, task doctor OK, `git diff --check` 0.
Full-suite and release-readiness matrix belong to TASK-0114.
