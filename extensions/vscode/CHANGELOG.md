# Changelog — VS Code Extension

## [0.6.2]

- Bundled SDK scan fixes reach Findings and Problems: decoded-JSON secret scanning in packs, structural ACKIT080 dependency checks, and scan exclusions during discovery.
- Skill-file reconciliation keeps skill references aligned without touching unrelated files.
- No new commands, views or settings; offline-first behavior unchanged. Version coupled to the root package (ADR-0023).

## [0.6.1]

- Refreshed the Marketplace Overview, aligned its version with the packaged extension and expanded the VSIX release checks.

## [0.6.0]

- Version coupling: root == extension == 0.6.0 (ADR-0023). No extension UI
  behavior change in this entry; the runtime changes (managed MCP deletion
  tools, updater, documents) ship in the CLI/Desktop packages.

## [0.5.5] - 2026-11-17

- Restored built-in SDK scanning so repository markers and security findings
  appear in the Findings tree and Problems diagnostics.
- Bundled SDK identity and built-in profiles/roles resolve inside the packaged
  extension; readiness now works without relying on checkout files.
- Finding navigation and diagnostics reject traversal, sibling-prefix paths and
  directory links escaping the workspace.
- Overlapping watcher/manual refreshes are serialized per root, so explicit
  refresh commands return a completed current scan rather than cancelled stale data.
- Real host-free unit and Electron data/command/lifecycle tests are enforced in CI;
  VSIX packaging excludes source maps and verifies manifest/README/CHANGELOG parity.
- Compatible runtime security dependency updates; offline analysis and existing
  commands/views remain unchanged. Version coupled to the root package at 0.5.5.

## [0.5.4] - 2026-09-22

- Recovery: no extension UI behavior change beyond 0.5.3; manifest
  `version` `0.5.3 → 0.5.4` per ADR-0023 version coupling
  (root == extension == tag == release == action). Marketplace publish
  for this line is manual-gate (TASK-0094); packaged README `Version:`
  and CHANGELOG latest both `0.5.4`.
- Offline-first unchanged: no network, no telemetry, no remote fonts.

## [0.5.3] - 2026-09-22

- Growth: README opens with a 30-second onboarding path (open folder →
  automatic readiness → findings) plus the install-free terminal equivalent
  (`npx --yes @cynrath/agent-context-kit@latest readiness`); no telemetry
  added, offline-first unchanged.
- Sync: manifest `version` `0.5.2 → 0.5.3` per ADR-0023 version coupling
  (root == extension == tag == release == action).

## [0.5.2] - 2026-09-06

- Fix: Marketplace content parity — packaged `README.md` now says
  `Version: 0.5.2` (was stale `0.4.1` / `0.5.0-dev.0` in the 0.5.1 VSIX) and
  the Tasks description covers the canonical status snapshot
  (`buildStatusReport`, `ackit.status.v1` contract, verbatim completion
  blockers, verification + checkpoint freshness, derived next actions,
  read-only).
- Fix: extension changelog history repaired — `0.5.1` and `0.4.1` sections
  restored/added, missing `0.3.0` heading restored around its existing
  entries. No history invented: `0.4.1`/`0.3.0` text is verbatim from the
  immutable `v0.4.1`/`v0.3.0` tags.
- Sync: manifest `version` `0.5.1 → 0.5.2` per ADR-0023 version coupling
  (root == extension == tag == release == action); description/keywords
  refreshed to describe verification-aware workflow tooling.
- Guard: packaged-VSIX parity assertions added (manifest/README/CHANGELOG
  versions inside the built VSIX must match), so
  `manifest = X / README = X-older / CHANGELOG latest < X` can never pass
  again.
- No new runtime feature behavior beyond 0.5.1; extension surfaces operate
  unchanged on the shared SDK.
- Offline-first unchanged: no network, no telemetry, no remote fonts.

## [0.5.1] - 2026-09-06

- Sync: workspace dependency `@cynrath/agent-context-kit` `workspace:*` now
  resolves core `0.5.1` (v0.5 feature set plus the release-context test
  correction; see root `CHANGELOG.md`).
- Sync: manifest `version` `0.5.0 → 0.5.1` per ADR-0023 version coupling
  (root == extension == tag == release == action).
