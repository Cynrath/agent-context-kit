---
id: "TASK-0161"
title: "Fix pack ACKIT003 false positives on JSON-escaped CRLF content"
status: completed
schemaVersion: 2
dependencies:
  []
createdAt: "2026-12-23"
completedAt: "2026-12-26"
---


## Purpose

ACKit 0.6.0/0.6.1 `ackit scan --ci` fails with `readiness-error` (exit 3) on
repositories whose packed files contain credential-keyword code shapes that
the raw scanner correctly classifies as code (ACKIT003 guards). The pack
final secret gate evaluates JSON-escaped aggregate output, where `\n` (and
`\r\n` for CRLF files) escape sequences become 2-4 literal backslash chars
inside a single JSON line. Those literal chars are non-whitespace, so the
ACKIT003 unquoted-value capture runs past the intended value end and defeats
the TS-type-annotation and code-reference guards, producing false positives
that fail readiness closed. CRLF is an aggravator (more literal chars merge
short tokens across the 6-char capture threshold), not the sole trigger: on
HEAD `af4b080`, LF-multiline sources throw too (re-verified 2026-12-26). The
converse also holds — the escaped gate under-fires on real secrets: a quoted
literal (`password: "hunter2..."`) that the raw rule catches (1 draft) returns
0 drafts on the JSON surface because `\"` breaks the quoted-value capture.
The gate is therefore both over- and under-firing; dropping or weakening the
JSON gate would entrench the miss. Fix the gate so readiness succeeds while
preserving (and on JSON surfaces restoring) fail-closed behavior for real
secret shapes.

Repro (verified 2026-12-23 in ackit-spec-kit-bridge @ 588f1d7; re-verified
2026-12-26 on HEAD `af4b080` with temp fixtures):

- ACKit 0.6.1 `ackit scan --ci` -> exit 3, `readiness-error`; ACKit 0.5.5 -> exit 0, readiness 95.
- SDK trace: assessRepositoryReadiness -> buildContextPack ->
  assertNoSecretShapes throws `secret-shaped value reached pack output (ACKIT003)`.
- Packs throw for `pass: boolean;` followed by more content, member assignment
  `gate.pass = false;`, and for CRLF transcripts where a short token after
  `pass:` merges with the literal `\r\n` escape across the 6-char threshold
  (the LF variant of that transcript shape does not throw). The earlier
  "the same files with LF endings pass" wording was fixture-specific
  (snippet-at-EOF shapes): LF-multiline sources throw on the JSON gate too.
  Raw per-file ACKIT003 evaluation: 0 drafts in all cases.
- False-negative check (2026-12-26): raw rule on `password: "hunter2secretvalue"`
  = 1 draft; the same content inside `JSON.stringify(...)` output = 0 drafts.
- Inline `ackit-ignore` and policy suppressions do NOT affect the pack gate
  (verified in iso copy; suppressions apply in the scanner pipeline only).
- Bridge-side workarounds shipped in TASK-0016 there (gate field rename,
  gitignore-layer exclusion of transcripts); this task owns the upstream fix.

## Scope

- `src/core/context/pack.ts`: final secret gate must not false-positive on
  JSON-escaped content (LF and CRLF) and must not miss quoted literals on
  JSON surfaces. Preferred direction: evaluate the gate over
  unescaped scrubbed contents (per-file/section bodies joined with real
  newlines) and over structural JSON without embedded contents, instead of the
  aggregate escaped JSON string. Keep fail-closed behavior for real shapes
  (ACKIT001/002/003/004) including post-scrub content.
- Apply the same normalization/gating strategy to the other JSON-emitting
  `assertNoSecretShapes` callers in the same class (verified 2026-12-26):
  verification bundle JSON surface (src/core/verification/bundle.ts embeds
  task body/diff escaped) and checkpoint handoff JSON surface plus its
  import gate over escaped file content (src/core/checkpoint/handoff.ts).
  Reviewed, no change expected: checkpoint resume renders markdown with real
  newlines only (src/core/checkpoint/resume.ts) and the intent CLI gates a
  plain error message, not a JSON-escaped aggregate
  (src/cli/commands/intent.ts). Record the reviewed-no-change classification
  in Completion notes; revisit only if a regression test shows a finding.
- Consider honoring config `scan.exclude` user globs in pack collection
  (collectScanTargets call in pack.ts currently receives limits only, so
  user excludes do not apply to pack while scanner findings honor them).
  Secondary item: must not block the final-gate fix above.
- Extended 2026-12-26: raw ACKIT003/ACKIT005 precision changes are tracked in
  TASK-0166 (this task owns the JSON gate that reuses those rules);
  `scan.exclude` consistency also covers `analyzeOptimize` file discovery and
  its internal pack call (CLI passes config), while independently assembled
  context sections keep their own inputs (documented boundary, secret gate
  still applies to emitted output). `buildInstructionGraph` has no
  `userExcludeGlobs` option today; docs must not claim otherwise.
