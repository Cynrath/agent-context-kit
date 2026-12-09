# TASK-0149 — Slice 3: grant isolation matrix (evidence)

Date: 2026-12-09 (day precision only). Branch: `feat/unified-local-toolkit`.
Base: slice-2 commit `a9ed259` + this slice working tree.

## What changed (slice 3, tests only)

Extended `tests/unit/local-tools/session-grants.test.ts` from 4 to 6 tests
(no production source changes in this slice):

- Timed expiry enforced by the store clock; search grant never authorizes
  write; `MOVE FILE` / `CREATE DIRECTORY` stay `deny/once`-only (no
  session/timed offered, verified via offered-choice assertion).
- Root isolation (grant for root A never matches root B) and connection
  isolation (fresh approval dir starts empty; its first authorize prompts
  and denies on mocked deny).

## Tests

- Focused 61/61 PASS: `policy-core` 18, `session-grants` 6,
  `webview-approval` 20, `webview-show` 12, `panel-grant` 5.
- Affected 65/65 PASS: `lifecycle` 25, `tunnel` 10, `broker` 9,
  `settings-ui` batch, `documents` 12.
- `pnpm lint` exit 0 (1 pre-existing style warning in session-grants),
  `format:check` exit 0, `typecheck` exit 0, `build` exit 0.
- `scan --ci`: only the pre-existing HIGH `ACKIT003` (lifecycle
  credential-like assignment) remains; no new HIGH. `doctor` PASS,
  `task doctor` PASS, `git diff --check` clean.
- `pnpm run smoke:package`: PASS (ephemeral temp pack, script-cleaned;
  no kept candidate; release artifacts untouched).

## Not claimed

- Real-monitor visual centering PASS and full real-user acceptance remain
  user-gated. No engine refactors; PDF arrow NUL + ChatGPT import/Office
  visuals stay separate open issues.
