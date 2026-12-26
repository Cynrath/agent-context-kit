---
id: "TASK-0170"
title: "Align development version 0.6.2-dev.0 across source surfaces"
status: completed
schemaVersion: 2
dependencies:
  - "TASK-0166"
  - "TASK-0167"
  - "TASK-0168"
createdAt: "2026-12-26"
completedAt: "2026-12-26"
---


## Purpose

Source checkouts still declare `0.6.1` (the published stable) in the root and
VS Code manifests, so a development build is indistinguishable from the
immutable release and version-parity surfaces drift. Per ADR-0023/ADR-0029 the
source version must be managed in `package.json` as the single source and
`release-state.json` `publishedStable` must stay untouched.

## Scope

- `package.json` and `extensions/vscode/package.json`: `0.6.1` -> `0.6.2-dev.0`.
- Root and VS Code `CHANGELOG.md`: unreleased `0.6.2-dev.0` entries describing
  the TASK-0161/0166/0167/0168 fixes; no historical entries rewritten.
- `extensions/vscode/README.md` version line updated to the dev build wording.
- Verify with `scripts/check-version-parity.mjs`, built CLI `--version`, and
  version-related contract tests. Confirm `release-state.json` is unchanged.

## Out of scope

- Any tag, publish, marketplace submission, release creation or version bump to
  a stable number. Package READMEs that state the published version
  historically are audited in TASK-0165, not bulk-edited here.

## Affected files

- package.json, extensions/vscode/package.json
- CHANGELOG.md, extensions/vscode/CHANGELOG.md, extensions/vscode/README.md
- release-state.json (verify-only, must not change)

## Required tests

- `node scripts/check-version-parity.mjs` passes.
- After `pnpm build`: `node dist/cli/index.js --version` prints `0.6.2-dev.0`.
- `git diff -- release-state.json` empty.

## Acceptance criteria

- [x] Root + VS Code source versions are `0.6.2-dev.0`; parity script passes.
- [x] Built CLI reports `0.6.2-dev.0`; `publishedStable` unchanged.
- [x] No tag/publish/release action taken.

## Test steps

1. Parity script before/after.
2. Build + CLI `--version` + version contract tests.

## Risks

- A parity surface may legitimately expect the published number in a
  release-facing context; fix the surface wording, never the parity script's
  published-stable source.

## Rollback plan

Revert the four version/changelog files (focused commit).

## Completion notes

Completed 2026-12-26.

- `package.json` + `extensions/vscode/package.json` are `0.6.2-dev.0` with
  unreleased changelog entries; `release-state.json` untouched
  (`publishedStable` remains `0.6.1`, verified by parity output below and an
  empty diff for that file).
- Evidence: `node scripts/check-version-parity.mjs` -> `PASS — source
  0.6.2-dev.0, stable 0.6.1; 14 current-facing files clean, extension coupled`;
  built CLI `--version` prints `0.6.2-dev.0`; version contract tests pass in
  the contract suite (240/240). No tag, release, or publish action taken.

Dependencies: TASK-0166, TASK-0167, TASK-0168
