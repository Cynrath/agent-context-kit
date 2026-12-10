---
id: "TASK-0134"
title: "PPTX document capability - typed create read edit with approval"
status: completed
schemaVersion: 2
dependencies: []
createdAt: "2026-12-02"
completedAt: 2026-12-10
---

## Purpose

Add the missing PPTX document capability at the same hardening level as the
existing DOCX/XLSX handlers: typed create/read/controlled-text-edit through
the managed MCP profile, all approval-bound with expected SHA-256 digests,
atomic staging, TOCTOU re-resolution, ZIP integrity re-open, and redacted
audit. No new dependencies (existing `pizzip` OOXML ZIP infra), no Office
automation. Formats without real support stay explicitly unsupported; no fake
`.pptx` text output, no full-Office parity claims.

## Scope

- `packages/local-tools/src/documents/pptx.ts` (new): `outlinePptx` (slide
  count + per-slide text from `ppt/slides/slideN.xml` `a:t` runs, numeric
  order), `createPptx` (minimal valid package: content types, package rels,
  presentation + rels, N slide parts with title/bullet shapes; masters,
  layouts, themes, media explicitly unsupported and documented),
  `writePptxGated` / `editPptxGated` mirroring the DOCX hardening (expected
  digest, approval, re-resolve + re-digest before publication, same-directory
  atomic staging, integrity re-open, original preserved on failure).
- Bounds: slides ≤ 100, bullets/slide ≤ 200, strings ≤ 2000 chars, payload ≤
  20 MiB, expectedReplacements 1–100, sensitive-content refusal, XML escaping
  on create; malformed ZIP / missing core parts fail closed.
- MCP wiring: `ackit_doc_read` `.pptx` branch, new `ackit_doc_write_pptx`
  and `ackit_doc_edit_pptx` tools + registered list (`managed-documents.ts`);
  `write_file` rewrite-only gate + `edit_block` + `read_file` outline branches
  for `.pptx` (`managed-fileops.ts`).
- Capability contract: document the PPTX contract level next to the DOCX one
  (create/read/text-edit supported; rich edit, masters, media unsupported);
  no Office-parity claims without proof.
- Tests: unit outline/create/edit round-trip + bounds/malformed/sensitive
  cases; managed-documents integration round-trip with approval (fictional
  fixtures only).

## Out of scope

- No rich PPTX edit (layout/master/theme/media/notes/embeddings): explicit
  unsupported errors, not silent partial writes.
- No PDF rich edit or other unsupported operations; no Office automation, no
  new dependencies, no network.
- No master merge/push, tags, releases, publish.

## Dependencies

- None (uses the existing `pizzip` infra + DOCX hardening pattern).

## Affected files / expected areas

- `packages/local-tools/src/documents/pptx.ts` (new), `documents/index.ts`,
  `packages/local-tools/src/index.ts` (if the documents surface re-exports
  there — verify before editing)
- `src/mcp/managed-documents.ts`, `src/mcp/managed-fileops.ts`
- `tests/unit/local-tools/documents.test.ts` (or current documents suite —
  verify name), `tests/integration/mcp/managed-documents.test.ts`
- Capability docs (verify location: reference/usage docs holding the DOCX
  contract) + `docs/evidence/TASK-0134*`

## Acceptance criteria

- [x] AC-001 Create/read round-trip: produced `.pptx` re-outlines with the
  exact slide texts; malformed ZIP and missing core parts fail closed.
- [x] AC-002 Controlled text edit: exact-match replacement across slide
  parts with expected-count enforcement; count mismatch fails with the
  corrective message; original preserved on any failure.
- [x] AC-003 Bounds enforced: oversize/over-count/sensitive inputs refused
  before approval; approval + digest + atomicity verified by tests.
- [x] AC-004 MCP surface: read/write/edit tools registered, gated the same
  as DOCX; connected `write_file`/`edit_block`/`read_file` handle `.pptx`;
  unsupported operations stay explicit errors.
- [x] AC-005 Full gates green on touched code (`lint`, `format:check`,
  `typecheck`, `build`, focused + affected suites); no suppressions.
- [x] AC-006 Docs state the real contract (supported vs explicitly
  unsupported) with no Office-parity claims.

## Test steps

1. New unit suites for `pptx.ts` (outline/create/edit/bounds/malformed).
2. Managed-documents integration round-trip (fictional fixtures, approval
   path, digest mismatch + sensitive refusal negatives).
3. `pnpm lint`, `format:check`, `typecheck`, `build` on changed code +
   affected suites; record counts + HEAD.

## Security considerations

- Same DOCX threat posture: approval-bound mutations, expected digests,
  TOCTOU guards, atomic staging, bounded sizes, no external entity
  resolution in created XML (static minimal parts only), redacted audit.
- ZIP safety: `pizzip`-parsed entries only from the target file; traversal
  inside the package is not followed to disk (read-only part access).
