---
id: "TASK-0163"
title: "Define 1.0 exit criteria and core freeze scope"
status: completed
schemaVersion: 2
dependencies:
  - "TASK-0161"
createdAt: "2026-12-26"
completedAt: "2026-12-26"
---


## Purpose

ACKit is at 0.6.1 after months of solo development, but no current document defines what
"1.0 / full release" means: the only Definition of Done and ROADMAP are the historical
v0.2.0 ones; `docs/reference/sdk.md` still uses the pre-1.0 policy ("minor may add (not
remove) symbols"); and every wave (desktop broker, tunnel, updater, document engines,
delete tools) added surface without freezing a core. Result: functionally mature, officially
pre-1.0 indefinitely. This task produces the missing decision: measurable 1.0 exit criteria
and an explicit core-freeze scope.

## Scope

- Author a decision record under `docs/decisions/` (next free ADR number at authoring time)
  defining: (a) the frozen 1.0 surface — CLI commands/exit codes, public SDK exports
  (`src/index.ts`), MCP tool schemas, `ackit.*.v1/v2` schema versions, config/policy
  contracts; (b) measurable exit gates — TASK-0161 closed, full test suite + exact-head CI
  green, `scan --ci`/`doctor` green, dependency audit decision (exceljs/pptxgenjs pins),
  live-evidence gates per included surface; (c) explicit in/out decision for optional
  surfaces: unified updater (currently NO-GO: no platform artifacts), desktop GUI,
  document engines (Office), ChatGPT secure tunnel — each either in 1.0 with its live
  acceptance gate named, or deferred to 0.7+/optional with the deferral recorded.
- After the ADR is accepted: update the pre-1.0 policy note in `docs/reference/sdk.md`
  and add a CHANGELOG `[Unreleased]` skeleton (structure only; entry text lands with the
  implementing releases).
- Sequence note: the TASK-0161 pack-gate fix (0.6.2 patch) is a precondition exit gate,
  not part of this decision doc.

## Out of scope

- Implementing any 1.0 scope item (live GUI/Office/ChatGPT acceptance sessions, updater
  artifact automation, dependency replacements) — those become follow-up tasks.
- Version bump to 1.0.0, tagging, publishing (user-authorized release actions only).
- Touching frozen legacy .NET `1.0.0-rc.1` line in any way.

## Affected files

- docs/decisions/ADR-<next-free>-1-0-exit-criteria-and-core-freeze.md (new)
- docs/reference/sdk.md (pre-1.0 policy note, post-decision only)
- CHANGELOG.md (`[Unreleased]` skeleton, post-decision only)
- docs/tasks/active/TASK-0163-define-1-0-exit-criteria-and-core-freeze-scope.md (this file)

## Required tests

- Decision-record review: every exit gate is measurable (command or evidence artifact named).
- `node dist/cli/index.js task doctor` — integrity OK (dependency TASK-0161 resolves).
- Links/paths in the ADR resolve on disk; `node dist/cli/index.js scan --ci` no new findings.

## Acceptance criteria

- [x] ADR exists defining frozen 1.0 surface (CLI/SDK/MCP/schemas/exit codes) explicitly.
- [x] Measurable exit gates listed, including TASK-0161 closure and dependency-audit decision.
- [x] Each optional surface (updater, desktop GUI, document engines, tunnel) has a recorded
  in-1.0-with-gate or defer-to-0.7+/optional decision; no surface left undecided.
- [x] sdk.md pre-1.0 note and CHANGELOG `[Unreleased]` skeleton updated consistently.
- [x] task doctor + scan --ci run; results recorded in Completion notes.

## Test steps

1. Draft ADR from recon evidence (archive statuses, TASK-0131 NO-GO, TASK-0143 audit pins,
   TASK-0137/0141/0148 user-gated items); verify every cited path exists.
2. `node dist/cli/index.js task doctor`; `node dist/cli/index.js scan --ci`.
3. User review of in/out surface decisions before marking completed (decision task).

## Risks

- Deciding scope wrong (freezing too much / deferring promised surfaces) — mitigate by
  recording rejected alternatives and reversal path in the ADR.
- Criteria too vague to gate a release — mitigate with command/evidence-named gates only.

## Rollback plan

Revert ADR + note edits (docs-only); no code or release state involved.

## Completion notes

Completed 2026-12-26 (user accepted ADR-0044 as proposed).

- `docs/decisions/ADR-0044-1-0-exit-criteria-and-core-freeze.md` authored as
  **Proposed**: frozen core (CLI/exit codes, public SDK exports, MCP schemas,
  `ackit.*` wire versions, config/policy contracts), six measurable exit gates,
  and in/out decisions per optional surface (updater, desktop GUI, document
  engines, tunnel deferred out of the core freeze; VS Code and GitHub Action
  in as coupled artifacts with their existing gates).
- TASK-0161 is closed (precondition gate §2.1 evidence exists locally).
  Cited paths verified on disk during drafting.
- Evidence runs: `task doctor` integrity OK; `scan --ci` exit 0 (1010 files,
  7 pre-existing LOW, readiness 98/100); contract suite 240/240.
- Dependency-audit decision recorded 2026-12-26: `exceljs`/`pptxgenjs`/
  `image-size` (TASK-0143 advisory chain) verified absent from
  `package.json`, `packages/local-tools/package.json`, and `pnpm-lock.yaml`;
  keep the current document stack (`docx 9.16.2`, `@pdf-lib/fontkit 1.1.1`
  exact; `pdf-lib ^1.17.1`, `pizzip ^3.2.0`, `unpdf ~1.8.1`) and re-audit at
  the 1.0 candidate. No registry audit was run offline; none is claimed.
- User review (test step 3) completed 2026-12-26: ADR-0044 accepted as
  proposed (core freeze in §1; updater/desktop/documents/tunnel out of the
  frozen core, VS Code + Action in as coupled artifacts). Post-acceptance
  edits landed: `docs/reference/sdk.md` Compatibility now cites the ADR-0044
  freeze rule. `CHANGELOG.md` initially gained an empty `[Unreleased]`
  skeleton above `[0.6.2-dev.0] (unreleased)`; that empty heading was later
  removed (see correction below) because package-smoke rejects it. No 1.0
  version bump, tag, or publication is authorized by this decision.

- Sonradan (2026-12-26, kullanici yetkisiyle): yerel commitler 2cc37bb (docs/tasks+ADR), 10bb9be (scanner/context), f15ac82 (skills), 7e18aec (docs/version); pnpm test:unit 85 dosya/733 test gecti.
- Correction (2026-12-26, PR #54): the branch was pushed and a Draft PR opened
  on user instruction. The empty `## [Unreleased]` heading in root
  `CHANGELOG.md` was confirmed as the root cause of the Windows and Ubuntu
  package-smoke failures; it was removed without loosening any validation
  rule, leaving `## [0.6.2-dev.0] (unreleased)` as the first version heading
  (the unreleased skeleton for this line). Re-run after the fix:
  `pnpm run smoke:package` PASS (`0.6.2-dev.0`, 876 entries), version parity
  PASS, changelog/version/release-notes tests 45/45 pass. No validation rule
  was loosened. No merge, tag, release, or publish.
