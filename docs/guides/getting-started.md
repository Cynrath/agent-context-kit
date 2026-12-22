# Getting Started

## Requirements

- Node.js **>= 22** — ACKit requires this supported Node.js version (LTS lines 22 and 24 are CI-tested; the `engines` field in `package.json` is authoritative)
- Optional: git for incremental/baseline features

## Install

From the npm registry (requires Node >= 22):

```bash
npm install --global @cynrath/agent-context-kit
ackit --version
```

Upgrade an existing global installation by reinstalling the latest release:

```bash
npm install --global @cynrath/agent-context-kit@latest
ackit --version
```

### Run once without installing

One-shot usage without a global install:
`npx --yes @cynrath/agent-context-kit@latest --help`. Choose an exact version from the [release list](https://github.com/Cynrath/agent-context-kit/releases) when you need a reproducible install: pin that exact version in the same `npx` or `npm install --global` command instead of `@latest`.

From a source checkout instead:

```bash
pnpm install --frozen-lockfile
pnpm build
node dist/cli/index.js --version
```

Never validate with a different (e.g. legacy global .NET) `ackit` binary.

## Initialize an existing repository

Prerequisites: a Git repository, Node.js >= 22, and your shell's working
directory at the repository root (ACKit resolves the root from the current
directory unless you pass `--root`).

1. Preview the plan — this writes nothing:

   ```bash
   ackit init --dry-run
   ```

2. Apply it:

   ```bash
   ackit init
   ```

What happens to files you already own is deliberate and test-pinned:

| Existing file state | Result |
|---|---|
| `AGENTS.md` exists **without** an ACKit managed block | `refused-non-managed` for that file (exit 4 overall); the file is preserved **byte-for-byte** — ACKit does not append, rewrite, or delete user content. Other shims and skills are still created. |
| File exists **with** an ACKit managed block | Only the marked region (`<!-- ackit:managed:start (provider) -->` … `<!-- ackit:managed:end (provider) -->`) is updated; everything outside the markers is preserved byte-for-byte. |
| File is missing | Created with a managed block. |
| Re-running `ackit init` | Idempotent: canonical blocks report `unchanged` and nothing is rewritten. |

To adopt ACKit management into a pre-existing `AGENTS.md` without losing a
byte: add an empty marker pair where you want the managed region, then re-run
`ackit init`:

```markdown
<!-- ackit:managed:start (codex) -->
<!-- ackit:managed:end (codex) -->
```

ACKit then fills only the marked region on the next run; your surrounding
content stays untouched. Alternatively, keep the file unmanaged and let the
other shims (`CLAUDE.md`, `GEMINI.md`, `.github/copilot-instructions.md`)
carry the ACKit block — the refusal is per-file, not a hard failure of the
whole onboarding (exit 4 signals that at least one file was refused).

3. Verify synchronization (read-only CI gate; exit 1 while anything is
   out-of-sync or blocked, including a refused unmanaged file):

   ```bash
   ackit sync --check
   ackit sync --dry-run   # preview the reconciliation plan, writes nothing
   ackit sync             # apply managed-asset reconciliation
   ```

`ackit doctor` reports managed-asset staleness read-only but never writes;
use `ackit sync --check` when you need a gate. See the
[agent integration guide](agent-integration.md) for the full lifecycle
(including third-party skill refusal and `conflict-user-modified` handling).

## 30-second tour

Fastest check (no install): `npx --yes @cynrath/agent-context-kit@latest readiness` — scores the current repository 0–100 with actionable findings.

```bash
ackit init --dry-run          # preview instruction shims + builtin skills (writes nothing)
ackit init                    # apply the plan (unmanaged user files are refused untouched)
ackit sync --check            # CI gate: are ACKit-owned assets in sync?
ackit scan --ci               # gate mode: exit 1 at/over the configured severity threshold (default low)
ackit readiness               # 0–100 scoring across 6 categories
ackit instructions --explain  # graph v2 with provenance
ackit optimize --explain      # 8-class advisor with waste estimates
ackit pack --profile codex --max-tokens 50000 # provider-aware pack
ackit diagnostics --json      # env/config/instructions/cache/policy/tasks
ackit dashboard --port 0 --open # localhost-only dashboard (interactive; long-running)
ackit task create "first task" # docs-first task with tool-allocated id
```

The readiness score is deterministic: zero means every category failed
outright, and one hundred (100) means no deductions anywhere.

Note the scan gate default: without `ackit.yml`, `scan --ci` fails on ANY
active finding, including low-severity ones (`severityThreshold: low` is the
default — see the [configuration reference](../reference/config.md)). The
example `ackit.yml` below sets `medium`, which is why this repository's own
CI tolerates low advisories. Readiness (0–100) is a separate gate
(`--strict` / `--fail-below`).

See [CLI commands](../reference/cli.md), [CI setup](ci.md), [the VS Code extension](https://marketplace.visualstudio.com/items?itemName=Cynrath.ackit-vscode) and [SDK usage](../reference/sdk.md).

## Configuration

Optional `ackit.yml` at repository root — every section is optional. Minimal valid example with a severity threshold:

```yaml
schemaVersion: 1
scan:
  severityThreshold: medium   # low|medium|high|critical (default: low)
limits:
  maxFiles: 50000
context:
  maxTokens: 80000
policy:
  extends: []
  rulePacks: []               # declarative packs (local or node_modules)
readiness:
  weights: { instructions: 25, security: 25, contextEfficiency: 20, taskHygiene: 10, skills: 10, policy: 10 }
  strictThreshold: 80
profile: codex                # codex|claude|copilot|gemini|generic
profiles:
  extend: []                  # repo-relative custom profiles
```

Validate anytime: `ackit config check` (`ackit.yml OK — schemaVersion 1, digest …` still valid; `readiness`/`profile` additive). Full reference:
`docs/reference/config.md` · `docs/v0.2.0/config-v2-design.md`.