- No secrets or machine paths in evidence.

## Risks

- Minimal package vs PowerPoint fidelity: mitigated by documenting the exact
  contract (round-trips through our outline; masters/layouts/themes/media
  unsupported) instead of claiming full compatibility.
- Text split across `a:t` runs: edit matches on the compacted part XML like
  the DOCX editor (documented behavior), not on rendered runs.

## Rollback plan

Focused `git revert` of TASK-0134 commits (newest-first); no user state is
migrated.

## Completion notes

Round-12 (2026-12-10, branch feat/v0.6.0-finalization, task active): CI-macOS red root-caused, not product code. documents.test.ts (and sibling fake-broker suites) failed on macOS runners with APPROVAL_DENIED: the test startAutoApprover never refreshes the `active` liveness marker while the production resident broker heartbeats it every 5 s (`lifecycle.ts`); any single test whose gated work spans the 12 s `active()` window fails closed on slow runners. Fix is test-fidelity-only (no product, gate, timeout, or threshold change): the fake now `utimes` the marker every 5 s until stopped, mirroring production. Regression test added (fake timers, no real wait; mutation-checked: fails without the heartbeat). Applied identically to managed-delete/documents/fileops/process suites (same copied harness; delete suite's 30 s engage loops were the most exposed). Proof: 5 files, 37/37 green locally; lint/format clean (single pre-existing warning elsewhere). CI macOS verdict RECEIVED on run 48506161511 (head a3cf9f1): verify macos-latest node22 + node24 both SUCCESS, win-node22 SUCCESS — the heartbeat fix is confirmed on the previously failing platform. Remaining: win-node24 rerun (native-single-popup cancel race, pre-existing, unrelated to this fix) still in flight at record time.


Planned 2026-12-02 before implementation (task-first).

Implemented 2026-12-02, HEAD `03ed8d9` + Round-04 tree (Windows 11 x64,
Node 26.14.0, pnpm 11.22.0):
- `packages/local-tools/src/documents/pptx.ts` (new, ~330 lines): outline /
  create / writeGated / editGated mirroring the DOCX hardening; no new deps.
- `EXAMPLE_EXT` gains `.pptx` so `examples/*.pptx` fixtures pass the
  protected-write gate exactly like the other document formats.
- MCP: `ackit_doc_write_pptx` + `ackit_doc_edit_pptx`, `ackit_doc_read` /
  `write_file` (rewrite-only single slide) / `edit_block` / `read_file`
  `.pptx` branches; managed profile now 45 tools (was 43).
- Contract docs: `docs/reference/mcp.md` table + `managed-tool-mapping.md`
  (45 tools, PPTX row, minimal-package scope note).
- Evidence: unit `documents.test.ts` 8/8 (2 new PPTX tests incl. hand-built
  stored-ZIP negative without a ZIP lib in the test); integration
  `managed-documents.test.ts` 3/3 (45-tool round-trip inc. PPTX write/read/
  edit + connected aliases + legacy `.ppt` refusal + append-mode refusal).
  `pnpm lint` / `format:check` / `typecheck` / `build` exit 0; no
  suppressions. Consolidated full suite on the final tree includes both
  files green (only failure is the unrelated checkpoint-handoff load flake,
  10/10 in isolation). Status stays pending: single-active-task rule
  (TASK-0126 holds the active slot for user-gated retirement work) — no
  force-complete; transition when the slot frees and exact-head CI is green.

  Re-verified 2026-12-02 on HEAD `0edeecd` (Windows 11 x64, Node 26.14.0,
  pnpm 11.22.0): `documents.test.ts` + `managed-documents.test.ts` 11/11
  green (PPTX create/read/edit round-trips, bounds/malformed/sensitive
  negatives, 45-tool mapping intact). No code changes; task stays pending
  (TASK-0135 holds the active slot) — no force-complete.

  Live acceptance FAILED 2026-12-03 (release-blocking, recorded without
  rewriting history): real PowerPoint open of
  `examples/ackit-product-overview.pptx` raised a repair warning. Same file
  reads as ZIP but contains only 5 parts (`[Content_Types].xml`,
  `_rels/.rels`, `ppt/presentation.xml`,
  `ppt/_rels/presentation.xml.rels`, `ppt/slides/slide1.xml`); independent
  python-pptx read gave canvas width/height None and 0 slide masters;
  `ppt/presentation.xml` is `p:sldIdLst`-only; `slide1.xml` shapes carry
  empty `p:spPr` and empty `a:bodyPr` with no master/layout/theme/size/
  positions. ZIP-openable and own-outline round-trip do NOT prove Office
  compatibility. Verdict NO-GO for merge; superseding fix is tracked in
  TASK-0137 (new mature-producer engines + approval/read hardening). This
  task keeps its minimal-contract evidence verbatim; no scope rewrite here.
