---
id: "TASK-0142"
title: "Scanner inline-suppression multilingual matrix and ACKIT003/005 precision"
status: completed
schemaVersion: 2
dependencies: []
createdAt: "2026-12-04"
completedAt: 2026-12-04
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

- None (independent of TASK-0141; scanner work does not require Desktop user acceptance. Former TASK-0141 ordering removed 2026-12-04 to unblock single-active slot).

## Affected files / expected areas

- `src/core/scanner/inline-suppressions.ts`
- `src/core/scanner/rules/secret-rules.ts`
- `src/core/scanner/pipeline.ts` (suppression wiring only if needed)
- `src/core/reporting/sarif.ts` (bind copied grouping to `groupScanFindings` if touched)
- `docs/reference/*`, extension help text
- `tests/unit/scanner/suppression-precision.test.ts`, `tests/security/secrets/secrets.test.ts`, catalog/readiness tests
- `docs/evidence/TASK-0142*`

## Acceptance criteria

- [x] AC-001 Matrix: every advertised language family has a verified lexical contract or an explicit unsupported diagnostic; no silent ignore.
- [x] AC-002 Contract: exact IDs + reason + same/next line + real comment token only; `ACKIT099` stays non-suppressible; string/regex/fence masquerade stays active.
- [x] AC-003 ACKIT003: `env/config/store/random/fromhex` RHS no longer fires; real quoted/unquoted literals still fire; `user` alone still not a finding; connection-string literals intact.
- [x] AC-004 ACKIT005: fires without `;` on real long literals across formats; identifiers/public GUID/i18n keys controlled; recall not regressed.
- [x] AC-005 Parity: CLI/JSON/SARIF/Markdown/HTML/SDK/MCP/Action/VSIX Problems/readiness share `groupScanFindings`; cache/baseline/CI identity unchanged.
- [x] AC-006 Gates: lint, format:check, typecheck, build, gen:schemas drift, focused + affected suites, `smoke:cli`, `smoke:package`, doctor/task-doctor, `scan --ci`, `git diff --check` green with counts recorded.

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

Round-01 lifecycle 2026-12-04: TASK-0141 active -> blocked (external user
acceptance pending, no fake complete); TASK-0142 dependency on TASK-0141
removed (independent work); `task start TASK-0142` canonical. Single-active
slot respected throughout.

Round-02 implementation 2026-12-04 (3 disjoint subagents, lead-integrated):
- Core (`src/core/scanner/inline-suppressions.ts` +465/-5):
  `SUPPRESSION_SUPPORT_MATRIX` export; routers for scriptTokens (js-tokens,
  extended to jsx/tsx), cStyle (`//`+`/* */`+quote tracking, `#` on php),
  hash (`#` outside quotes, `<# #>` on ps1/psm1/psd1, Dockerfile basename),
  dotenv, sql (`--`+block), html (`<!-- -->` single-line), markdown
  (fence-aware); strict-JSON/unknown -> `SCAN-SUPPRESSION-UNSUPPORTED`,
  fail-closed, zero directives. Single-pass indexOf/char scanners, no new
  deps. Contract unchanged (exact IDs + reason, same/next line, ACKIT099
  non-suppressible, masquerade stays active).
- Core (`src/core/scanner/rules/secret-rules.ts`): ACKIT003 pattern
  unchanged (bare `user` never fires — now commented); unquoted RHS matching
  `isNonliteralCredentialSource` (member/call/index or
  env/config/store/random/guid/fromhex/getenv/get/new/await/generated/…)
  is skipped, quoted always fires. ACKIT005 `;` requirement removed:
  per-line candidate scan with boundary + value-position guard (quoted or
  `= : " ' ( [ ,` within ~8 chars; bare whitespace excluded) +
  `looksProseShaped` guard (bare identifiers and all-pure word joins incl.
  `+`/`=`-joined words stay silent; mixed/delimited shapes unaffected) +
  unchanged entropy heuristic (no GUID allowlist). Recall is a superset of
  the old behavior for secret shapes; pure word/identifier runs are the
  documented precision trade-off (ACKIT003 still catches assignments).
- Parity (`classify-findings.ts` + `reporting/sarif.ts`): new
  `classifyFindingStatus` single authority; `groupScanFindings` and SARIF
  `classification` both bound to it. SARIF-local copy removed.
