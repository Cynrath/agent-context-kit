# CLI Reference

Global options (every command): `--root <path>` · `--config <path>` ·
`--json` · `--quiet` · `--no-color` · `--verbose` · `--debug` · `--strict` ·
`--version` · `-h, --help`. Global options come before the subcommand, e.g.
`ackit --root ./repo scan --ci`. Exit codes: see
`docs/reference/exit-codes.md`. This reference is parity-checked against the
real parser by `tests/contract/cli-parity.test.ts`: every command and public
option below is extracted from `ackit <command> --help` output, and hidden or
internal options are deliberately not part of the contract.

Bare `ackit` (no subcommand) prints a deterministic quick health summary;
with `--json` stdout stays pure JSON.

## ackit init

`ackit init [--agents all|<list>] [--dry-run]` — onboard a repository with
agent instruction shims and built-in skills. `--agents` accepts
`codex,claude,gemini,copilot` or `all` (default `all`). `--dry-run` prints
the plan without writing. Files that already exist without an ACKit managed
block are refused (`refused-non-managed`, exit 4) and their bytes are never
touched; other files are still created. See
[Getting started](../guides/getting-started.md) for the existing-repository
walkthrough.

## ackit sync options

`ackit sync [--dry-run] [--check] [--force]` — reconcile ACKit-owned managed
assets (instructions + skills) after upgrades; content-driven, never
version-driven.

```
--dry-run   preview the reconciliation plan without writing (would-* statuses)
--check     read-only CI gate: exit 1 when anything is out-of-sync or blocked
--force     discard local edits on OWNED skills (third-party names still refused)
```

Sync reconciles only ACKit-owned managed assets: the `AGENTS.md` managed
block, the `CLAUDE.md` / `GEMINI.md` / `.github/copilot-instructions.md`
shims, and builtin skills. Statuses: `up-to-date`, `would-create`,
`would-update-managed`, `updated-managed`, `installed`, `updated`,
`conflict-user-modified`, `refused-non-managed`, `refused-third-party`.

## ackit doctor

`ackit doctor [--ci]` — comprehensive repository health check over the
config, tasks, and skills checks (config validity, task-set integrity,
skills validation) plus managed-asset status
(read-only: it never writes; the managed-assets row mirrors
`ackit sync --check` exactly — ok only when every managed asset is
up-to-date, reporting `updates available` or the actual blocking status
(`conflict-user-modified`, `refused-non-managed`, or
`refused-third-party`) otherwise; run `ackit sync` to reconcile).
Plain `doctor` is report-only: it exits 0 even when a check fails (the
failure is carried by the ✗ rows and, with `--json`, the `ok:false` body),
like `scan` without `--ci`. `--ci` enforces the same checks as a CI gate,
so stale or conflicting managed assets fail `doctor --ci` just like
`sync --check` (exit 1). Gate automation with `doctor --ci` or
`sync --check`, never with plain `doctor`.

## ackit config

`ackit config check` — validate `ackit.yml` against the schema and report
the result. See [Configuration](config.md) for defaults and error codes.

## ackit scan options

`ackit scan [options]` — security/hygiene scan (report-only by default:
exit 0 even with findings).

```
--ci                    gate mode: exit 1 when an active finding meets or
                        exceeds the configured severityThreshold
                        (default low; see docs/reference/config.md)
--format fmt            terminal|json|sarif|markdown|html (default terminal)
--output file           write report instead of stdout
--changed --staged      git incremental candidate sets
--since ref --range a..b  commit-range sets (merge-base)
--baseline file         compare: fail on new findings only
--write-baseline file   persist structural baseline (no evidence stored)
--compare file          compare readiness against a baseline file
--fail-below n          fail if the Readiness score is below n (integer 0-100)
--strict                require the configured Readiness threshold or default 80
--watch                 re-scan on changes until Ctrl+C
```

Machine-readable stdout is always pure JSON in the respective modes;
diagnostics go to stderr.

Scan severity and baseline gates use active findings. Suppression audits
can become severity-gated via a policy override for ACKIT099. Baselines
written by this implementation record whether an original was suppressed,
so a finding restored by removing a suppression is new against that baseline.
Earlier baselines remain readable and lack this distinction. Each of
`scan --ci`, `scan --strict` and `scan --fail-below` requires a Readiness
calculation. If any required input fails, the report includes a diagnostic and
the command returns a non-success exit code. The severity gate (`--ci`) and
the readiness gates (`--strict`, `--fail-below`) are independent: a scan can
pass readiness (100) and still fail `--ci`, or pass `--ci` below threshold
while failing a readiness gate.

## ackit instructions

`ackit instructions [--provider id] [--profile name] [--for path] [--explain]`
— instruction graph tree/JSON plus the effective chain for one provider/path.
`--provider` accepts `codex|claude|gemini|copilot`; `--profile` accepts
`codex|claude|copilot|gemini|generic`; `--for` restricts `applyTo` matching
to a repository-relative path; `--explain` shows per-node provenance.

## ackit optimize

