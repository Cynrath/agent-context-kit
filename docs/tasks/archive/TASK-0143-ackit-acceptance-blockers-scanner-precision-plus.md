---
id: "TASK-0143"
title: "ACKit acceptance blockers scanner precision plus prod dependency closure"
status: completed
schemaVersion: 2
dependencies: []
createdAt: "2026-12-04"
completedAt: 2026-12-04
---

## Purpose

Close the two release blockers found on consumer acceptance of candidate `bcef4a9` (tarball `cynrath-agent-context-kit-0.5.5.tgz`, SHA256 `0B2AE5442B16CD943E0D6D10275ADB968B15DCD77B277DA9EC03813F387B9B75`): (A) scanner context-sensitive precision/recall regressions in ACKIT003/ACKIT005, (B) production dependency closure with 3 advisories / deprecated chain via exceljs 4.4.0 + pptxgenjs 4.0.1/image-size 1.2.1. Record single old-candidate GIO Marsini baseline (1284 files, active 25 ACKIT003 + 65 ACKIT005 + 7 ACKIT040 = 97, suppressed 29, audit 29, diagnostics 59) and verify fix on same snapshot with new consumer pack. No new branch, no push/merge/publish.

Reference HEAD verified `bcef4a9` on `feat/unified-local-toolkit` (origin in sync, worktree clean per `git status -sb`). TASK-0142 stays archived (do not mutate); TASK-0141 stays blocked; TASK-0137/0139 pending acceptance gates are not rewritten.

## Scope

- `src/core/scanner/rules/secret-rules.ts`: ACKIT003 structured code-vs-data classifier (replace blanket `.`/`(`/`[` + prefix filter), multi-match per line, escape/whitespace-aware quoted groups, alnum-lookaround key boundaries (keeps bare `user`/`username` excluded, enables `db_password` etc); ACKIT005 credential-slot boost + structured non-credential suppression (GUID/SHA exact, digest label, markdown link target, generic file-path dirs, data-key proximity) without blanket hex/base64 allowlist; preserve ACKIT001/002/004, ReDoS safety, bounded scan, redaction, offsets/UTF-16, multiline, BOM/CRLF, cache invalidation (bump RULE_SCHEMA_VERSION).
- Tests: extend `tests/security/secrets/secrets.test.ts` + `tests/unit/scanner/suppression-precision.test.ts` (or new focused matrix file) with parametric positive/negative matrix across Markdown, C#, JS/TS, Python, PHP, shell, PowerShell, JSON/YAML/TOML/INI/.env using only synthetic secrets; keep existing tests unweakened.
- Docs: `docs/reference/rules.md` precision notes if behavior contract changes; `docs/evidence/TASK-0143*` redacted counts only.
- Dependencies: verify `package.json`/`packages/local-tools/package.json`/`pnpm-lock.yaml`/`scripts/vendor-workspaces.mjs` closure; `npm view` registry truth for image-size/exceljs/pptxgenjs/uuid; `packages/local-tools/src/documents/xlsx.ts` + `pptx.ts` usage surface; rank upstream-stable > maintained-compatible > explicit blocker. Apply only truly compatible, license/provenance-verified minimal fix; if none, report concrete technical blocker without fake patch. Prohibited: `npm audit fix --force`, major overrides, consumer node_modules patch, advisory disable, lockfile manipulation, devDependency hiding, shady fork/prerelease, blind SheetJS pick, needless PptxGenJS rewrite.

## Out of scope

- No new branch, push, merge, publish, tag, release, PR, CI dispatch, deployment.
- No GIO Marsini source or suppression comment mutation (read-only validation).
- No TASK-0142/0137/0139/0141 record rewrites; no completed source work repetition.
- No Desktop/MCP/Office/VS Code/updater/Pages/Docs7 work beyond consumer regression check.
- No global npm, VS Code install, Desktop state/vault, tunnel changes.
- No real customer secrets in fixtures; no count-zeroing ignores; no mass unused-marker cleanup.