- Tasks view consumes the canonical status snapshot via the shared SDK
  (`buildStatusReport`, same `ackit.status.v1` contract as `ackit status`):
  task/stage, verbatim completion blockers, verification + checkpoint
  freshness, derived next actions. Read-only: no write paths added.
- Offline-first unchanged: no network, no telemetry, no remote fonts.
- Note: package version was `0.5.1` but the packaged Marketplace
  README/CHANGELOG content was stale (README said `0.4.1` /
  `0.5.0-dev.0`; CHANGELOG topped at `0.4.0`); corrected in `0.5.2` via a
  forward patch — the immutable `v0.5.1` release is preserved untouched.

## [0.4.1] - 2026-09-04

- Sync: workspace dependency `@cynrath/agent-context-kit` `workspace:*` now resolves core `0.4.1` (builtin skill template corrections, skills `install`/`sync` `--force` CLI wiring fix, skill↔CLI regression tests).
- Sync: manifest `version` `0.4.0 → 0.4.1` per ADR-0023 version coupling (root == extension == tag == release == action).
- No extension UI behavior change in this release; extension surfaces operate unchanged on the patched SDK.
- Offline-first unchanged: no network, no telemetry, no remote fonts.

## [0.4.0] - 2026-09-03

- Sync: workspace dependency `@cynrath/agent-context-kit` `workspace:*` now resolves core `0.4.0` (managed-asset sync, workflow-config gate wiring, disk-proven advance gate, atomic checkpoints, MCP drift parity).
- Sync: manifest `version` `0.3.0 → 0.4.0` per ADR-0023 version coupling (root == extension == tag == release == action).
- No extension UI behavior change in this release; extension surfaces operate unchanged on the expanded SDK.
- Offline-first unchanged: no network, no telemetry, no remote fonts.

## [0.3.0] - 2026-09-02

- Sync: workspace dependency `@cynrath/agent-context-kit` `workspace:*` now resolves core `0.3.0` (workflow/intent/checkpoint/evidence/verification/drift/policy-v2/roles/skills/journal capabilities in the shared SDK).
- Sync: manifest `version` `0.2.2 → 0.3.0` per ADR-0023 version coupling (root == extension == tag == release == action).
- No extension UI behavior change in this release; extension surfaces (Readiness, Findings/Problems, Instruction Graph, Tasks, Policy, Optimize, Diagnostics) operate unchanged on the expanded SDK.
- Offline-first unchanged: no network, no telemetry, no remote fonts.

## [0.2.2] - 2026-08-27

- Fix: real TreeDataProvider for `ackit.readiness`/`ackit.findings`/`ackit.graph`/`ackit.tasks`/`ackit.policy`/`ackit.optimize` (previously no providers)
- Fix: `ACKit: Optimize` now uses real `analyzeOptimize` SDK (was terminal message)
- Fix: `ACKit: Diagnostics` now shows real diagnostics JSON (was node count)
- Fix: watch `onDidCreate`+`onDidChange`+`onDidDelete` debounced, multi-root via `getRootForActiveEditor()`
- Fix: `ACKit: Instructions for Current File` via `buildInstructionGraph`+`resolveEffectiveStack`
- Fix: Problems severity mapping (critical/high→Error, medium→Warning) + safe `Uri.joinPath`
- Add: `services/ackitWorkspace.ts` state model (cache, refresh events, debounce, cancellation, disposal, offline)
- Add: `src/test/runTest.ts` + `src/test/suite/*` (unit + Electron @vscode/test-electron, 11 checks)
- Add: `tsconfig.test.json` + `tsconfig.json` for extension
- Fix: icon 1×1 (68 bytes) → 256×256 PNG (26KB, square, >1KB, professional)
- Fix: Marketplace README rewritten to match implemented UI (0.2.2, no false claims)
- Add: CI `extension` job (manifest contract, typecheck, build, unit, Electron xvfb, vsce ls/package/audit, icon dimensions, offline-egress)

## [0.2.1] - 2026-08-27

- Maintenance sync with core `0.2.1` (offline-egress hardening, fresh consumer, README parity)
- No behavior change, version bump only

## [0.2.0] - 2026-08-27

- Initial VS Code extension: readiness tree, Problems `ACKITxxx`, instruction graph, tasks/policy/optimize, palette commands, debounced watcher, no telemetry, <2MB VSIX
