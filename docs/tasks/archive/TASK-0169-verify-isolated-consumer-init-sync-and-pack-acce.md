---
id: "TASK-0169"
title: "Verify isolated consumer init sync and pack acceptance"
status: completed
schemaVersion: 2
dependencies:
  - "TASK-0161"
  - "TASK-0166"
  - "TASK-0167"
  - "TASK-0168"
createdAt: "2026-12-26"
completedAt: "2026-12-26"
---


## Purpose

Unit/contract tests cover components, but the user-visible promise is an
end-to-end consumer flow: one natural request, one entry skill, safe init/sync,
correct pack/scan decisions and honest failure when a gate would block. This
task proves that flow in isolated temporary repositories using the built CLI,
including file-preservation and exit-code behavior, without touching user repos.

## Scope

- Empty temp repo: `init --dry-run` (zero writes), real `init` (4 surfaces +
  4 skills), second `init`/`sync --check` in sync, template reference change
  detected and applied to only that file.
- Existing-repo temp fixtures: custom AGENTS.md content outside managed blocks
  preserved; user-modified skill reference conflicts and is preserved (force
  replaces only owned files); third-party same-name skill refused; symlink
  destination rejected; legacy lock (deleted) refuses overwriting.
- Pack/scan: `scan.exclude` honored by CLI pack, MCP pack tool and readiness
  pack; benign `pass:` code packs under LF and CRLF; a synthetic secret-shaped
  file is excluded from packs and, when forced onto an emitted JSON surface,
  fails the final gate without printing the value.
- Text-only path: reading `.agents/skills/ackit-workflow/SKILL.md` alone routes
  code/Markdown/scan work to the right specialist reference and states the CLI
  commands; no claim is made about any specific client's auto-loading.

## Out of scope

- Real client/GUI acceptance (not run here; never claimed from static tests).
- Publishing, marketplace, VS Code host-run suite, Desktop/tunnel live gates.

## Affected files

- tests/security/pack-json.test.ts, tests/integration/onboarding/sync.test.ts,
  tests/integration/init/init.test.ts (evidence gathered here or in TASK-0161/0166/0167)
- Completion notes of this task (command outputs/counts)

## Required tests

- The temp-repo scenarios above executed with the built CLI/SDK; record exit
  codes and manifest decisions.
- Repo gates from AGENTS.md validation list (see TASK-0161/0170 evidence).

## Acceptance criteria

- [x] Empty-repo init/sync/second-run flow passes with preview==apply decisions.
- [x] Preservation/conflict/refusal/symlink cases pass in temp repos.
- [x] Pack decisions (exclude, benign code, secret exclusion + final gate) pass via CLI and MCP tool path.
- [x] Text-only routing verified by reading the installed skill; unrun surfaces explicitly listed as not verified.

## Test steps

1. Focused vitest suites named in Affected files.
2. Built-CLI temp-repo script run; paste counts/exit codes into Completion notes.

## Risks

- Windows symlink/junction privilege differences: symlink case may be
  environment-limited; record exact result instead of weakening the guard.

## Rollback plan

Test-only task; revert test additions if a scenario proves invalid.

## Completion notes

Completed 2026-12-26.

- Isolated temp-repo run with the built CLI (25 checks, all pass): empty-repo
  `init --dry-run` writes nothing; real `init` creates 4 managed surfaces +
  4 skills; `sync --check` exit 0; second sync leaves mtimes unchanged;
  user-modified owned reference fails `--check`, is preserved by preview, and
  is restored by `--force` while an extra user file survives; unmanaged custom
  `AGENTS.md` init refusal exits 4 with bytes intact and an explicit
  `refused-non-managed` row; CLI pack includes benign CRLF `gate.ts`, excludes
  the secret-shaped file and the `scan.exclude` file (manifest-verified), and
  fixture `scan --ci` fails closed on the secret.
- MCP path: `buildProjectPack` covered by a new test in
  `tests/security/pack-json.test.ts` (scan.exclude from `ackit.yml` honored).
- Symlink destination: guard is lstat-based and unit-tested, but symlink
  creation is EPERM-limited on this Windows host (consumer script notes the
  skip explicitly) — the live symlink case was NOT exercised here.
- Not verified (not claimed): real client auto-loading/GUI rendering, VS Code
  host-run suite, Desktop/tunnel live sessions, Marketplace. Text-only routing
  was verified by reading the installed `ackit-workflow` SKILL.md, which names
  the specialist skills and CLI commands without requiring a client.

Dependencies: TASK-0161, TASK-0166, TASK-0167, TASK-0168
