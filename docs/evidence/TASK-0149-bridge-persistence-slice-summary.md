# TASK-0149 — Slice 4: bridge persistence proof (evidence)

Date: 2026-12-09 (day precision only). Branch: `feat/unified-local-toolkit`.
Base: slice-3 commit `3b7dbd4` + this slice working tree.

## What changed (slice 4, tests only)

One new test in `tests/unit/local-tools/session-grants.test.ts`
(`session-grants` 6→7): a single modal `file-write` session grant covers
6 file create, 6 digest-bound edit and 6 re-read cycles, each through a
FRESH `LocalCore.open` over a FRESH env copy (the exact `scopedEnv` /
`coreFor` bridge semantics from `managed-documents` / `managed-fileops`).
First create pops once; the remaining 17 operations assert zero consent
calls. Directly proves the reported env-copy grant-loss fix at bridge
level for the "same root, 6 files" acceptance shape.

## Tests

- Focused 62/62 PASS: `policy-core` 18, `session-grants` 7,
  `webview-approval` 20, `webview-show` 12, `panel-grant` 5.
- Affected 65/65 PASS: `lifecycle` 25, `tunnel` 10, `broker` 9,
  `settings-ui` batch, `documents` 12.
- `pnpm lint` exit 0 (1 pre-existing style warning), `format:check`
  exit 0, `typecheck` exit 0, `build` exit 0.
- `scan --ci`: only the pre-existing HIGH `ACKIT003`; no new HIGH.
  `doctor` PASS, `task doctor` PASS, `git diff --check` clean.
- `pnpm run smoke:package`: PASS (ephemeral temp pack, script-cleaned;
  no kept candidate; release artifacts untouched).

## Not claimed

- Real-monitor visual centering PASS and full real-user acceptance remain
  user-gated. No engine refactors; PDF arrow NUL + ChatGPT import/Office
  visuals stay separate open issues.
