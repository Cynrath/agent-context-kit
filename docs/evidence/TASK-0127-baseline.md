# TASK-0127 baseline (sanitized, 2026-12-01)

- HEAD: `87fbe58` (`87fbe586a7a0965691889d78ec91e14e8f1edbf3`), branch `feat/unified-local-toolkit`, remote `origin` = `https://github.com/Cynrath/agent-context-kit` (no credential in URL).
- `git status --short --branch` at plan time: clean tracked tree; untracked = ADR-0039 + TASK-0127..0131 plan files only.
- `examples/mcp-live-created.txt`: not present at plan-commit measurement time. No delete/stash/stage was performed by this work; no other user-change staging performed. (Governing request noted it existed before; absence is recorded honestly, not reconstructed.)
- Source-checkout version: `package.json` `0.5.5` (authoritative for checkout; published stable resolved separately, never hard-coded).
- `updateLocal()/rollbackLocal()` (`packages/desktop/src/lifecycle.ts:1450,1484`): local native preparation/stamp only, no network. Preserved as maintenance commands; product contract is new `ackit update` (TASK-0128..0130).
- Task chain: TASK-0127 (this baseline/contract) → TASK-0128 (engine) → TASK-0129 (distribution) → TASK-0130 (CLI/panel/scheduler) → TASK-0131 (acceptance). `task doctor`: `task set integrity OK`.
- Open work preserved: TASK-0122/0125/0126 (and TASK-0114/0120/0123) remain as-is; prior live MCP evidence is historical, not auto-PASS for this HEAD. PPTX completeness is not assumed; no PPTX engine in updater scope.
- Authorization boundary: this plan authorizes updater development only. No publish/release/tag/master/deploy, workflow dispatch, force-push, rebase, history rewrite, or old-MCP retirement is authorized.
- No secrets or machine-absolute paths in this evidence.