- Regression tests: CRLF and LF-multiline fixture files with `pass:`-shaped
  code + PASS banner transcript must pack and readiness-scan clean; a real
  credential-shaped fixture must still be excluded/thrown as before, and a
  quoted literal forced onto an emitted JSON surface must still throw
  (positive control for the false-negative side).

## Out of scope

- Changing ACKIT003 raw scanner semantics for files on disk (guards are correct there).
- Bridge repo workarounds removal (separate bridge task decides cleanup timing).

## Affected files

- src/core/context/pack.ts (assertNoSecretShapes, buildContextPack collection + final gate)
- src/core/checkpoint/handoff.ts (JSON surface + import gate), src/core/verification/bundle.ts (JSON surface); src/core/checkpoint/resume.ts and src/cli/commands/intent.ts reviewed-no-change (see Scope)
- Pack/readiness contract tests (tests/**/pack*, tests/**/readiness* — locate existing)

## Required tests

- New regression tests above (CRLF + LF-multiline variants, quoted-secret positive control on an emitted JSON surface).
- Existing pack/readiness/scan test suites green; full `pnpm test` per repo policy.

## Acceptance criteria

- [x] CRLF and LF-multiline fixture repos with credential-keyword code shapes (`pass: boolean;` followed by more content, member assignment `gate.pass = false;`, `{ pass: false }`) pack without ACKIT003 throw; `ackit scan --ci` computes readiness. (LF-multiline throws on HEAD `af4b080` — verified 2026-12-26; CRLF is an aggravator, not the sole trigger.)
- [x] Real secret-shaped content still excluded at G2 and still throws at final gate when forced into emitted output (fail-closed preserved) — including a quoted literal (`password: "..."`) reaching an emitted JSON surface, which the current escaped gate misses (0 drafts).
- [x] scan.exclude honored by pack collection (or explicitly documented as unsupported with test).
- [x] scan.exclude honored by CLI pack, MCP pack, readiness pack and optimize discovery; independent context-section boundary documented.
- [x] Full relevant test suites pass; counts recorded in Completion notes.

## Test steps

1. Fixtures: temp repos with CRLF and LF-multiline `gate.ts`-shaped sources (`pass: boolean;` followed by more content, `{ pass: false }`, member assignment `gate.pass = false;`) + CRLF PASS-banner transcript; run buildContextPack + assessRepositoryReadiness via SDK or `ackit scan --ci`.
2. Positive controls: fixture with quoted credential assignment reaching emitted output must still fail closed — at G2 exclusion for files, and at the final gate for a quoted literal forced onto an emitted JSON surface (current escaped gate returns 0 drafts there).
3. pnpm test (repo-required gates).

## Risks

- Normalizing escapes before evaluation could miss shapes spanning literal escape sequences in source text; mitigate by gating unescaped contents structurally (preferred) rather than string surgery on aggregate JSON.
- Changing gate semantics affects the handoff/bundle JSON surfaces (resume/intent reviewed-no-change); keep the public assertNoSecretShapes contract explicit and tested per caller.

## Rollback plan

Focused commit revert.

## Completion notes

Completed 2026-12-26 (local working tree, no commit/push/publish).

- Implemented `assertNoJsonSecretShapes` in `src/core/context/pack.ts` (validates
  JSON, scans decoded string/number tokens, preserves direct key/value adjacency
  incl. duplicate and `\uXXXX`-escaped keys, other rule families on raw JSON;
  invalid JSON fails closed). `buildContextPack`, checkpoint handoff export/import
  and verification bundle JSON use it; Markdown remains plain-text gated.
  `checkpoint/resume.ts` and intent error path reviewed — plain text, unchanged.
- `BuildPackOptions.userExcludeGlobs` wired through CLI pack, readiness
  orchestration, MCP `buildProjectPack`, and `analyzeOptimize` (TASK-0166 scope
  note). Independent context sections keep their own inputs (documented in
  `docs/reference/config.md`); the emitted-output secret gate still applies.
- Evidence: `tests/security/pack-json.test.ts` 54 tests pass (LF+CRLF pack
  inclusion/exclusion, quoted/duplicate/escaped keys, all four secret families
  without value leakage); context/pack/secrets/handoff/skills suites 80 pass;
  contract suite 240/240; full suite 212 files / 1583 passed, 2 unrelated
  Windows temp-cleanup flakes (rerun isolated 25/25 pass), 4 skipped.
- Pack timing on this repo (built CLI, JSON format, 3 runs): 3707 / 4107 / 3891 ms
  (median 3891 ms; includes full discovery+readiness-free pack, no speed claim).
- Final repo scan: 1010 files, 7 active LOW (identical set to baseline), readiness
  98/100, `scan --ci` exit 0.

- Sonradan (2026-12-26, kullanici yetkisiyle): yerel commitler 2cc37bb (docs/tasks+ADR), 10bb9be (scanner/context), f15ac82 (skills), 7e18aec (docs/version); pnpm test:unit 85 dosya/733 test gecti. Push/PR/tag/publish yapilmadi.
