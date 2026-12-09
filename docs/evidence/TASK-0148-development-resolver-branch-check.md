# TASK-0148 — Development resolver branch check (v0.6.0 branch)

Date: 2026-12-09 (day precision only). Branch: `feat/v0.6.0-finalization`.
HEAD at check: `0154c77` (tree `ci.yml` + 3 task docs ahead of `master ba10541`).

## Question (Goal §6)

The old `feat/unified-local-toolkit` branch is deleted locally and remotely.
Is the development update resolver still bound to it via a hardcoded local
path or branch name?

## Method

Repo-wide literal search for `unified-local-toolkit` and `browser-companion`,
then inspection of every product-code hit; plus default-state and
fail-closed-path review of the updater store/controller/resolver.

## Findings

- Product source (`packages/desktop/src/**`, `src/**`): zero matches for the
  old branch name. No hardcoded branch, no hardcoded local path.
- `packages/desktop/src/product-update/store.ts:31`: default state is
  `channel: "stable"`, `developmentBranch: ""`. No default branch binding.
- `packages/desktop/src/product-update/resolver.ts:133-139`: development
  resolution requires an explicit non-empty safe branch ref plus exact SHA,
  canonical origin, and green exact-SHA CI; otherwise NO-GO with reason.
- `packages/desktop/src/product-update/controller.ts:170-185`: a stored state
  naming a deleted/missing branch resolves to null SHA and returns
  `development-branch-not-found` NO-GO — fail-closed with reason, no silent
  fallback, no crash.
- Remaining matches are historical/test-only: task docs, evidence records,
  ADR-0039, archived tasks (history, not behavior), and three unit-test
  fixtures using the old name as arbitrary branch data
  (`product-update-panel.test.ts`, `product-update-resolver.test.ts`,
  `product-update-store.test.ts`). Fixtures exercise the explicit-branch
  contract; they do not bind production behavior.

## Verdict

No stale branch binding in product code. A user state that still names the
deleted branch degrades to an explained NO-GO, which is the intended
fail-closed behavior. No code change required by this check.

## Still open (not claimed)

- apply-button disabled-reason UX, update/rollback actions beyond
  install/check separation, live user acceptance, final exact-head CI
  (per TASK-0148 remaining scope).
