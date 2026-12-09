# TASK-0133 real boot + rollback acceptance (2026-12-09, final tree)

HEAD: `538977c` + working tree (this round's Node22/PDF fixes touch no
updater paths — `git diff --stat` shows only `webview-approval.ts`,
`pdf.ts`, their tests, and task/evidence docs).

## Automated acceptance (isolated state, real processes)

- `pnpm vitest run tests/integration/desktop/product-update-boot.test.ts
  tests/unit/desktop/product-update-panel.test.ts` → **11/11 PASS**
  (boot 2/2: A→B→A with real detached residents + failed-B rollback;
  panel 9/9: green-check stages exact SHA via `stageDevelopment`, red-check
  refuses without staging). Fixture payloads only; isolated `%TEMP%`
  state dirs; no live user state, tunnel, or approvals touched.

## Prior linked proof (unchanged code)

- Materializer unit matrix 7/7 + heavy manual closure (37011 files /
  267 packages / ~193MB) + exact-head CI 11/11 green on `dbc79a1`:
  `docs/evidence/TASK-0133-boot.md`. AC-001 linkage: materializer sources
  byte-identical since that proof.

## Live user acceptance checklist (single, short — user-gated, not repeated)

1. Settings → product channel shows the staged development SHA == the
   exact green CI head; Apply stays disabled otherwise.
2. Apply → supervisor reports new resident healthy → pointer commits;
   previous-good slot retained.
3. Simulate failed-B (or observe a real failed candidate): failed child is
   stopped, previous-good resident keeps serving, pointer restored.
4. No production update is performed by this checklist; master/tag/publish
   need separate explicit authorization.
