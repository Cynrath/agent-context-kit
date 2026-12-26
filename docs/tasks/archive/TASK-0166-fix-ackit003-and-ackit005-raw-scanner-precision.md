---
id: "TASK-0166"
title: "Fix ACKIT003 and ACKIT005 raw scanner precision"
status: completed
schemaVersion: 2
dependencies:
  - "TASK-0161"
createdAt: "2026-12-26"
completedAt: "2026-12-26"
---


## Purpose

Raw ACKIT003 classification is wrong on reproducible synthetic cases (Ek B, 35
cases): a TS type annotation binds an unrelated later assignment on the same
line, comparisons (`===`, `==`), full function calls, short object literals,
negated boolean members and test tallies (`PASS: 104/104 tests`) fire, while
quoted JSON keys are missed. ACKIT005 additionally boosts test metrics
(`passed`, `passCount`, `pass_rate`) as credential slots. TASK-0161 owns the
JSON pack gate; this task owns the shared raw rule semantics both surfaces use.

## Scope

- `src/core/scanner/rules/secret-rules.ts` ACKIT003: quoted credential keys
  (`["']?` after the field), assignment separator excludes `==`/`=>`
  comparisons, typed-tail literal anchored at the tail start with union types
  (`string | undefined`), complete-call classification before trailing
  punctuation is stripped, short-object-tail stripping, test-tally guard
  requiring both the `PASS` label and a count unit, negated member guard.
- ACKIT005: exact result-metric keys (`passed`, `passCount`, `pass_rate`, …)
  lose only the credential-slot boost (`RESULT_METRIC`); normal entropy/prose
  checks still run, and real credential fields (`password_hash`, `secret_key`,
  `password`) keep full sensitivity.
- Extended matrix beyond the prototype's `test.ts`/`sample.ts`: the same
  labelled inputs across `.ts/.js/.py/.cs/.ps1/.sh/.json/.yml/.toml/.ini/.env/
  .md/.sql/.xml/.log` and an unknown extension, LF + CRLF + BOM, multi-line and
  same-line mixed benign+real pairs. A second real finding on a mixed line must
  never be hidden by a benign first match.
- Positive controls stay firing: literal `pass = "…"`, quoted JSON
  `{"password":"…"}`, typed literal assignments, dotted/special-char values,
  compound keys (`db_password`, `client_secret`), numeric password values on
  JSON surfaces.

## Out of scope

- JSON pack gate mechanics (TASK-0161), thresholds, new rules, baseline changes.
- Treating data files as code: a value that looks like an expression in
  `.env`/JSON/YAML still counts when it is a literal assignment there.

## Affected files

- src/core/scanner/rules/secret-rules.ts
- src/core/cache/cache.ts (`RULE_SCHEMA_VERSION` 7 -> 8: rule semantics changed)
- tests/security/pack-json.test.ts (shared with TASK-0161), existing scanner rule tests

## Required tests

- Ek B 35-case matrix adapted to Vitest (raw rule expected counts preserved).
- Extension/line-ending matrix above; each benign pattern paired with a similar
  real literal. New test fixtures must produce no findings in the repo's own
  `scan --ci`.
- Existing scanner/pack/readiness suites green.

## Acceptance criteria

- [x] All 35 Ek B cases classify as expected on the raw rule (LF and CRLF).
- [x] Extended extension/BOM/mixed-line matrix passes; no benign exception hides a paired real literal.
- [x] ACKIT005: result metrics not boosted, credential/hash fields still fire on the synthetic hash.
- [x] Full relevant suites pass; counts recorded in Completion notes.

## Test steps

1. Run the new/extended Vitest cases.
2. Run existing secret-rule/scanner contract tests.
3. `node dist/cli/index.js scan --ci` on the repo after adding fixtures.

## Risks

- Over-broad exceptions could hide real credentials; mitigated by paired
  positive controls per exception and by keeping exceptions keyed to exact
  shapes (tally needs label+unit, metric list is exact keys).
- Exports: `CREDENTIAL_FIELD_END`/`GENERIC_ASSIGNMENT` are internal rule
  helpers re-used by the pack gate; keep their contract explicit.

## Rollback plan

Focused commit revert (rule + tests only).

## Completion notes

Completed 2026-12-26.

- ACKIT003: quoted keys, `==`/`=>` exclusion, anchored typed tails with unions,
  complete-call classification, tally guard (label+unit, unquoted only; prefix
  text such as timestamps allowed), negated-member guard, and a ternary-label
  guard (`? "pass" : "warning"` is not a quoted key — found by repo scan on
  `extensions/vscode/src/extension.ts:54,247`, fixed in the classifier, no
  suppression added). ACKIT005 result-metric boost removed for exact keys.
- Cache: `RULE_SCHEMA_VERSION` bumped 7 -> 8 per the documented policy in
  `src/core/cache/cache.ts`; without it, warm caches served pre-fix findings
  for unchanged files (reproduced locally, then verified recomputed).
- Evidence: Ek B 35/35 raw cases (LF+CRLF), 15-extension + BOM matrix, paired
  benign/real controls in `tests/security/pack-json.test.ts` (54 tests);
  `tests/security/secrets` 11 pass; cache tests 5 pass; final repo `scan --ci`
  exit 0 with the baseline 7 LOW findings only (1010 files scanned).
- Known limits (unchanged, not claimed fixed): credential keys wrapped in
  arrays/objects on JSON surfaces, and suffix compounds such as
  `password_hash` for ACKIT003 (ACKIT005 entropy still covers hash fields).

Dependencies: TASK-0161