## Dependencies

- None (standalone acceptance-blocker fix; independent of blocked TASK-0141).

## Affected files / expected areas

- `src/core/scanner/rules/secret-rules.ts`
- `src/core/cache/cache.ts` (schema bump if semantics change)
- `tests/security/secrets/secrets.test.ts`, `tests/unit/scanner/suppression-precision.test.ts` (plus new matrix file if needed)
- `docs/reference/rules.md` (only if contract wording changes)
- `package.json`, `packages/local-tools/package.json`, `pnpm-lock.yaml`, `packages/local-tools/THIRD-PARTY-NOTICES.md`, `scripts/vendor-workspaces.mjs` (only if safe dep fix lands)
- `packages/local-tools/src/documents/xlsx.ts`, `pptx.ts` (only if engine migration proven necessary — default untouched)
- `docs/evidence/TASK-0143*`, `docs/tasks/active/TASK-0143*`
- Disposable dirs only: `<disposable-temp>/ackit-accept-bcef4a9-20261204-175123/consumer`, `<disposable-temp>/ackit-baseline-bcef4a9-20261204`, new disposable pack/consumer dirs.

## Acceptance criteria

- [x] AC-001 Scanner general-user precision/recall proven by parametric tests (no GIO-specific allowlists, ambiguous stays advisory/fires).
- [x] AC-002 Suppression/parser/readiness/SARIF/CI/baseline/cache parity preserved; existing tests unweakened.
- [x] AC-003 Prod closure verified via disposable `npm pack` + isolated install: `npm explain`/`ls`/`audit --omit=dev --json` show advisories removed or explicit named blocker; no new vulns; no hidden warnings.
- [x] AC-004 Same-snapshot GIO scan before/after with active/suppressed/audit/diagnostics + rule histogram, credential recall, FP samples, cache warm/cold parity; readiness + VS Code consumer regression noted (no fake Office/GUI claims).
- [x] AC-005 Full required gate once on final tree; evidence recorded; `git diff --check` + `status -sb` clean except intended files.

## Test steps

1. Single old-candidate same-snapshot redacted baseline already captured (see Completion notes).
2. Apply source + dep changes batched; run only scanner/suppression/readiness/reporter/VS Code/document focused suites during iteration.
3. Consolidate lint/format/typecheck/schema-drift + affected tests once on final tree (single full gate, no repeat, no weakening, no timeout masking).
4. `npm pack --pack-destination <new disposable dir>` once; SHA256; disposable install; `npm explain`/`ls`/`audit --omit=dev --json` + install log.
5. Same-snapshot new-consumer GIO scan; before/after + cache parity; readiness/VS Code regression.
6. XLSX/PPTX editability/styles/formulas/roundtrip/malformed-bounds/import-export only if engines touched; Office open stays pending unless user-gated.

## Security considerations

- Synthetic fixtures only; redaction downstream preserved; no secret/absolute-path leakage in evidence/logs.
- ReDoS-flat patterns, bounded per-line scan, resource limits, parser guards preserved.
- Suppression stays auditable (exact IDs + reason, same/next-line, real comment only, ACKIT099 non-suppressible).
- No network/telemetry in product; no audit-disable/hide; no consumer node_modules patch.

## Risks

- Over-tightening drops recall → mitigated by positive controls per format + credential-slot boost.
- Over-broadening adds FPs → mitigated by negative fixtures + histogram review.
- Dep swap breaks Office compat/offline/closure → mitigated by usage-surface + import/export/roundtrip tests; fallback is explicit blocker, not forced migration.
- Windows file-locking flake under parallel load → capture full log to file, retry once, use `maxRetries` precedent only in test teardown.

## Rollback plan

Focused `git revert` of TASK-0143 commits (newest-first); disposable pack/consumer/baseline dirs deleted; no user state touched; GIO untouched.

## Completion notes

