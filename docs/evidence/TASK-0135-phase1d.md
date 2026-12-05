# TASK-0135 Phase 1d evidence (local, redacted)

Date: 2026-12-03. HEAD: working tree on `feat/unified-local-toolkit`
(parent `463c0ce`). Windows x64. Isolated fixtures only; no live user
grants mutated.

## Change (native timed/session read choices, end to end)

- `packages/local-tools/src/policy/core.ts` `authorize()`: read consent
  offers `deny/once/session/15m/1h/24h`. `session` sets the memory-only
  session flag; `15m/1h/24h` sets the memory-only UNTIL timestamp bounded
  by `MAX_AUTO_READ_GRANT_MS` (24 h). Both are set only after the verified
  broker decision, revalidated every operation by `readGrantKind`, and die
  with the session/restart. Forged choices deny. Audit keeps the existing
  detail strings (`explicit session read grant` /
  `explicit expiring session read grant`); manual `once` stays unlabeled.
- Contract: `ApprovalChoice` (TS) + broker `ALLOWED_CHOICES` + legacy
  bridge allowlist/cap (5 → 9) + C# labels/extra-row/validation.
- Localization: catalog TR/EN/DE for `Oturum boyunca`, `15 dakika`,
  `1 saat` (`24 saat` already translated); `Ctrl+Alt+Enter` still
  `once`-only; single popup/chime untouched; command choices unchanged.

## Tests

- `tests/unit/local-tools/policy-core.test.ts`: 14/14 (2 new: native
  session grant without re-prompt + write out-of-scope; native 1h grant
  bounded + forged-choice deny + audit detail).
- `tests/unit/desktop/broker.test.ts`: 7/7 (new: timed-choice decide
  passes nonce validation, forged `always` refused).
- C# `Approval --validate` on the rebuilt helper with all six read
  choices: `validated`, exit 0.
- Full `tests/unit/desktop` + `tests/unit/local-tools`: 43 files,
  404 passed / 2 pre-existing skips. `pnpm typecheck` + `pnpm build`:
  clean. Biome on touched files: clean.
- The one `native-approval` failure seen mid-slice was the missing
  prepared helper (no `dist/native` exe in this checkout); after
  `prepare-native` (which also proves the edited C# compiles) the file is
  green.

## Remaining (not claimed)

- Phase 2 panel CRUD additions beyond the existing rules management and
  Phase 3 unified audit view stay open under TASK-0135 (AC-003/AC-004).
- No persistent read grant created (reads stay memory-only by design).
- Live user confirmation (single popup/chime/choice walkthrough) stays
  user-gated in the TASK-0126 tour; not performed here.