`ackit optimize [--fix] [--dry-run] [--profile name] [--explain]
[--category cat] [--min-severity level] [--format fmt] [--diff]` — read-only
hygiene advisor (8 finding classes with waste estimates); `--format` accepts
`terminal|json|markdown|sarif` (default `terminal`). It surfaces duplicated
and oversized instruction/context waste with evidence. `--fix` applies fixes
fenced to ACKit-managed surfaces only; combine with `--dry-run` to preview
planned changes without writing, and `--diff` to show the fix-plan diff.
`--min-severity` filters by `low|medium|high`.

## ackit pack (task-aware ranking and resume)

`ackit pack [--max-tokens n] [--format markdown|json] [--include globs]
[--changed] [--profile name] [--task id] [--manifest full|compact]
[--resume]` — budgeted, deterministic context pack.

- `--format` default is `markdown`. Only the exact value `json` selects JSON;
  every other value (including `md`) falls back to markdown.
- `--manifest` (JSON only) defaults to `full`: the exact contract with one
  entry per candidate carrying `relativePath`, `action`
  (`included|excluded|scrubbed|context-section`), `reason`,
  `estimatedTokens`, `sha256`, and `bytes`. `compact` returns identity
  fields plus a digest and per-action counts; drill down with `full` for
  reasons and hashes.
- `--profile` selects a provider profile
  (`codex|claude|copilot|gemini|generic`) whose token budget applies unless
  `--max-tokens` overrides it; ambiguous detection falls back to `generic`.
- `--task <id>` ranks the task's declared scope, references, and changed
  files; `--resume` embeds the latest checkpoint resume section (uses the
  single active task when `--task` is omitted).
- `--include <globs...>` adds explicit include globs (highest ranking
  signal); `--changed` boosts/limits candidates to git-changed files.

Token counts are character-class estimates, always labeled as estimates.
See [Context budget](../concepts/context-budget.md) for ranking, safety
gates, and how to inspect exclusions.

## ackit readiness and diagnostics options

Readiness and diagnostics options for scoring gates:

`ackit readiness [--fail-below n] [--strict] [--baseline file]
[--write-baseline file] [--compare file]` — explain the deterministic 0-100
repository readiness score or gate on it (`--strict` uses 80 or
`readiness.strictThreshold`; `--baseline`/`--write-baseline` write a readiness
baseline, `--compare` compares against one).

`ackit diagnostics [--profile name] [--json]` — inspect local configuration,
instruction, cache, and task health. `ackit diagnostics bundle [--out file]
[--redact-check]` writes a sanitized diagnostics bundle.

## ackit task create

`ackit task create <title> [--depends-on ids...] [--intent id]
[--spec paths...] [--decision paths...] [--plan path]` — create a pending
docs-first task with a tool-allocated ID (never invent IDs). `--spec` and
`--decision` accept multiple repo-relative paths.

## ackit task lifecycle

`ackit task list [--all] [id]` · `ackit task show [--all] [id]` ·
`ackit task doctor [--all] [id]` · `ackit task start [--force] <id>` ·
`ackit task complete [--force] <id>` · `ackit task archive <id>` ·
`ackit task resume <id>`.

- `list`/`show`/`doctor` default to `docs/tasks/active/`; `--all` also
  resolves `docs/tasks/archive/`.
- `complete` goes through the composed gate (evidence, verdict, stage,
  drift for workflow tasks); `--force` is the explicit tier-2 escape hatch.
  `start` also accepts `--force` for symmetry, but the gate override only
  applies to `complete`/`archive`.
- `archive <id> --force` archives one task, overriding the completion gate
  with explicit intent. `archive --completed [--dry-run]` moves
  parsed-`completed` tasks only — pending/active/blocked never move.

## task lifecycle guard

After final completion evidence is recorded, archive completed task docs —
do not leave completed work in `docs/tasks/active` at final closure.
`docs/tasks/active` holds only pending/active/blocked work;
`docs/tasks/archive` holds completed work only. `ackit task doctor` reports
`TASK-COMPLETED-IN-ACTIVE` for any completed doc still under `active/`.
Release tasks may remain active only until post-publish evidence is recorded,
then must be archived in that same final bookkeeping change. Bulk
`ackit task archive --completed` moves parsed-`completed` tasks only —
pending/active/blocked never move. Task lookups
are id-based and resolve both locations, so archiving never breaks
`show`, dependency, evidence, or verdict resolution.

## ackit workflow

`ackit workflow set <id> [--profile quick|standard|high-risk]` (defaults to
configured `workflow.defaultProfile`) · `ackit workflow show [id]` ·
`ackit workflow advance <id> [--to stage]` ·
`ackit workflow verify <id> --outcome pass|fail` — stage machine plus
verify/fix-loop state. See [Workflows](../concepts/workflows.md).

## ackit intent

`ackit intent new <title>` · `ackit intent list` · `ackit intent show <id>` ·
`ackit intent validate [id]` · `ackit intent fingerprint <id>` — intent
artifacts under `docs/intent/` (`ackit.intent.v1`; ACKit validates and
fingerprints, never infers).

## ackit checkpoint

