---
id: "TASK-0150"
title: "CI triple gate fix: ACKIT003 FP, offline-egress tunnel-client, macOS package-smoke canonical path"
status: pending
schemaVersion: 2
dependencies:
  []
createdAt: "2026-12-09"
completedAt: null
---


## Purpose

Fix the three common CI root causes blocking PR #47 (0fc2d9f): ACKIT003 scanner false positive on TS type annotation (`packages/desktop/src/lifecycle.ts`), offline-egress static gate rejecting the ADR-0042 explicit-install `fetch(current)` in `tunnel-client`, and macOS `package-smoke` canonical-path mismatch (`/private/var` vs `/var`).

## Scope

- ACKIT003: context-aware distinction of TS type annotation / union / parameter declaration vs real literal secret; preserve `apiKey: "..."`, `const apiKey: string = "..."`, multiline, object, YAML/JSON, multilingual rules; add pos/neg regression tests; bump RULE_SCHEMA_VERSION per repo contract; verify with real `scan --ci`.
- Offline-egress: narrow ADR-0042 exception for explicit user-initiated release-asset fetch only (pinned manifest, HTTPS, fixed host/path, manual limited redirect, size cap, SHA256, staging/rollback, opt-in); update `scripts/check-offline-egress.mjs` + `tests/security/offline-egress-contract.test.ts` in parity (source+dist exact paths); negative tests; no general dynamic-fetch allow, no desktop-wide allow, no string hiding.
- Package-smoke: compare both MCP entry paths via canonical realpath (symlink/alias resolving) while keeping installed-closure containment check; no runtime change unless test-only.

## Out of scope

- New features/providers; Office/COM acceptance; updater boot/rollback; VS Code marketplace publish; Kaspersky expert verdict; npm publish/tag/release/master merge (separate explicit authorization).
- Disabling tests, offline gate, scanner threshold, or broad ignores/suppressions.

## Affected files

- `src/core/scanner/rules/secret-rules.ts`
- `src/core/cache/cache.ts` (RULE_SCHEMA_VERSION)
- `tests/security/secrets/secrets.test.ts` or `acceptance-matrix.test.ts` (regression)
- `scripts/check-offline-egress.mjs`
- `tests/security/offline-egress-contract.test.ts`
- `scripts/package-smoke.mjs`
- `docs/tasks/active/TASK-0150*` (this file)

## Required tests

- `node dist/cli/index.js scan --ci` (self-scan threshold)
- `node scripts/check-offline-egress.mjs` (static gate)
- `pnpm vitest run tests/security/secrets/secrets.test.ts tests/security/secrets/acceptance-matrix.test.ts tests/security/offline-egress-contract.test.ts`
- `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`
- Targeted package-smoke logic review (macOS real CI is authority; no fake PASS)

## Acceptance criteria

- [x] AC-001: `let apiKey: string | undefined = ...supplied...` no longer fires ACKIT003; `apiKey: "real-secret-123"` and `const apiKey: string = "real-secret-123"` still fire; prior TASK-0142/0143 cases preserved.
  Proof: local suites + `scan --ci` exit 0; real-CI `self-scan
  (dogfood)` success on exact HEAD `a3cc68a`
  ([job 148258627537](https://github.com/Cynrath/agent-context-kit/actions/runs/48291143186/job/148258627537)).
- [x] AC-002: `scripts/check-offline-egress.mjs` PASS locally with ADR-0042 narrow exception (src+dist tunnel-client only, guards verified); negative dynamic fetch still FAILs.
  Proof: local PASS (363 files) + contract 9/9; real-CI
  `Offline-egress static gate` success in every observed verify job +
  `Offline-egress extension audit` success
  ([job 148258732522](https://github.com/Cynrath/agent-context-kit/actions/runs/48291143186/job/148258732522)).
- [x] AC-003: `scripts/package-smoke.mjs` uses canonical realpath for both entries + closure containment; no escape accepted.
  Proof: real-CI `package-smoke macos-latest` success
  ([job 148258732752](https://github.com/Cynrath/agent-context-kit/actions/runs/48291143186/job/148258732752)) + ubuntu success; windows observed in-progress at report time.
- [ ] AC-004: Full required test set PASS with counts recorded; no gate weakened.
  (Local set green; full CI run conclusion pending — reported honestly,
  not claimed.)

## Test steps

1. Reproduce each failure (scan, egress gate, smoke diff logic).
2. Apply minimal fix per scope.
3. Run Required tests; record PASS/FAIL counts.
4. Verify `git diff --check`, `task doctor`, no untracked acceptance files staged.

## Risks

- Over-broad scanner silence (false negatives) — mitigated by pos/neg matrix + preserved literals.
- Over-broad egress allow — mitigated by exact-path + guard-presence check + negative tests.
- Realpath masking escape — mitigated by containment check after resolution.

## Rollback plan

Focused commit revert (`git revert <sha>`); cache version bump is forward-only but safe to keep.

## Completion notes

Implementation complete 2026-12-09 (day precision), branch
`feat/unified-local-toolkit`, on top of `a3b54c8` (ahead of origin `0fc2d9f`).

- AC-001 (ACKIT003): `src/core/scanner/rules/secret-rules.ts` TS
  type-annotation guard (`credential: Type` skipped; `= "literal"` tail still
  fires); `src/core/cache/cache.ts` RULE_SCHEMA_VERSION 6 -> 7; regression
  `tests/security/secrets/acceptance-matrix.test.ts` TASK-0150 block (7
  cases: 3 silent decls, 4 firing literals). Evidence: `secrets` 11/11 +
  `acceptance-matrix` 11/11 PASS; `scan --ci` exit 0 (Security 100/100,
  readiness 98/100); prior TASK-0142/0143 suites preserved.
- AC-002 (offline-egress): `scripts/check-offline-egress.mjs` ADR-0042 narrow
  exception (exact src+dist tunnel-client paths, exact `fetch(current,`
  + manual redirect, all 5 guards present) — PASS locally
  (`[offline-egress] PASS`, 363 files); `tests/security/offline-egress-contract.test.ts`
  mirrored + guard/negative tests (9/9 PASS incl. `tunnel-client` 33/33).
  No general dynamic-fetch allow, no desktop-wide allow, no string hiding.
- AC-003 (package-smoke): `scripts/package-smoke.mjs` canonical realpath
  comparison + installed-closure containment + layout check; `node --check`
  clean. macOS real-CI result is the authority (pending); no fake PASS.
- AC-004: `pnpm test:unit` 80 files / 630 tests PASS; `pnpm lint` exit 0
  (1 pre-existing warning in untouched `session-grants.ts`), `format:check`
  exit 0, `typecheck` exit 0, `build` exit 0, `git diff --check` clean.
  Full `pnpm test` broad matrix left to CI per repo rule.

## Archive closure (2026-12-22)

Maintainer-directed archive after check: this task was unfinished at archive time (see criteria above). Archived uncompleted to empty docs/tasks/active/ per maintainer instruction; record preserved verbatim. Reopen by moving back to active/ when resuming.