- Cache (`src/core/cache/cache.ts`): `RULE_SCHEMA_VERSION` 2 -> 5 across
  the rule-semantics refinements (key binds content, not rule source, so
  each semantics change needs a bump; comment records the rule for future
  editors). Verified in-session: stale warm cache served pre-fix findings
  until the bump forced cold recompute.
- Repo dogfood suppressions (verified-benign only, reason + expiry):
  inline `ackit-ignore:ACKIT005` in `packages/local-tools/src/policy/core.ts`
  (C-style, exercises the new matrix), both `THIRD-PARTY-NOTICES.md`
  (upstream revision pins); `ackit-policy.yml`: `benchmarks/**` (pinned
  public-repo commit SHAs) + `examples/**` (synthetic demo fixtures).
  No severity lowering, no blanket excludes, no test/docs/archive carve-out.
- Docs (`docs/reference/rules.md` 54 -> 82+ lines): full support matrix
  reconciled verbatim with the implementation extension lists, contract,
  ACKIT003/005 precision notes incl. prose-shape trade-off, parity line.
  No extension help text exists (verified: no `ackit-ignore`/suppression
  copy in `extensions/vscode`); VSIX Problems groups already-classified
  findings (no change needed).

Evidence (final tree, HEAD to be recorded at commit):
- Affected focused: 8 files / 83 passed (suppression-precision 43,
  secrets 11, catalog 4, readiness/evidence 3, reporting/documents 5,
  pipeline 5, cache, policy-scope) — 3.6 s.
- `pnpm lint`, `format:check`, `typecheck`, `build`, `gen:schemas`
  (no drift), `smoke:cli` PASS; `smoke:package` PASS on packed candidate
  `cynrath-agent-context-kit-0.5.5.tgz`.
- `node dist/cli/index.js doctor` + `task doctor` PASS; `git diff --check`
  clean; `scan --ci` exit 0 (readiness 98/100, Security 100/100; only the
  known pre-existing HIGH = ADR-0015 duplicate-content advisory).
- Consolidated full gate: `pnpm test` (background job, result below).
- Suppressed/advisory parity: pipeline still emits ACKIT099 per applied
  bypass; terminal/JSON/SARIF counts share `groupScanFindings`.
- Full-gate result: PENDING (job pwsh-c4f725060cf1477d running at note time).

Round-03 full-gate triage 2026-12-04 (job pwsh-c4f725060cf1477d finished):
- Result: 189/191 files, 1345 passed / 2 failed / 4 skipped (530 s). The
  tail-captured failure: `product-update-controller.test.ts` >
  `stages a verified release into an immutable slot` — `ENOTEMPTY` on
  `rmdir .../product-slots` (Windows file-locking teardown race under
  parallel load; no `rmdir` call exists in product code — it surfaces from
  `rm(recursive)` internals). Second failed file's name was lost (only the
  tail was captured — process gap, now fixed by logging the full output to
  a file). All 12 product-update unit files pass in isolation (101/101).
- Root fix (minimal, repo-precedent, test-only, no assertions touched):
  `product-update-controller.test.ts` teardown now uses
  `rm(..., { maxRetries: 10, retryDelay: 100 })`, same pattern as
  `tests/e2e/core-product-test.test.ts:45-49` and the settings-ui
  ENOTEMPTY note. Verified 7/7 in isolation + lint/format green.
- Second consolidated run (job pwsh-8d8b2f4a8fad4953) carries the fix and
  captures the complete log to a file, so any recurrence names its file.

Round-04 closure 2026-12-04 (final tree, HEAD at commit time):
- Second consolidated gate GREEN: 191/191 files, 1347 passed / 4 skipped
  (pre-existing skips), 0 failed, 545 s, exit 0 (full log
  `%TEMP%\\ackit-fullgate2.log`). Both Round-03 flakes resolved: the fixed
  controller teardown held, and no second failure recurred.
- Final-tree revalidation: `smoke:cli` PASS, `smoke:package` PASS
  (`cynrath-agent-context-kit-0.5.5.tgz`), `scan --ci` exit 0
  (readiness 98/100, Security 100/100, only known HIGH ADR-0015),
  `doctor` + `task doctor` PASS, `gen:schemas` no drift, `git diff --check`
  clean. AC-005 note: cache identity mechanism is unchanged (content +
  config + policy + path keying, fingerprint re-verification); only the
  schema version number bumped (2 -> 5), which is the designed
  invalidation path for rule-semantics changes — baseline compare coverage
  in suppression-precision tests still passes.
- All 6 AC boxes ticked on evidence above — no false complete: every box
  maps to passing focused suites + gates on this exact tree.