`ackit checkpoint create <id> --next-objective text [--next-path p]
[--next-command c] [--next-expected e]` · `ackit checkpoint show <id> [cpId]` ·
`ackit checkpoint validate <id>` · `ackit checkpoint export <id>
[--out file] [--format markdown|json]` · `ackit checkpoint import <file>` —
deterministic checkpoints and handoffs: markdown export is the v1 handoff
pack; `--format json` writes the verification-bound portable handoff
(`ackit.handoff.v2`). Import is read-only and refuses stale state
(`VERDICT-STATE-STALE`) instead of resuming silently moved work.

## ackit evidence

`ackit evidence sync <id>` · `ackit evidence show <id>` ·
`ackit evidence verify <id> --criterion AC-001 --type test --ref <proof>` ·
`ackit evidence validate <id>` — evidence contract v2 (`ackit.evidence.v2`):
acceptance criteria linked to typed proof. `validate` exits 1 while any
mandatory criterion is unverified. See
[Evidence and verification](../concepts/evidence-verification.md).

## ackit verification

`ackit verification bundle <id> [--out file] [--diff]
[--format markdown|json]` — deterministic state-bound bundle (v2) for a
fresh independent verifier. Default format is `markdown`; only `--format
json` produces the bundle record accepts as `--bundle` proof. Keep review
artifacts under `.ackit/` so exporting/authoring them never stales the proof.

`ackit verification record <id> --verdict <file> [--bundle bundle.json]` ·
`ackit verification show <id>` — append-only, state-bound verdict
registration (verifier authors `ackit.verdict.v1`; ACKit persists
`ackit.verdict.v2`) and inspection. Fresh-context verdicts REQUIRE `--bundle`
proof (`VERDICT-INDEPENDENCE-UNPROVEN` otherwise); stale bundles fail with
`VERDICT-BUNDLE-MISMATCH`; replayed content fails with
`VERDICT-REPLAY-REJECTED`. `show --json` reports
`independent`/`independenceCode`.

## ackit status

`ackit status [id]` — canonical read-only task status: stage, blockers,
staleness, next actions (human + stable `ackit.status.v1` JSON via global
`--json`; defaults to the single active task; never mutates).

## ackit drift

`ackit drift check <id> [--ci]` · `ackit drift check-active [--ci]` —
deterministic workflow drift findings. Run drift checks for one task with
`ackit drift check <id> --ci` (exit 1 on blocking findings), or gate the
active workflow task with `ackit drift check-active --ci` (clean no-op when
no workflow task is active).

## ackit skills

`ackit skills list` · `ackit skills validate` · `ackit skills install
[--force]` · `ackit skills sync [--force]` · `ackit skills doctor` ·
`ackit skills discover` · `ackit skills scaffold` ·
`ackit skills export --provider claude|copilot|generic --out <dir> [--force]`
— open-standard skills management and provider projections of canonical
skills (`ackit skills validate` reports tiered strict/warning issues).

## ackit mcp

`ackit mcp serve [--workspace <hint>]` — local stdio MCP server (official
SDK, protocol-pure stdout) with a read-only direct profile and an opt-in
managed profile. `--workspace` selects the closest project at or above the
hint inside the authorized `--root`. See [MCP](mcp.md).

`ackit mcp setup [--client <id>] [--scope project|global] [--dry-run]
[--status] [--apply] [--uninstall]` — preview (default `--dry-run`), apply,
inspect, or remove one supported client registration. Applying or
uninstalling requires `--root`. Run `ackit mcp setup --help` for the exact
client list and flags.

## ackit desktop and ackit update

`ackit desktop launch|status|stop` — run or inspect the optional local
approval broker (arguments pass through to the desktop host).

`ackit update status` · `ackit update channel --branch <name>` ·
`ackit update auto --interval-hours <n> --restart` ·
`ackit update check [--allow-downgrade] [--offline]` ·
`ackit update apply [--allow-downgrade] [--restart] [--branch <name>]
[--sha <commit>] [--offline]` ·
`ackit update install --from <path> [--commit <sha>]` ·
`ackit update rollback` · `ackit update import` — user-controlled product
updates (Stable/Preview/Development channels, offline-first). Use
`ackit update --help` for channel, import, and first-time setup semantics.

## Utilities

- `ackit policy check` — resolve effective offline policy (chain + digest +
  autonomy + review).
- `ackit cache clean` — remove ONLY `.ackit/cache`.
- `ackit workspaces` — detect monorepo layout.
- `ackit hooks install` · `ackit hooks uninstall` · `ackit hooks status` —
  managed pre-commit block (scan + active-task drift gate).
- `ackit report serve <file> [--host <host>] [--port <n>] [--allow-nonlocal]`
  — loopback report UI (non-loopback bind refused without `--allow-nonlocal`).
- `ackit journal show [--limit n] [--task id]` · `ackit journal validate` —
  local sanitized execution journal (`ackit.execution-journal.v1`).
- `ackit role list` · `ackit role show <role>` · `ackit role validate` —
  portable role contracts (`ackit.role.v1`).
- `ackit dashboard [--host <host>] [--port <n>] [--allow-nonlocal] [--open]`
  — start the local dashboard on loopback (e.g. `--port 0 --open` picks a
  free port and opens the browser).
