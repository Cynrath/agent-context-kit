# TASK-0136 CI scope evidence (local, redacted)

Date: 2026-12-03. HEAD: working tree on `feat/unified-local-toolkit`
(parent `463c0ce`). No remote run claimed.

## Classifier

- `scripts/ci-scope.mjs` + `scripts/ci-scope.d.mts` + `tests/unit/ci-scope.test.ts`.
- Focused suite: 15/15 pass (prose-only DOCS_ONLY; docs+code, lockfile,
  workflow, templates/schema/skills/instructions, renames/deletes on code,
  empty/missing base, over-limit, multi-commit PR, master push, root
  README/CHANGELOG, reference/guides, locales catalog, instruction roots →
  all FULL).
- CLI smoke: prose-only list → `SCOPE=DOCS_ONLY / prose-only`;
  mixed list → `SCOPE=FULL / full-prefix:src/`.

## Static workflow proof (parsed YAML, no remote)

- `ci.yml` concurrency:
  `ci-${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}`,
  `cancel-in-progress: ${{ github.event_name == 'pull_request' }}`.
- Jobs: `scope`, `verify`, `self-scan`, `package-smoke`, `extension`,
  `docs-light`.
- Heavy jobs (`verify`, `package-smoke`, `extension`):
  `needs: [scope]`, `if: always() && needs.scope.outputs.scope != 'DOCS_ONLY'`.
- `self-scan`: unconditional (security/task gate always runs).
- `docs-light`: `needs: [scope]`, `if: scope == 'DOCS_ONLY'`.
- Required display names unchanged (`verify … / node-…` x6,
  `self-scan (dogfood)`, `package-smoke …` x3,
  `extension / node-22 (vsce + Electron)`); 12th context
  (`action smoke (uses ./)`) lives in the dogfood workflow, unchanged
  except concurrency.
- Pins unchanged (checkout/setup-node/pnpm SHAs); no `pull_request_target`,
  no `paths-ignore`, no new secrets/permissions.
- Dogfood: concurrency only, same group pattern with `dogfood-` prefix.

## Scope semantics

- PR: `merge-base(base, head)` → `git diff --no-renames --name-only -z`.
- Push: `before` → `head`; zeros/missing/unknown → FULL.
- Skipped required contexts on DOCS_ONLY are mergeable-but-unevaluated:
  never quoted as product proof; updater eligibility treats them as
  unevaluated (no code path consumes them as green).

## Gates on this slice

- `pnpm vitest run tests/unit/ci-scope.test.ts`: 15/15.
- `pnpm biome check` on touched workflow/script/test files: clean (after
  formatter pass).
- `pnpm typecheck` (root, strict): clean (with `ci-scope.d.mts`).
