# TASK-0149 — Slice 2: per-category panel revoke (evidence)

Date: 2026-12-09 (day precision only). Branch: `feat/unified-local-toolkit`.
Base: slice-1 commit `9723d5b` + this slice working tree.

## Correction to slice-1 evidence (honesty, no history rewrite)

Slice-1 evidence listed `artifacts/release-0.5.5/cynrath-agent-context-kit-0.5.5.tgz`
+ SHA256 as the "kept candidate". That was wrong: those files are the
November published-release artifacts (timestamps 2026-11-17), untouched by
this work. `pnpm run smoke:package` packs into an ephemeral temp dir
(`ackit-pkg-smoke-*`, cleaned by the script itself) and reports only
`package smoke OK — cynrath-agent-context-kit-0.5.5.tgz (v0.5.5)`; it keeps
no candidate tarball in the tree. No separate candidate exists to keep or
delete, and none was committed (repo hygiene forbids packed tarballs).
Smoke PASS is therefore reported without a kept-candidate SHA256. The
release artifacts were never modified.

## What changed (slice 2)

- `DesktopUiState` extended with `fileGrantUntil/Session`, `docGrantUntil/
  Session`, `searchGrantUntil/Session`; out-of-process status returns
  none-shown for all (unchanged semantics).
- Resident memory mirrors per category + `clearGrantMemory(category?)`;
  tunnel failure/cancel/disconnect clear all; `revokeReadGrants` now
  clears only the read category in the store (was: all).
- New controller ops + panel actions: `revoke-grant {category}` (one
  category, immediate for the MCP child) and `revoke-all-grants` (all
  live session grants). Panel snapshot + controller status merge the
  authoritative store per category.
- Panel Overview: `#session-grants` live rows (existing catalog strings
  `Dosya okuma / Dosya yazma / Belge yazma / Arama` + countdown/session
  label) with per-row `İptal`, plus `Tüm oturum izinlerini iptal et`
  button wired to `revoke-all-grants`. Capability checkboxes unchanged
  (tool accessibility only, never auto-approve).
- Tests: `panel-grant` FakeEl gains `firstChild/removeChild`; new test
  renders file-timed + doc-session rows, clicks per-category revoke
  (`revoke-grant/file-write`) and revoke-all, then empty state.

## Tests

- Focused (59/59 PASS): `policy-core` 18, `session-grants` 4,
  `webview-approval` 20, `webview-show` 12, `panel-grant` 5.
- Affected (65/65 PASS): `lifecycle` 25, `tunnel` 10, `broker` 9,
  `settings-ui` (in batch), `documents` 12.
- `pnpm lint` exit 0 (1 pre-existing style warning in session-grants),
  `format:check` exit 0, `typecheck` exit 0, `build` exit 0.
- `scan --ci`: only the pre-existing HIGH `ACKIT003` (lifecycle
  credential-like assignment) remains; no new HIGH. `doctor` PASS,
  `task doctor` PASS, `git diff --check` clean.
- `pnpm run smoke:package`: PASS (ephemeral temp pack, script-cleaned;
  no kept candidate; release artifacts untouched).

## Not claimed

- Real-monitor visual centering PASS and full real-user acceptance remain
  user-gated (same as slice 1).
- No engine refactors; PDF arrow NUL + ChatGPT import/Office visuals stay
  separate open issues.
