# Config Reference — `ackit.yml`

Canonical file: `ackit.yml` at repository root (ADR-0004). Optional; omitted
sections use defaults. Unknown keys are errors with did-you-mean hints;
`schemaVersion` mismatch gets a dedicated upgrade code.

Precedence (deterministic): **defaults < ackit.yml < policy extends < CLI
flags**. Arrays replace; objects merge recursively. The effective digest
(sha256 over sorted-key canonical JSON) feeds cache keys and report headers.

Editor support: `schemas/ackit.schema.json` (generated from the same zod
source of truth via `pnpm gen:schemas`).

Errors carry stable codes (`CFG-*`), file:line, received value, and a
did-you-mean suggestion where applicable. Unknown keys are errors — there is
no silent ignore mode.

## scan

| Key | Default | Notes |
|---|---|---|
| `scan.include` | `[]` | file globs to include |
| `scan.exclude` | `[]` | exclude file candidates from scans, CLI and MCP packs, and readiness packs. Independently assembled context sections have their own inputs |
| `scan.severityThreshold` | `low` | `low\|medium\|high\|critical`; see Scan threshold below |

## limits

`limits.maxFiles`, `limits.maxFileBytes`, `limits.maxTotalBytes`,
`limits.maxDepth`, `limits.deadlineMs` — engine limits; breaches emit
diagnostics instead of silently truncating.

## instructions and skills

- `instructions.enabled: true`, `instructions.maxTokenEstimatePerFile: 20000`
  — instruction graph + optimize sizing.
- `skills.enabled: true` — skills validator/CLI gating.

## context

`context.maxTokens: 100000` — the default pack token budget when neither
`--max-tokens` nor a provider profile budget applies. See
[Context budget](../concepts/context-budget.md).

## policy, baseline, output, cache, workspaces

- `policy.extends: []` — local paths or `npm:<pkg>/<file>` (pre-installed
  only); `policy.rulePacks: []` — declarative packs (local or node_modules).
- `baseline` — path string consumed by scan options.
- `output.format: terminal` — `terminal|json|markdown|html|sarif`.
- `cache.enabled: true` — `.ackit/cache` content-addressed store.
- `workspaces.enabled: false` — monorepo partitioning switch.

## autonomy

Optional `autonomy.tier0..tier4: allow|ask|deny` (Policy v2, ADR-0028).
Enforced at ACKit-owned boundaries (`task complete --force`, checkpoint/
handoff export, verdict registration): an explicitly-set deny refuses
(exit 4) and an explicitly-set ask is treated as deny in non-interactive
contexts; repositories that never set a tier keep today's behavior (defaults
are advisory for unconfigured repos). Deny in any active layer is sticky.
Full semantics: [Policy](policy.md).

## review

Optional `review.required: []` and `review.blockingSeverity: []` (Policy v2,
ADR-0028). When configured, a PASS-family verdict must cover every required
review dimension (via the documented code-prefix registry) and carry no
finding at/above a configured blocking severity; violations block
workflow-task completion through the `VERDICT_BLOCKING` path. Unconfigured
repositories see zero change. Full semantics: [Policy](policy.md).

## workflow

Optional `workflow.defaultProfile`, `workflow.requireVerifier`,
`workflow.profiles.{requireEvidence,requireVerdict}`. Effective behavior:
`defaultProfile` selects the profile used by `ackit workflow set` when
`--profile` is omitted; `requireVerifier` / `profiles.requireVerdict` /
`profiles.requireEvidence` tighten the built-in profile minimums additively
(explicit `true` adds a requirement, explicit `false`/absence **never
loosens**). The completion gate, `workflow advance`/`show`, drift evaluation,
and MCP `ackit_workflow_status` all read the same resolved path. Absent
`workflow:` preserves the exact legacy defaults. Unknown keys and invalid
values fail deterministically (`CFG-*`).

## Scan threshold and readiness gates

Three independent gates exist; do not confuse them:

- **Severity gate** (`ackit scan --ci`): fails with exit 1 when any active
  finding meets or exceeds `scan.severityThreshold`. The shipped default is
  `severityThreshold: low`, so without configuration ANY active finding —
  including low-severity advisories such as `ACKIT020` TODO markers — fails
  the gate. A repository that sets `severityThreshold: medium` (for example
  this repository's own `ackit.yml`) passes low-only findings. Policy
  documents can override the threshold through the same resolved policy.
- **Readiness threshold** (`ackit readiness`, `ackit scan --strict`): the
  0-100 score must reach `readiness.strictThreshold` (default 80). `--strict`
  on scan/readiness enforces it.
- **Explicit floor** (`--fail-below n` on scan/readiness): fails when the
  readiness score is below `n`, independent of both gates above.

A scan can therefore report readiness 100/100 and still exit 1 from
`scan --ci` under the default `low` threshold (a low finding exists), or
pass `scan --ci` under a `medium` threshold while failing `--fail-below 100`.
Report-only `ackit scan` (no gate flag) always exits 0. Baselines are a
fourth, separate mechanism: `--baseline` fails only on findings that are new
against the baseline file.
