# ACKit — AgentContextKit

<p align="center">
  <a href="https://www.npmjs.com/package/@cynrath/agent-context-kit"><img src="https://img.shields.io/npm/v/@cynrath/agent-context-kit?label=npm&color=0B84FF&style=for-the-badge" alt="npm version"></a>
  <a href="https://www.npmjs.com/package/@cynrath/agent-context-kit"><img src="https://img.shields.io/npm/dt/@cynrath/agent-context-kit?label=downloads&style=for-the-badge&color=00C853" alt="downloads"></a>
  <a href="https://github.com/Cynrath/agent-context-kit"><img src="https://img.shields.io/github/stars/Cynrath/agent-context-kit?label=stars&style=for-the-badge&color=FFB300" alt="stars"></a>
  <a href="https://github.com/Cynrath/agent-context-kit/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Cynrath/agent-context-kit/ci.yml?branch=master&label=CI&style=for-the-badge" alt="CI"></a>
</p>

<p align="center">
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="license"></a>
  <a href="https://github.com/Cynrath/agent-context-kit/releases/latest"><img src="https://img.shields.io/github/v/release/Cynrath/agent-context-kit?label=release&style=flat-square" alt="release"></a>
  <a href="https://www.npmjs.com/package/@cynrath/agent-context-kit"><img src="https://img.shields.io/badge/node-%3E%3D22-339933?style=flat-square&logo=node.js" alt="node"></a>
  <img src="https://img.shields.io/badge/offline--first-yes-00ACC1?style=flat-square" alt="offline">
  <img src="https://img.shields.io/badge/deterministic-yes-FF6F00?style=flat-square" alt="deterministic">
  <a href="https://github.com/sponsors/Cynrath"><img src="https://img.shields.io/badge/sponsors-Cynrath-ea4aaa?style=flat-square" alt="sponsors"></a>
  <a href="https://github.com/Cynrath/agent-context-kit/discussions"><img src="https://img.shields.io/badge/discussions-enabled-1da1f2?style=flat-square" alt="discussions"></a>
</p>

<h3 align="center">Turn any repository into an <em>agent-ready</em> repository.</h3>
<p align="center">Agent context and repository readiness for <strong>Codex · Claude Code · Cursor · GitHub Copilot · Gemini · MCP</strong><br>Validates agent instructions, scans repositories, optimizes context and enforces evidence-backed workflows.<br><strong>Offline-first · Deterministic · No telemetry</strong> — <code>ackit</code> on Node&nbsp;≥&nbsp;22</p>

<p align="center"><strong>Try it in 30 seconds — no install:</strong></p>

```powershell
npx --yes @cynrath/agent-context-kit@latest readiness
```

<p align="center">One command scores your repository <strong>0–100</strong> with actionable findings.</p>

- Detect conflicting agent instructions (`AGENTS.md` / `CLAUDE.md` / provider scopes)
- Find unsafe repository context (secrets, connection strings, absolute paths)
- Measure repository readiness across instructions, security and context efficiency
- Reduce wasted agent context (duplicate guidance, oversized files, low-value includes)
- Enforce evidence-backed task completion with independent verification
- Generate provider-aware context packs (Codex / Claude / Copilot / Gemini / generic)

<p align="center">
  <a href="#quickstart"><strong>Quickstart →</strong></a> ·
  <a href="docs/guides/getting-started.md">Getting Started</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="docs/security/THREAT_MODEL.md">Security</a> ·
  <a href="https://github.com/Cynrath/agent-context-kit/discussions">Discussions</a> ·
  <a href="https://github.com/sponsors/Cynrath">Sponsors</a> ·
  <a href="#-github-action">GitHub Action</a>
</p>

---

### ✨ Demo (30 seconds)

```bash
# 1 — onboard (dry-run, writes nothing)
$ ackit init --dry-run
Init plan (dry-run):
  [created] CLAUDE.md — file created with managed block
  [created] GEMINI.md — file created with managed block
  [created] .github/copilot-instructions.md — file created with managed block

# 2 — score readiness (explainable, no LLM)
$ ackit readiness
Readiness 100/100 ████████████████████
  Instructions         100/100
  Security             100/100
  Context Efficiency   100/100

# 3 — graph + optimize
$ ackit instructions --explain
codex/instruction AGENTS.md (11 tokens, prec 1, depth 0, order 0)

$ ackit optimize --explain --json | jq .suggestions[0].id
"missing-task-docs"

# 4 — provider-aware pack & dashboard
$ ackit pack --profile codex --max-tokens 50000 | head -3
# ACKit Context Pack

ackit 0.5.5; budget 49999/50000 tokens (token counts are estimates).

$ ackit dashboard --port 0 --open   # localhost-only, CSP, live polling
→ http://127.0.0.1:54321
```