- Baseline (single run, old candidate consumer CLI `0.5.5` on `<gio-marsini-checkout>`, 2026-12-04): `filesScanned 1284`, `totalFindings 155`, active `ACKIT003:act 25 + ACKIT005:act 65 + ACKIT040:act 7 = 97`, suppressed `27 + 2 = 29`, audit `ACKIT099:act 29`, diagnostics `58× SCAN-SUPPRESSION-UNUSED + 1× SCAN-BINARY-SKIPPED = 59`, readiness `98/100` (Security 90, only READINESS-SEC-SECRET-001). JSON: `<disposable-temp>/ackit-baseline-bcef4a9-20261204/gio-baseline.json` (disposable, not committed). Matches acceptance prompt except 58 vs 57 unused (1 drift, recorded honestly).
- Consumer closure pre-fix (read-only): prod 302, `exceljs 4.4.0 → uuid 8.3.2`, `pptxgenjs 4.0.1 → image-size 1.2.1`, audit 5 nodes / 3 GHSA (image-size 2× high in range, uuid 1× moderate in range), `fixAvailable:false` (range walls `^1.2.1` vs `>2.0.2`, `^8.3.0` vs `≥11.1.1`); registry confirms `image-size 2.0.3+` and `uuid 11.1.1+` exist but unreachable; `exceljs latest-stable 4.4.0 (2023-10-19)`, `pptxgenjs latest 4.0.1`, no safe upstream stable today.
- Implementation (lead-integrated, 2 read-only subagents): `secret-rules.ts` structured ACKIT003 classifier (multi-match, escape/space-aware quotes, alnum boundaries, code-vs-data), ACKIT005 credential-slot boost + structured non-credential suppression (GUID/SHA exact, digest label, markdown link, generic paths, data keys); `RULE_SCHEMA_VERSION 5 → 6`; `docs/reference/rules.md` contract notes; new `tests/security/secrets/acceptance-matrix.test.ts` (10 parametric cases, synthetic only); `docs/evidence/TASK-0143-acceptance-blockers-summary.md` (redacted).
- Full gate: `pnpm test` 192 files, 1357 passed, 4 skipped, 0 failed (496.85 s, log `<disposable-temp>/ackit-fullgate-TASK-0143.log`); focused re-verify after comment/docs hygiene 68 passed; `lint`/`format:check`/`typecheck`/`build`/`gen:schemas` clean, `smoke:cli` + `smoke:package` PASS, `doctor` + `task doctor` PASS, `scan --ci` exit 0 (readiness 98/100, Security 100/100, only pre-existing ADR-0015 HIGH), `git diff --check` clean.
- New pack (single): `<disposable-temp>/ackit-pack-TASK-0143-20261204/cynrath-agent-context-kit-0.5.5.tgz`, SHA256 `7CCCC87595344370E06C4FBBA55CB2371BDA47CE1E3AD773419564A4B5956F35`; disposable consumer `<disposable-temp>/ackit-consumer-TASK-0143-20261204`, CLI `0.5.5`, `desktop --help` OK.
- After (same GIO snapshot, new consumer): `filesScanned 1284`, `totalFindings 133`, active `38 + 24 + 7 = 69`, suppressed `32`, audit `32`, diagnostics `54 + 1 = 55`, readiness `98/100`; warm/cold byte-identical (`98975` bytes). Details in evidence file (redacted, no secrets).
- Dependency blocker stands: audit `moderate 2, high 3, total 5`, `fixAvailable:false`; `image-size 1.2.1` in `0.6.3-2.0.2`, `uuid 8.3.2` in `<11.1.1`; range walls `^1.2.1` vs `>2.0.2`, `^8.3.0` vs `≥11.1.1`; no safe upstream stable (`exceljs 4.4.0`, `pptxgenjs 4.0.1`); reachability reduced (`uuidv4` only, no `addImage`) but installed closure still fails audit. No dep change, no fake patch.
- Remaining: prod dep advisory blocker (upstream watch), Office/GUI real opens pending user-gated (not claimed). No push/merge/publish; work stops here per scope.
