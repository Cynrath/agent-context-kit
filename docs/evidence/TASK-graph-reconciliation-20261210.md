# Active task-graph reconciliation (v0.6.0 branch, 2026-12-10)

Scope: every task under `docs/tasks/active/` read at file level
(status + checklist counts + completion/blocked notes), reconciled
against the current branch (`feat/v0.6.0-finalization`) and PR #48.
No task statuses were changed by this record; transitions happen only
through the canonical CLI gate with evidence.

## Completed + archived (kanonik gate ile)

- TASK-0153 secure deletion — implemented, 13/13 + affected suites,
  gates green, archived.
- TASK-0154 version prep 0.6.0 — manifests, CHANGELOGs, parity PASS,
  archived.
- TASK-0156 public docs audit — 46-tool inventory verified live,
  reference/mapping/guides fixed, links/nav checked, post-release prep
  staged (no external writes), archived.

## Active (single slot)

- TASK-0132 panel simplification — active vehicle for popup ⋯ menu +
  panel density (committed, tested). Remaining: visual sign-off
  (user-gated). Cross-cuts 0141's approval UI; 0141 untouched.

## Blocked with code-complete + user/external-gated remainder (honest)

- TASK-0133 updater — guard root-cause fixed + tested under 0132 slot;
  back to blocked. Remain: live-boot evidence, final CI, user acceptance.
- TASK-0147 approval auto-hide — code done, AC-006 live GUI pending.
- TASK-0148 ChatGPT integration — implementation slices recorded;
  live acceptance + final CI pending (dependency 0147 blocked).
- TASK-0141 cross-platform UI — engine landed pre-merge; AC-001/004/008
  need real-GUI/platform matrix + push/CI auth (user-gated).
- TASK-0087 v0.5.0 release — historical failed-release attempt,
  preserved as BLOCKED/SUPERSEDED, never to be completed.
- TASK-0092 organic growth (10/25) — external/user-gated (telemetry-free
  growth proof, CTA smoke).
- TASK-0093 VSCE OIDC — waits on manual Marketplace publish or upstream
  vsce OIDC + maintainer decision (external).
- TASK-0114 integrated toolkit — held open per own rule (unknowns).
- TASK-0120 desktop native corrective — held open (visible-platform +
  exact-head CI unknowns).
- TASK-0122 desktop P1 panel — obsolete scope (C# world); panel work
  continues under TASK-0132 in the WebView world. Kept, not rewritten.
- TASK-0123 workspace lifecycle, TASK-0125 tunnel transport,
  TASK-0126 old-MCP migration — blocked, dependency-chain/live items.

## Pending with code landed, gates outstanding

- TASK-0127..0131 updater chain — implementation landed pre-merge;
  remain: live boot/rollback, final consolidated gate, user acceptance.
- TASK-0136 CI concurrency/docs-light — `/scope` job live on PR #48;
  close when required checks stay green on the final head.
- TASK-0137 document engines Office-compat — was waiting a task slot;
  slot discipline observed throughout (single-active rule kept).
- TASK-0139 Pages/profile/Docs7 — release-gated prep only; no external
  writes performed.
- TASK-0149 session grants + popup UX (4/6) — remaining: live centering
  observation + user acceptance.
- TASK-0150 triple gate (3/4), TASK-0151 reporter gate (1/3 + code
  present), TASK-0152 permission policy (8/8) — remainder is exact-head
  PR CI + (0152) nothing code-side.
- TASK-0155 pnpm store cache — AC-001..005 evidenced incl. remote warm
  observation (install 2 s warm vs 3–4 s cold; no headline gain claimed);
  completion + archival deferred to the closing round (single-active
  slot currently drives 0132).
- TASK-0121 privacy — 12/12 criteria ticked, status pending: the
  branch-only redaction target no longer exists (branch squash-merged
  and deleted; bundle backup retained privately, never published).
  Closure needs an owner decision on mootness; NOT unilaterally
  completed here. No history rewrite performed, no bundle content
  committed.

## Verification discipline applied

- Nothing auto-PASSed to the new head: every "verified present" claim
  above re-ran focused suites or re-read code on this branch.
- No gate weakened, no test skipped, no timeout raised; one parallel-load
  flake each in `migrate` and `permission-policy` (green standalone +
  on re-run; unrelated code paths; not hidden).
- Kaspersky KL-3167199 correspondence contains no secrets/paths/IDs in
  repo evidence; no AV exceptions created.