### 🔐 Trust flow (60 seconds)

```bash
$ ackit task complete TASK-0007
completion gate blocked: MISSING_VERIFIER_VERDICT: profile 'standard'
requires an independent verdict (run 'ackit verification bundle' + record)

$ ackit evidence verify TASK-0007 --criterion AC-001 --type test --ref "pnpm vitest run (green)"
$ ackit verification bundle TASK-0007 --format json --out .ackit/reviews/bundle.json
$ ackit verification record TASK-0007 --verdict .ackit/reviews/verdict.yaml --bundle .ackit/reviews/bundle.json
TASK-0007: verdict VR-0001 registered (PASS)

$ ackit status TASK-0007
blockers: (none — completion eligible)
- verdict VR-0001 (PASS): fresh; independent

$ ackit task complete TASK-0007
TASK-0007: completed

$ ackit checkpoint export TASK-0007 --format json --out .ackit/reviews/handoff.json
# ... second process, zero shared memory ...
$ ackit checkpoint import .ackit/reviews/handoff.json
TASK-0007: handoff CP-0001 fresh (bundle 9f2c…); resume context renders
```

Stale state blocks with `VERDICT-STATE-STALE` (naming what changed);
a fresh bundle + verdict restores eligibility. The full flow runs as a
test (`tests/e2e/trust-flow-demo.test.ts`) and is walked through in
[`docs/guides/demo-trust-flow.md`](docs/guides/demo-trust-flow.md) —
offline, no API key.

---

### 🧭 Table of Contents

