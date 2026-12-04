---
id: "TASK-0142"
title: "Scanner inline-suppression multilingual matrix and ACKIT003/005 precision"
status: pending
schemaVersion: 2
dependencies:
  - TASK-0141
createdAt: "2026-12-04"
completedAt: null
---

## Purpose

Close the P0 scanner accuracy gap found read-only on HEAD `511cdd8`: `eligibleComments` only honours `md/mdx`, `.env*`, `js/ts/jsonc`, so `ackit-ignore:` in C#/PS/YAML/JSON/TOML/HTML/SQL and similar files is silently ignored (fail-active, no diagnostic). Tighten ACKIT003 generic-assignment RHS (currently any 6+ non-space token, so `env`/`config`/function-call RHS fires) and ACKIT005 entropy shape (currently requires a trailing `;`, so Python/YAML/JSON never fires and identifier context is unchecked). Single authoritative classification (`classify-findings.ts`) is kept; no new rule family, no engine rewrite.

## Scope

- `src/core/scanner/inline-suppressions.ts`: documented supported-matrix + `SCAN-SUPPRESSION-UNSUPPORTED` diagnostic for covered-syntax-missing extensions; keep exact `ACKIT\d{3}` + reason + same/next-line + `ACKIT099`-nonsuppressible contract; fail-closed on unknown formats.
- `src/core/scanner/rules/secret-rules.ts`: ACKIT003 RHS allowlist (quoted-literal requirement for generic names; `env|config|secret-store|random|guid|fromhex|getsecret` RHS excluded) + negative fixtures; ACKIT005 `;`-optional line-end + identifier-context guard.
- Docs: supported-matrix table in `docs/reference/` + extension help parity.
- Tests: extend `suppression-precision.test.ts`, `secrets.test.ts`, catalog/readiness parity tests.

## Out of scope

- New rule families, full-parser per language, ML/entropy service, cloud calls.
- GIO corpus mutation or copying customer fixtures into the repo.
- Weakening ACKIT001/002/004 strong detections or lowering severity for green gates.
- Blanket `test/docs/archive` exclusions; per-finding narrow `ackit-ignore` with reason stays.

## Dependencies

- TASK-0141 (holds the single-active slot; this task starts only after the slot frees via canonical `task start`).

## Affected files / expected areas

- `src/core/scanner/inline-suppressions.ts`
- `src/core/scanner/rules/secret-rules.ts`
- `src/core/scanner/pipeline.ts` (suppression wiring only if needed)
- `src/core/reporting/sarif.ts` (bind copied grouping to `groupScanFindings` if touched)
- `docs/reference/*`, extension help text
- `tests/unit/scanner/suppression-precision.test.ts`, `tests/security/secrets/secrets.test.ts`, catalog/readiness tests
- `docs/evidence/TASK-0142*`

## Acceptance criteria

- [ ] AC-001 Matrix: every advertised language family has a verified lexical contract or an explicit unsupported diagnostic; no silent ignore.
- [ ] AC-002 Contract: exact IDs + reason + same/next line + real comment token only; `ACKIT099` stays non-suppressible; string/regex/fence masquerade stays active.
- [ ] AC-003 ACKIT003: `env/config/store/random/fromhex` RHS no longer fires; real quoted/unquoted literals still fire; `user` alone still not a finding; connection-string literals intact.
- [ ] AC-004 ACKIT005: fires without `;` on real long literals across formats; identifiers/public GUID/i18n keys controlled; recall not regressed.
- [ ] AC-005 Parity: CLI/JSON/SARIF/Markdown/HTML/SDK/MCP/Action/VSIX Problems/readiness share `groupScanFindings`; cache/baseline/CI identity unchanged.
- [ ] AC-006 Gates: lint, format:check, typecheck, build, gen:schemas drift, focused + affected suites, `smoke:cli`, `smoke:package`, doctor/task-doctor, `scan --ci`, `git diff --check` green with counts recorded.

## Test steps

1. Extend suppression-precision fixtures per language family + negative masquerade cases.
2. Add ACKIT003 nonliteral-RHS negatives + true-literal positives per format.
3. Add ACKIT005 cross-format positives + identifier/GUID negatives.
4. Run focused suites, then affected suites, then the single consolidated full gate.
5. Cold/warm cache + baseline diff check on the same fixture set.

## Security considerations

- No secret values in tests/evidence/logs; redaction stays downstream.
- ReDoS-safe patterns with bounded input; resource limits kept.
- Suppression stays auditable (reason required, audit trail preserved).

## Risks

- Over-tightening drops recall on real literals; mitigated by positive controls per format.
- Over-broadening adds FPs; mitigated by negative fixtures + precision/recall counts.

## Rollback plan

Focused `git revert` of TASK-0142 commits (newest-first); no user state touched.

## Completion notes

Planned 2026-12-04 (task-first, pending — slot held by TASK-0141). No implementation yet.
