# ACKit — AgentContextKit

![ACKit command preview showing repository readiness, scanning and context packing](https://raw.githubusercontent.com/Cynrath/agent-context-kit/master/docs/assets/ackit-workflow.gif)

[![npm version](https://img.shields.io/npm/v/@cynrath/agent-context-kit?label=npm&style=flat-square&color=3679D8)](https://www.npmjs.com/package/@cynrath/agent-context-kit)
[![npm total downloads](https://img.shields.io/npm/dt/@cynrath/agent-context-kit?label=downloads&style=flat-square&color=138A72)](https://www.npmjs.com/package/@cynrath/agent-context-kit)
[![GitHub stars](https://img.shields.io/github/stars/Cynrath/agent-context-kit?style=flat-square&color=C68823)](https://github.com/Cynrath/agent-context-kit/stargazers)
[![CI status](https://img.shields.io/github/actions/workflow/status/Cynrath/agent-context-kit/ci.yml?branch=master&label=CI&style=flat-square)](https://github.com/Cynrath/agent-context-kit/actions/workflows/ci.yml)
[![GitHub release](https://img.shields.io/github/v/release/Cynrath/agent-context-kit?style=flat-square&color=7355BA)](https://github.com/Cynrath/agent-context-kit/releases/latest)
[![MIT license](https://img.shields.io/badge/license-MIT-52647C?style=flat-square)](https://github.com/Cynrath/agent-context-kit/blob/master/LICENSE)

ACKit checks whether a repository is ready for coding agents. It explains which instructions apply, flags risky or noisy context, builds token-budgeted context packs and tracks evidence for task completion. Repository analysis runs locally and deterministically, with no telemetry.

[Documentation](https://cynrath-agent-context-kit.docs7.io/) · [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=Cynrath.ackit-vscode) · [Releases and VSIX downloads](https://github.com/Cynrath/agent-context-kit/releases/latest)

## What ACKit shows you

| Question | Where to look |
| --- | --- |
| Which guidance applies to this file? | `ackit instructions --explain` traces provider scope, precedence and shadowed instructions. |
| Where is agent context being wasted? | `ackit optimize --explain` surfaces duplicates and oversized context with actionable evidence. |
| Can this change pass CI? | `ackit scan --ci` reports redacted findings and enforces your severity threshold. |
| What does the next agent need? | `ackit pack` builds a provider-aware context pack. `ackit status` reports task blockers and next actions. |

## Quickstart

Run from your repository with Node.js 22 or later.

```sh
npx --yes @cynrath/agent-context-kit@latest readiness
```

Readiness scores the repository from 0 to 100 and explains the deductions. For regular use, install the `ackit` CLI.

```sh
npm install --global @cynrath/agent-context-kit
ackit --version
ackit init --dry-run
ackit instructions --explain
ackit scan --ci
ackit pack --profile codex --max-tokens 50000
```

Use `init --dry-run` to preview onboarding. An existing `AGENTS.md` without an ACKit managed block is refused and preserved byte-for-byte — see [Initialize an existing repository](https://cynrath-agent-context-kit.docs7.io/guides/getting-started) for the adoption path. The instruction graph explains precedence and scope for Codex, Claude Code, Copilot and Gemini. The CI scan gates findings at the configured severity. The context pack selects and explains what fits the chosen provider and budget.

### Explore the results

```sh
ackit optimize --explain
ackit pack --profile codex --max-tokens 12000 --format json --manifest full
ackit dashboard --port 0 --open
```

The JSON manifest explains the pack's file selections. The dashboard opens on loopback for local inspection.

For shared work, use `ackit task create "Review repository guidance"` to allocate a task ID, then `ackit status` to see blockers and next actions. The task workflow ties acceptance criteria to evidence and uses state-bound verification to check freshness and verifier independence. The [trust-flow demo](https://cynrath-agent-context-kit.docs7.io/guides/demo-trust-flow) walks through a portable handoff to a second process.

## Choose an integration

| Surface | What it gives you |
| --- | --- |
| [CLI and SDK](https://cynrath-agent-context-kit.docs7.io/reference/cli) | Readiness, instruction and policy inspection, context packs, task status and evidence-backed workflows. |
| [VS Code](https://marketplace.visualstudio.com/items?itemName=Cynrath.ackit-vscode) | Readiness, grouped findings, Problems diagnostics, the instruction graph and read-only task status. |
| [GitHub Action](https://cynrath-agent-context-kit.docs7.io/guides/ci) | Run repository checks in CI. Select a published release and pin its full commit SHA in your workflow. |
| [MCP](https://cynrath-agent-context-kit.docs7.io/reference/mcp) | Local stdio with a read-only direct profile and an opt-in managed profile. |

Install the extension with `code --install-extension Cynrath.ackit-vscode`, then open **ACKit** in the Activity Bar of a workspace.

Start the direct MCP profile with `ackit mcp serve` from the repository, or set the root explicitly with `ackit --root <path> mcp serve`. The optional Desktop broker handles approvals for managed local tools. Connected sessions can use an opt-in secure tunnel with workspace scope and consent controls. See the [MCP reference](https://cynrath-agent-context-kit.docs7.io/reference/mcp) for setup and permissions.

### GitHub Actions example

This job runs on pull requests. Replace `RELEASE_COMMIT_SHA` with the full commit SHA of a published ACKit release.

```yaml
name: Repository readiness
on: [pull_request]
permissions:
  contents: read
jobs:
  scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@f548e57e544e1ff5a4c46bf1e1b8685f8e4a348a
      - uses: Cynrath/agent-context-kit@RELEASE_COMMIT_SHA
        with:
          command: scan
          fail-threshold: high
```

The [CI guide](https://cynrath-agent-context-kit.docs7.io/guides/ci) covers baselines, SARIF and Action outputs.

## Documentation

- [Getting started](https://cynrath-agent-context-kit.docs7.io/guides/getting-started) and [feature index](https://cynrath-agent-context-kit.docs7.io/guides/feature-index)
- [Configuration](https://cynrath-agent-context-kit.docs7.io/reference/config), [SDK](https://cynrath-agent-context-kit.docs7.io/reference/sdk) and [trust-flow demo](https://cynrath-agent-context-kit.docs7.io/guides/demo-trust-flow)
- [Security model](https://cynrath-agent-context-kit.docs7.io/security/SECURITY_MODEL), [contributing](https://github.com/Cynrath/agent-context-kit/blob/master/CONTRIBUTING.md) and [changelog](https://github.com/Cynrath/agent-context-kit/blob/master/CHANGELOG.md)

[Discussions](https://github.com/Cynrath/agent-context-kit/discussions) · [Sponsor ACKit](https://github.com/sponsors/Cynrath)