- [Why ACKit?](#-why)
- [Features at a glance](#-features-at-a-glance)
- [Install](#-install)
- [Quickstart](#-quickstart)
- [CLI Overview](#-cli-overview)
- [Configuration](#-configuration)
- [Architecture](#-architecture)
- [GitHub Action](#-github-action)
- [VS Code](#-vs-code)
- [MCP Setup](#-mcp-setup)
- [Desktop & managed tools](#-desktop--managed-tools-optional)
- [Security boundaries](#-security-boundaries)
- [Docs](#-docs)
- [Development](#-requirements--development)
- [Versioning](#-versioning)

---

### ❓ Why

| Before | With ACKit |
|---|---|
| Convention-based — nothing is verified | **Deterministic local analysis** with stable JSON/SARIF contracts |
| Cloud-coupled — code leaves the machine | **Offline-by-construction** — zero network in product code |
| Secrets leak into prompts/logs | **Redacted at construction** — evidence never contains plaintext secrets |
| One `AGENTS.md` for all providers | **Provider-aware** — Codex/Claude/Copilot/Gemini/generic, `includeScopes`/`applyTo` |
| “It worked on my machine” | **Machine-checkable gates** — `ackit scan --ci`, `ackit readiness --strict` |

> This repository dogfoods itself: it was built by following the same `docs/tasks` task system it ships.

**What ACKit is not:** an autonomous coding agent, a model runtime, a browser
automation framework, an agent router, or a cloud orchestration service. ACKit
is the deterministic, offline-first engineering layer those agents share —
repository context, explicit intent, structured tasks, plan discipline,
evidence-backed completion, resumability, independent verification, policy
enforcement, drift detection, and provider interoperability. Model execution
and autonomous coding stay with your chosen agent (Codex, Claude Code,
OpenCode, Copilot, Gemini, Cursor, Cline, any MCP-capable agent).

---

### 🎁 Features at a glance

<table style="width:100%; table-layout:fixed; border-collapse:collapse; word-break:break-word; overflow-wrap:anywhere;">
<colgroup><col style="width:40px"><col style="width:170px"><col style="width:210px"><col></colgroup>
<thead><tr><th style="border:1px solid #d0d7de; padding:8px; text-align:left;"></th><th style="border:1px solid #d0d7de; padding:8px; text-align:left;">Capability</th><th style="border:1px solid #d0d7de; padding:8px; text-align:left;">Command</th><th style="border:1px solid #d0d7de; padding:8px; text-align:left;">What you get</th></tr></thead>
<tbody>
<tr><td style="border:1px solid #d0d7de; padding:8px;">📊</td><td style="border:1px solid #d0d7de; padding:8px;"><strong>Agent Readiness</strong></td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit readiness</code></td><td style="border:1px solid #d0d7de; padding:8px;">0–100 across 6 categories (25/25/20/10/10/10), weighted renormalization, <code>ackit.readiness.v1</code> JSON + terminal tree, <code>--fail-below</code>/<code>--strict</code>/<code>--baseline</code>/<code>--compare</code></td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🧩</td><td style="border:1px solid #d0d7de; padding:8px;"><strong>Instruction Graph v2</strong></td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit instructions --explain</code></td><td style="border:1px solid #d0d7de; padding:8px;">Codex/Claude/Gemini/Copilot+shared, nesting, <code>includeScopes</code>/<code>excludeScopes</code>/<code>providerApplicability</code>/<code>provenance</code>/<code>shadowedBy</code>/<code>duplicateOf</code>, <code>applyTo</code> globs, conflict/duplicate/shadow/dead, <code>depth→precedence→id</code></td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🎭</td><td style="border:1px solid #d0d7de; padding:8px;"><strong>Provider Profiles + Surface Parity</strong></td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit pack --profile codex</code></td><td style="border:1px solid #d0d7de; padding:8px;">5 built-ins (<code>codex</code>/<code>claude</code>/<code>copilot</code>/<code>gemini</code>/<code>generic</code>), <code>CLI --profile > ackit.yml > auto-detect > generic</code>, budget/<code>includePriority</code>; CLI ≡ SDK ≡ read-only MCP ≡ Action ≡ VS Code project the same canonical status snapshot (Codex/Claude/Gemini/Copilot distinctions in <code>docs/reference/provider-surfaces.md</code>)</td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">📜</td><td style="border:1px solid #d0d7de; padding:8px;"><strong>Rule/Policy Packs</strong></td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit policy check</code></td><td style="border:1px solid #d0d7de; padding:8px;"><code>schemas/rule-pack.schema.json</code> v1 (<code>presence|pattern|config|dependency|instruction</code>), <code>glob</code>/<code>scope</code>/<code>match</code>, <code>overrides</code>/<code>composition</code>, ReDoS/size guards</td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🧹</td><td style="border:1px solid #d0d7de; padding:8px;"><strong>Optimize v2</strong></td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit optimize --explain</code></td><td style="border:1px solid #d0d7de; padding:8px;">8-class taxonomy, <code>evidence[]</code>/<code>confidence</code>/<code>tokenWasteEstimate</code>/<code>provenance</code>/<code>plan</code>, <code>--fix --dry-run</code>, <code>terminal|json|markdown|sarif</code></td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">📦</td><td style="border:1px solid #d0d7de; padding:8px;"><strong>Context Packs</strong></td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit pack --max-tokens 50000</code></td><td style="border:1px solid #d0d7de; padding:8px;">Weighted deterministic ranking, manifest <code>hash/reason/tokens</code> per file</td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🔒</td><td style="border:1px solid #d0d7de; padding:8px;"><strong>Scanning + Containment Hardening</strong></td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit scan --ci</code></td><td style="border:1px solid #d0d7de; padding:8px;">Secrets/assignments/private keys/connection strings/entropy/absolute-path/CI pinning/drift, redacted evidence, SARIF 2.1.0; link-aware root-contained output guard (symlink/junction escape repair, T27), adversarial matrix, MCP stays read-only</td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">✅</td><td style="border:1px solid #d0d7de; padding:8px;"><strong>Tasks</strong></td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit task</code></td><td style="border:1px solid #d0d7de; padding:8px;"><code>docs/tasks</code> single-active, <code>[ ]/[~]/[x]/[!]</code>, completion gate, <code>task doctor</code></td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🧭</td><td style="border:1px solid #d0d7de; padding:8px;"><strong>Workflows + Intent</strong></td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit workflow set --profile standard</code></td><td style="border:1px solid #d0d7de; padding:8px;">quick/standard/high-risk lifecycles with stage gates (<code>ackit.workflow.v1</code>), committed intent docs with fingerprints (<code>ackit.intent.v1</code>), artifact refs on tasks</td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🧾</td><td style="border:1px solid #d0d7de; padding:8px;"><strong>Evidence + State-Bound Verification</strong></td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit evidence verify … && ackit verification bundle … --format json && ackit verification record … --bundle …</code></td><td style="border:1px solid #d0d7de; padding:8px;">criteria↔proof registry (<code>ackit.evidence.v2</code>), state-bound bundles (<code>ackit.verification-bundle.v2</code> with <code>stateDigest</code>/<code>bundleDigest</code>), persisted bound verdicts (<code>ackit.verdict.v2</code>, v1-authored) with verifier independence (<code>reviewedBundleDigest</code>, <code>VERDICT-INDEPENDENCE-UNPROVEN</code>), replay rejection (<code>VERDICT-REPLAY-REJECTED</code>) + staleness refusal (<code>VERDICT-STATE-STALE</code>/<code>VERDICT-BUNDLE-MISMATCH</code>), completion gate enforcement</td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">⏸️</td><td style="border:1px solid #d0d7de; padding:8px;"><strong>Checkpoints + Portable Handoff v2</strong></td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit checkpoint create … && ackit checkpoint export … --format json && ackit checkpoint import …</code></td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit.checkpoint.v1</code> snapshots + verification-bound portable handoff (<code>ackit.handoff.v2</code> with verification binding, status snapshot, redaction manifest), <code>checkpoint import</code> read-only resume with stale refusal (<code>VERDICT-STATE-STALE</code>/<code>HANDOFF-V1-UNBOUND</code>/<code>HANDOFF-INVALID</code>), deterministic resume context + task-aware packs</td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🧭</td><td style="border:1px solid #d0d7de; padding:8px;"><strong>Canonical Status</strong></td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit status [id]</code></td><td style="border:1px solid #d0d7de; padding:8px;">read-only task/stage, verbatim blockers, verification + checkpoint freshness, derived next actions — human + stable <code>ackit.status.v1</code> JSON; never mutates</td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🛰️</td><td style="border:1px solid #d0d7de; padding:8px;"><strong>Drift + Policy v2</strong></td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit drift check --ci</code></td><td style="border:1px solid #d0d7de; padding:8px;">8 deterministic finding codes, risk-tiered autonomy (<code>tier0-4 × allow/ask/deny</code>, deny wins) + review policy, declarative lifecycle gates (no executable hooks), portable role contracts</td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🔭</td><td style="border:1px solid #d0d7de; padding:8px;"><strong>Watch/Dashboard</strong></td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit dashboard</code></td><td style="border:1px solid #d0d7de; padding:8px;"><code>scan --watch</code> debounced 400ms + cache; <code>dashboard</code> localhost-only <code>127.0.0.1</code>, <code>CSP</code> + <code>nosniff</code>, <code>/api/*</code> paginated, <code>&lt;50KB</code> vanilla JS</td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🩺</td><td style="border:1px solid #d0d7de; padding:8px;"><strong>Diagnostics</strong></td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit diagnostics bundle</code></td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit.diagnostics.v1</code> + deterministic <code>bundle-manifest.json</code> (<code>sha256</code> + redaction count), 5-secret <code>[REDACTED]</code> proof</td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">⚡</td><td style="border:1px solid #d0d7de; padding:8px;"><strong>Benchmarks</strong></td><td style="border:1px solid #d0d7de; padding:8px;"><code>benchmarks/run.mjs</code></td><td style="border:1px solid #d0d7de; padding:8px;">7 deterministic fixtures, 8 metrics (<code>coldScanMs</code>/<code>warmScanMs</code>/<code>incrementalMs</code>/<code>peakRssMb</code>/<code>filesPerSec</code>/<code>packMs</code>/<code>graphMs</code>/<code>cacheHitRatio</code>), median-of-3</td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🔌</td><td style="border:1px solid #d0d7de; padding:8px;"><strong>SDK v1</strong></td><td style="border:1px solid #d0d7de; padding:8px;"><code>import { scanRepository } from "@cynrath/agent-context-kit"</code></td><td style="border:1px solid #d0d7de; padding:8px;"><code>sideEffects:false</code>, <code>type:module</code>, <code>exports {".","./mcp"}</code>, <code>AbortSignal</code> &lt;200ms, <code>AckitError</code></td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🧩</td><td style="border:1px solid #d0d7de; padding:8px;"><strong>VS Code</strong></td><td style="border:1px solid #d0d7de; padding:8px;"><code>extensions/vscode</code></td><td style="border:1px solid #d0d7de; padding:8px;"><code>0.5.5</code>, <code>Cynrath</code>, <code>lints</code> Linters, <code>onStartupFinished</code>, readiness tree + Problems <code>ACKITxxx</code> + status-integrated Tasks view (canonical blockers/next actions, no mutation), <code>&lt;2MB</code> VSIX — <strong>Marketplace: <code>Cynrath.ackit-vscode</code></strong></td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🤖</td><td style="border:1px solid #d0d7de; padding:8px;"><strong>MCP</strong></td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit mcp serve</code></td><td style="border:1px solid #d0d7de; padding:8px;">Official SDK stdio, 22 direct read-only tools (incl. canonical <code>ackit_status</code>, workflow status, intent, checkpoint, verification bundle, drift, roles) plus an opt-in 21-tool managed profile (43 total with an approval broker), 6 resources, 4 prompts, <code>InMemoryTransport</code> cancellation</td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🔐</td><td style="border:1px solid #d0d7de; padding:8px;"><strong>Trust-Flow Demo</strong></td><td style="border:1px solid #d0d7de; padding:8px;"><code>docs/guides/demo-trust-flow.md</code></td><td style="border:1px solid #d0d7de; padding:8px;">reproducible offline proof: missing proof blocks → bound independent verdict enables → mutation stales → fresh re-verification restores → handoff exports → second process resumes (<code>tests/e2e/trust-flow-demo.test.ts</code>)</td></tr>
</tbody>
</table>

---

### 📦 Install

**Requires Node ≥ 22.**

```bash
# global (recommended)
npm install --global @cynrath/agent-context-kit
ackit --version  # 0.5.5

# one-shot, pinned
npx --yes @cynrath/agent-context-kit@0.5.5 --version
npx --yes @cynrath/agent-context-kit@0.5.5 --help

# from source
pnpm install --frozen-lockfile && pnpm build
node dist/cli/index.js --help
```

---

### 🚀 Quickstart

```bash
ackit init --dry-run        # plan shims + 4 built-in skills (writes nothing)
ackit scan --ci             # gate: exit 1 at/over threshold (medium)
ackit readiness             # 0–100, N/A renormalization, --strict/--fail-below
ackit instructions --explain # graph v2 with provenance
ackit optimize --explain    # 8-class advisor, waste estimates
ackit pack --profile codex --max-tokens 50000  # provider-aware, budgeted
ackit diagnostics --json | jq .profile
ackit dashboard --port 0 --open  # localhost-only
```

> Every command supports `--json` and `--help`. Full tour → [`docs/guides/getting-started.md`](docs/guides/getting-started.md)

---

### 🖥️ CLI Overview

<table style="width:100%; table-layout:fixed; border-collapse:collapse; word-break:break-word; overflow-wrap:anywhere;">
<colgroup><col style="width:40px"><col style="width:190px"><col style="width:240px"><col></colgroup>
<thead><tr><th style="border:1px solid #d0d7de; padding:8px; text-align:left;"></th><th style="border:1px solid #d0d7de; padding:8px; text-align:left;">Command</th><th style="border:1px solid #d0d7de; padding:8px; text-align:left;">Purpose</th><th style="border:1px solid #d0d7de; padding:8px; text-align:left;">Key options / subcommands</th></tr></thead>
<tbody>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🚀</td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit init</code></td><td style="border:1px solid #d0d7de; padding:8px;">Plan/write shims + skills</td><td style="border:1px solid #d0d7de; padding:8px;"><code>--dry-run</code> <code>--agents</code></td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🔒</td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit scan</code></td><td style="border:1px solid #d0d7de; padding:8px;">Security / hygiene scan</td><td style="border:1px solid #d0d7de; padding:8px;"><code>--ci</code> <code>--changed</code> <code>--staged</code> <code>--since</code> <code>--range</code> <code>--baseline</code> <code>--watch</code> <code>--fail-below</code></td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">📊</td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit readiness</code></td><td style="border:1px solid #d0d7de; padding:8px;">0–100 readiness scoring</td><td style="border:1px solid #d0d7de; padding:8px;"><code>--fail-below</code> <code>--strict</code> <code>--baseline</code> / <code>--compare</code> <code>--json</code></td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🧹</td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit optimize</code></td><td style="border:1px solid #d0d7de; padding:8px;">Hygiene advisor v2</td><td style="border:1px solid #d0d7de; padding:8px;"><code>--fix</code> <code>--dry-run</code> <code>--profile</code> <code>--explain</code> <code>--category</code> <code>--min-severity</code> <code>--format</code></td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🩺</td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit diagnostics</code></td><td style="border:1px solid #d0d7de; padding:8px;">Environment / config / cache / policy / task diagnostics</td><td style="border:1px solid #d0d7de; padding:8px;"><code>--json</code> <code>bundle --out</code> <code>--redact-check</code></td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🔭</td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit dashboard</code></td><td style="border:1px solid #d0d7de; padding:8px;">Local dashboard (localhost-only by default)</td><td style="border:1px solid #d0d7de; padding:8px;"><code>--host</code> <code>--port</code> <code>--allow-nonlocal</code> <code>--open</code></td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🧩</td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit instructions</code></td><td style="border:1px solid #d0d7de; padding:8px;">Instruction graph v2</td><td style="border:1px solid #d0d7de; padding:8px;"><code>--provider</code> <code>--profile</code> <code>--for</code> <code>--explain</code> <code>--json</code></td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">📦</td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit pack</code></td><td style="border:1px solid #d0d7de; padding:8px;">Provider-aware context pack</td><td style="border:1px solid #d0d7de; padding:8px;"><code>--max-tokens</code> <code>--profile</code> <code>--include</code> <code>--changed</code></td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🛠️</td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit skills</code> / <code>task</code> / <code>policy</code> / <code>config</code></td><td style="border:1px solid #d0d7de; padding:8px;">Skills, task workflow, policy and configuration</td><td style="border:1px solid #d0d7de; padding:8px;"><code>skills list/validate/install/export</code> · <code>task create/list/start/complete/resume</code> · <code>policy check</code> · <code>config check</code></td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🧭</td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit workflow</code> / <code>intent</code> / <code>checkpoint</code> / <code>status</code></td><td style="border:1px solid #d0d7de; padding:8px;">Workflow lifecycles, intent docs, resume + canonical status</td><td style="border:1px solid #d0d7de; padding:8px;"><code>workflow set/show/advance/verify</code> · <code>intent new/list/show/validate/fingerprint</code> · <code>checkpoint create/show/validate/export [--format json]/import</code> · <code>status [id]</code> (read-only <code>ackit.status.v1</code>)</td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🧾</td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit evidence</code> / <code>verification</code> / <code>drift</code> / <code>role</code> / <code>journal</code></td><td style="border:1px solid #d0d7de; padding:8px;">Evidence registry, state-bound verifier bundles, drift, roles, journal</td><td style="border:1px solid #d0d7de; padding:8px;"><code>evidence sync/show/verify/validate</code> · <code>verification bundle [--format json] / record --bundle … / show</code> (v2 state binding + independence) · <code>drift check [--ci]</code> · <code>role list/show/validate</code> · <code>journal show/validate</code></td></tr>
<tr><td style="border:1px solid #d0d7de; padding:8px;">🔧</td><td style="border:1px solid #d0d7de; padding:8px;"><code>ackit cache</code> / <code>workspaces</code> / <code>hooks</code> / <code>report</code> / <code>mcp</code></td><td style="border:1px solid #d0d7de; padding:8px;">Utility commands</td><td style="border:1px solid #d0d7de; padding:8px;"><code>cache clean</code> · <code>workspaces</code> · <code>hooks</code> · <code>report serve</code> · <code>mcp serve</code></td></tr>
</tbody>
</table>

Details: [`docs/reference/cli.md`](docs/reference/cli.md) · Exit codes: [`docs/reference/exit-codes.md`](docs/reference/exit-codes.md) · Schemas: [`docs/reference/schemas.md`](docs/reference/schemas.md)

<details><summary><strong>Exit codes</strong></summary>

0 ok · 1 threshold/new-findings · 2 usage/config · 3 environment · 4 security boundary · 5 internal. See [`docs/reference/exit-codes.md`](docs/reference/exit-codes.md).

</details>

---

### ⚙️ Configuration

Optional root `ackit.yml` (strict, additive — `v1` still valid):

```yaml
schemaVersion: 1
scan:
  severityThreshold: medium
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

Validate: `ackit config check` · Schema: `schemas/ackit.schema.json` · Reference: [`docs/reference/config.md`](docs/reference/config.md)

---

### 🏗️ Architecture

```mermaid
flowchart LR
    A[Repository] --> B[Filesystem Engine<br/>realpath containment]
    B --> C[Instruction Graph v2<br/>scope → precedence]
    B --> D[Scanner<br/>redacted findings]
    B --> E[Context Pack<br/>budgeted ranking]
    C --> F[Readiness 0–100<br/>6 categories]
    D --> F
    E --> F
    C --> G[Optimize v2<br/>8-class + waste]
    D --> G
    F --> H{CLI / SDK / MCP / Action / Dashboard / VS Code}
    G --> H
```

- **Single door to filesystem** — one containment engine
- **Redaction before reporters** — findings constructed already-safe
- **Determinism** — same repo+config → byte-identical JSON/fingerprints
- **Offline-by-construction** — no network in product code

#### Trust chain (v0.5)

```mermaid
flowchart LR
    T[Task / Intent / Workflow] --> E[Evidence]
    E --> V[Bound Verification<br/>bundle v2 + verdict v2]
    V --> I[Verdict Independence + Freshness<br/>reviewed bundle + replay/stale refusal]
    I --> S[Canonical Status<br/>ackit.status.v1, read-only]
    S --> H[Portable Handoff v2<br/>export / import / resume]
    H --> P[CLI / SDK / MCP / Action / VS Code]
```

Task/intent/workflow → evidence → bound verification → verdict
independence/freshness → status → handoff/resume →
CLI/SDK/MCP/Action/VS Code. Details: [`docs/guides/demo-trust-flow.md`](docs/guides/demo-trust-flow.md) ·
[`docs/concepts/evidence-verification.md`](docs/concepts/evidence-verification.md) ·
[`docs/concepts/checkpoints.md`](docs/concepts/checkpoints.md).

More: [`docs/architecture/overview.md`](docs/architecture/overview.md)

---

### 🤖 GitHub Action

Official `Cynrath/agent-context-kit@v0.5.5` (pin the release commit for high assurance):

```yaml
permissions:
  contents: read
jobs:
  ackit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@f548e57e544e1ff5a4c46bf1e1b8685f8e4a348a
      - uses: Cynrath/agent-context-kit@v0.5.5
        with:
          command: scan
          args: "--json"
          fail-threshold: high
          upload-sarif: "false"
      # optional: upload SARIF via github/codeql-action/upload-sarif@v3
      # optional: upload findings via actions/upload-artifact@v4
```

Inputs `command/args/fail-threshold/upload-sarif`, outputs `findings-json/sarif-path`, annotations/SARIF 2.1.0/job summary, least-privilege. Shareable local output: `ackit scan --format markdown` (copyable summary) or `--format sarif` for code scanning. Guide: [`docs/guides/ci.md`](docs/guides/ci.md) · Action: [`action.yml`](action.yml)

---

### 👀 Watch / Dashboard & Diagnostics

```bash
ackit scan --watch          # debounced 400ms, incremental cache, SIGINT → exit 0
ackit dashboard --port 0 --open  # localhost-only, CSP, XSS-escaped, live polling
ackit report serve ./report.html --port 0

ackit diagnostics --json | jq .profile
ackit diagnostics bundle --out ./ackit-diag.zip --redact-check
```

Reference: [watch, dashboard and diagnostics commands](docs/reference/cli.md)

---

### 🔌 SDK

```js
import { scanRepository, scoreRepository, buildInstructionGraph } from "@cynrath/agent-context-kit";

const result = await scanRepository({ canonicalPath: process.cwd() });
console.log(result.findings.length);

// cancellable
const ac = new AbortController();
setTimeout(() => ac.abort(), 10);
await scanRepository({ canonicalPath: "." }, { signal: ac.signal });
```

ESM-only, `sideEffects:false`, `AbortSignal` cancellable, no `process.exit`. Reference: [`docs/reference/sdk.md`](docs/reference/sdk.md) · Example: [`examples/sdk-consumer.mjs`](examples/sdk-consumer.mjs)

---

### 🧩 VS Code

ACKit is available on the VS Code Marketplace as
[`Cynrath.ackit-vscode`](https://marketplace.visualstudio.com/items?itemName=Cynrath.ackit-vscode).

From source:

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm --filter ackit-vscode run build
node -e "require('node:fs').mkdirSync('artifacts', { recursive: true })"
cd extensions/vscode
npx --yes @vscode/vsce@4.1.1 package --no-dependencies --no-yarn --out ../../artifacts/ackit-vscode-0.5.5.vsix
cd ../..
node scripts/check-vsix.mjs artifacts/ackit-vscode-0.5.5.vsix
```

Features: readiness tree, Problems `ACKITxxx`, graph “instructions for current file”, tasks/policy/optimize, palette `Refresh/Show Graph/Optimize/Diagnostics`, file watcher debounced, no telemetry.

Guide: [`extensions/vscode/README.md`](extensions/vscode/README.md)

---

### 📚 Docs

| Area | Link |
|---|---|
| Architecture | [`docs/architecture/overview.md`](docs/architecture/overview.md) |
| Concepts | `instruction-graph` · `context-budget` · `provider-profiles` · `readiness` · [`workflows`](docs/concepts/workflows.md) · [`intent`](docs/concepts/intent.md) · [`checkpoints`](docs/concepts/checkpoints.md) · [`evidence-verification`](docs/concepts/evidence-verification.md) |
| Guides | [`getting-started`](docs/guides/getting-started.md) · [`readiness`](docs/reference/cli.md) · [`optimize`](docs/reference/cli.md) · [`provider-profiles`](docs/reference/cli.md) · [`instruction-graph`](docs/concepts/instruction-graph.md) · [`rule-packs`](docs/reference/policy.md) · [`ci`](docs/guides/ci.md) · [`watch-dashboard`](docs/reference/cli.md) · [`diagnostics`](docs/reference/cli.md) · [`sdk`](docs/reference/sdk.md) · [`vscode`](extensions/vscode/README.md) · [`monorepo`](docs/guides/monorepo.md) · [`workflow-adoption`](docs/guides/workflow-adoption.md) · [`workflow-example`](docs/guides/workflow-example.md) · [`demo-trust-flow`](docs/guides/demo-trust-flow.md) · [`spec-kit-bridge`](docs/guides/spec-kit-bridge.md) |
| Reference | `cli` · `config` · `rules` · `readiness` · `profile` · `rule-pack` · `instruction-graph` · `diagnostics` · `sdk` · `exit-codes` · `mcp` · `schemas` · [`drift`](docs/reference/drift.md) · [`policy`](docs/reference/policy.md) · [`status`](docs/reference/cli.md#cli-reference) · [`provider-surfaces`](docs/reference/provider-surfaces.md) |
| Decisions | [`docs/decisions/`](docs/decisions/) · `v0.2.0`: [`docs/v0.2.0/`](docs/v0.2.0/) · `ADR-0025..0028`: workflow/evidence/checkpoint/policy-v2 |
| Tasks | [`task records`](docs/tasks/README.md) |
| Ecosystem | [Spec Kit bridge](docs/guides/spec-kit-bridge.md) — community integration ([`@cynrath/ackit-spec-kit-bridge`](https://github.com/Cynrath/ackit-spec-kit-bridge)) connecting Spec Kit intent artifacts to ACKit tasks, evidence, verification gates, and handoffs |

---

**Context7 / Docs7:** Maintained indexing settings live in [`context7.json`](context7.json); Docs7 navigation uses [`docs/docs.json`](docs/docs.json). See the [Context7, Docs7 and verification guide](docs/guides/context7-docs7.md) for owner claiming, badge requests and optional Docs7 Free hosting. Existing documentation hosting remains unchanged.

### 🔗 Ecosystem

Community integration for ACKit and GitHub Spec Kit: [Spec Kit bridge](docs/guides/spec-kit-bridge.md)
([`@cynrath/ackit-spec-kit-bridge`](https://github.com/Cynrath/ackit-spec-kit-bridge)) connects
Spec Kit's intent-driven development artifacts to ACKit's deterministic repository context, task
lifecycle, evidence, verification, and completion gates. Offline-first, no telemetry.

---

### 🔌 MCP Setup

```json
{ "mcpServers": { "ackit": { "command": "ackit", "args": ["mcp", "serve"] } } }
```

Prefer the guided flow: `ackit mcp setup --dry-run` previews, `--apply`
installs (or updates) one owned registration, `--uninstall` restores the
previous bytes. Supported clients: Codex, Claude Code, Cursor, VS Code (native
and editor-managed), OpenCode and Gemini CLI (see `ackit mcp setup --help`).

Reference: [`docs/reference/mcp.md`](docs/reference/mcp.md)

---

### 🖥️ Desktop & managed tools (optional)

The direct MCP profile is read-only. An opt-in managed profile adds 21
permission-gated tools (typed workflow transitions, documents, files/search,
owned processes) and is advertised only with an explicit opt-in plus a
working approval broker:

```powershell
$env:ACKIT_LOCAL_ENABLE_MANAGED = "1"   # explicit opt-in
$env:ACKIT_LOCAL_APPROVAL_DIR = "<disposable-state-dir>"  # broker session
```

Every mutation binds the canonical root, exact arguments, input digest,
expiry and single-use identity, and is revalidated before execution; denied,
expired or revoked approvals fail closed and preserve originals. The broker
(`packages/desktop`: native approval, tray, shortcut, vault, locale catalog)
and handlers (`packages/local-tools`: files, processes, search, XLSX/DOCX/PDF)
are isolated workspace packages — the root install stays lightweight and
offline-first with no browser downloads or silent updates. Launch the real
broker with disposable state (`ackit desktop status/prepare/launch/stop` or
`ackit-desktop` from the packed optional distribution); the managed MCP
server authorizes against it with zero test-only decision writers.

Details: [`docs/reference/mcp.md`](docs/reference/mcp.md) ·
[`docs/security/managed-tool-mapping.md`](docs/security/managed-tool-mapping.md)

---

### 🛡️ Security boundaries

Offline-by-construction: no network calls, telemetry or uploads in product
code (static egress gate in CI). Findings are redacted at construction;
evidence never carries plaintext secrets. Writes require explicit intent
flags and never overwrite user files silently. Threat model and trust
assumptions: [`docs/security/THREAT_MODEL.md`](docs/security/THREAT_MODEL.md) ·
[`docs/security/SECURITY_MODEL.md`](docs/security/SECURITY_MODEL.md)

---

### 🛠️ Requirements & Development

**Requirements:** Node ≥ 22 · pnpm 11 (development) · git optional (incremental features)

**Development:**

```bash
pnpm install --frozen-lockfile
pnpm lint && pnpm format:check && pnpm typecheck
pnpm build && pnpm test && pnpm smoke:cli
pnpm run smoke:package   # pack → temp install → CLI smoke
```

See [`CONTRIBUTING.md`](CONTRIBUTING.md) for the docs-first workflow.

---

### 🔖 Versioning

Development: **`0.5.5`** on `master` · Latest stable: **`0.5.5`** · [Changelog](CHANGELOG.md) · [Releases](https://github.com/Cynrath/agent-context-kit/releases/latest) · `latest → 0.5.5` via OIDC Trusted Publishing with provenance. Stable pointer: [`release-state.json`](release-state.json). Legacy `.NET/NuGet 1.0.0-rc.1` at `258918b` is frozen.

---

### 📄 License

MIT — [`LICENSE`](LICENSE)

<p align="center">
  <a href="https://github.com/Cynrath/agent-context-kit">⭐ Star this repo if it makes your agents happier!</a>
</p>
