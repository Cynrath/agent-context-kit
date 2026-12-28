# SDK Reference (Public SDK v1 — Stable)

The programmatic SDK is the single supported import for embedding ACKit in Node.js (CLI, MCP, Action, dashboard, VS Code all converge on it).

**Import path:** `@cynrath/agent-context-kit` (ESM only).  
**Entry:** `src/index.ts` is the ONLY public surface; `src/core/**` is internal and not exported via `package.json` `exports`.

## Supported imports

| Symbol | Kind | Description |
|---|---|---|
| `scanRepository(root, opts?)` | function | Scans a repository, returns `ScanResult` (deterministic findings, diagnostics, filesScanned). Accepts `opts.signal?: AbortSignal`. |
| `loadAckitConfig(rootPath, opts?)` | function | Loads and validates `ackit.yml`, merges configuration defaults and returns `{ok, config}` or `{ok:false, errors}`. `rootPath` is a directory string. |
| `buildContextPack(root, opts?)` | function | Builds a budgeted deterministic context pack (`PackResult`). `opts.signal` and `opts.userExcludeGlobs` supported. |
| `buildInstructionGraph(root, opts?)` | function | Builds the instruction graph (`InstructionGraph`). `opts.signal` supported; `scan.exclude` does not filter graph discovery. |
| `resolveEffectiveStack(graph, provider, forPath?)` | function | Pure function resolving the effective instruction stack for a provider/path. |
| `analyzeOptimize(root, opts?)` | function | Optimization findings + suggestions (pack/context waste analysis). `opts.userExcludeGlobs` supported. |
| `validateSkills(root)` | function | Validates `.agents/skills/*/SKILL.md` set, returns `{skills, issues}`. |
| `evaluateRulePacks(effectivePacks, context)` | function | Evaluates loaded declarative rules against repository files/configuration. |
| `loadRulePacks(root, rulePackPaths)` | function | Loads the explicit repository-relative rule-pack paths. |
| `scoreRepository(inputs, opts?)` | function | Scores collected graph/pack/scan/skills/policy/task inputs. |
| `inspectRepository(rootPath, opts?)` | async function | Takes a **string** repository path (like `loadAckitConfig`). Returns the configured scan, active/suppressed/audit groups and the same Readiness projection as CLI. An unavailable assessment is `null`. |
| `detectProfiles`, `loadBuiltInProfiles`, `resolveProfile` | functions | Stack/profile detection and resolution. |
| `ProfileSchema` | constant | Stack-profile zod schema. |
| `READINESS_ENGINE_VERSION` | constant | Readiness engine version marker. |
| `AckitError` | class | Typed error `extends Error { code: string; remediation?: string; cause?: unknown }`. Never a raw string. |
| `AckitErrorCode` | type | Union of stable codes (`CONFIG-*`, `SCAN-*`, `FS-*`, `POLICY-*`, `GRAPH-*`, `PACK-*`, `UNKNOWN`). |
| `AckitConfig` | type | Merged config (scan + context + policy + readiness + profile). |
| `InstructionGraph`, `InstructionNode`, `ProviderId`, `BuildGraphOptions` | types | Instruction model; `BuildGraphOptions` includes `signal?`, `codexGlobalDir?`, `maxTokenEstimatePerFile?`. |
| `Finding`, `ScanResult`, `ScanDiagnostic`, `ScanRule`, `Severity`, `ScanCategory` | types | Scanner model (SARIF-compatible). |
| `PackResult`, `PackManifestEntry` | types | Pack model (`ackit.pack.v0`). |
| `SkillRecord`, `SkillIssue` | types | Skills model. |


**Workflow contracts:**

| Symbol | Kind | Description |
|---|---|---|
| `TaskStore`, `TaskDoc`, `TaskMeta` | class/types | Docs-first task store (create/list/find/start/complete/archive/doctor); additive reference fields (`intentRef`, `specRefs`, `decisionRefs`, `planRef`). |
| `IntentStore`, `intentFingerprint`, `normalizeIntent` | class/functions | Intent artifacts (`docs/intent/`, `ackit.intent.v1`); machine-path-independent fingerprints. |
| `CheckpointStore`, `renderResumeContext`, `renderHandoffPack` | class/functions | Checkpoints (`ackit.checkpoint.v1`) + deterministic resume/handoff renderers. |
| `EvidenceStore`, `validateEvidence` | class/function | Evidence registry (`ackit.evidence.v2`) + completeness validation. |
| `VerdictStore`, `buildVerificationBundle` | class/function | Append-only verdicts (stored `ackit.verdict.v2`, state-bound; legacy `v1` readable) + deterministic state-bound verification bundles (`ackit.verification-bundle.v2`). |
| `computeStateBinding`, `compareStoredBinding`, `isBoundVerdict`, `StateBindingError` | functions/class | State-binding contract (ADR-0030): compute current binding, compare stored-vs-current freshness, narrow bound records. |
| `detectWorkflowDrift` | function | Deterministic drift findings (eight frozen codes). |
| `resolveAutonomy`, `resolveReview` | functions | Policy v2 risk-tiered autonomy + review resolution (deny wins). |
| `listRoles`, `loadRole` | functions | Portable role contracts (`ackit.role.v1`). |
| `WorkflowStore`, `BUILTIN_PROFILES`, `listWorkflowProfiles`, `requiredArtifacts` | class/constants | Workflow engine (`ackit.workflow.v1`); profiles are frozen catalogs. |

**Shared status and verification:**

| Symbol | Kind | Description |
|---|---|---|
| `assessVerdictIndependence`, `verdictContentDigest`, `projectVerdictAuthoring` | functions | Structural independence assessment + replay content digest (no identity crypto). |
| `buildHandoff`, `parseHandoffFile`, `validateHandoff`, `HandoffError`, `HANDOFF_SCHEMA_ID_V2` | functions/class/constant | Portable verification-bound handoff (`ackit.handoff.v2`); import validates read-only. |
| `buildStatusReport`, `renderStatusReport`, `STATUS_SCHEMA_ID` | functions/constant | Canonical read-only status projection (`ackit.status.v1`, same snapshot as CLI/MCP). |

Additional exported types (same allowlist): `RepositoryInspection`,
`BuiltHandoff`, `HandoffV2`, `ValidatedHandoff`, `Checkpoint`, `NextAction`,
`AnalyzeOptions`, `OptimizeSuggestion`, `DriftFinding`, `DriftFindingCode`,
`EffectiveStackInfo`, `ProvenanceEntry`, `EvidenceRegistry`, `EvidenceType`,
`IntentDoc`, `IntentMeta`, `EffectiveRulePack`, `RulePackV1`, `RuleV1`,
`ResolvedAutonomy`, `TierDecision`, `RoleContract`, `StatusNextAction`,
`StatusReport`, `Profile`, `ProfileDiagnostic`,
`ProfileId`, `ProfileProvider`, `ResolvedProfile`, `CategoryId`,
`CategoryReport`, `Deduction`, `ReadinessInputs`, `ReadinessOptions`,
`ScoreReport`, `ReadinessSeverity`, `BindingComponentName`, `BoundVerdict`,
`ComputedStateBinding`, `IndependenceAssessment`, `IndependenceBasis`,
`StateBindingComponents`, `Verdict`, `VerdictFreshness`, `VerdictRecord`,
`WorkflowStateLoaded`.

Additions require ADR + contract test update; the allowlist test fails on accidental export.

## Package contract

- `package.json` `type: "module"`, `sideEffects: false`, `engines.node >=22`, `exports: { ".": {...}, "./mcp": {...} }` only.
- Importing `@cynrath/agent-context-kit` has no side effects (no timers, servers, FS touches). `sideEffects:false` enables tree-shaking.
- No `process.exit` is ever called from SDK code; CLI maps `ScanResult`/`AckitError` to `EXIT_CODES` and owns `process.exit`.
- CJS consumers: use dynamic `await import("@cynrath/agent-context-kit")` (ESM-only, no CJS shim shipped).

## Error model

For scanning, packs, graphs, skills and rule-pack loading, `root` is a descriptor
`{ canonicalPath: string }` (`RepositoryRoot`), not a path string: this applies to
`scanRepository`, `buildContextPack`, `buildInstructionGraph`, `analyzeOptimize`,
`validateSkills`, and `loadRulePacks`. The exceptions are `loadAckitConfig` and
`inspectRepository`, which take a plain string path. Resolve descriptors with Node's `realpath`:

```js
import { realpath } from "node:fs/promises";
const root = { canonicalPath: await realpath(process.cwd()) };
```

`scanRepository` runs built-in rules plus `opts.extraRules` through the shared
pipeline. It does not load `ackit.yml` or apply its external policy chain;
configured CLI/MCP scans add that orchestration. Supply explicit limits and
exclusions when embedding the lower-level SDK scanner.

```ts
import { AckitError, scanRepository } from "@cynrath/agent-context-kit";
import { realpath } from "node:fs/promises";
const root = { canonicalPath: await realpath(process.cwd()) };
const signal = new AbortController().signal;
try {
  const result = await scanRepository(root, { signal });
} catch (e) {
  if (e instanceof DOMException && e.name === "AbortError") {
    console.log("aborted");
  } else if (e instanceof AckitError) {
    console.error(e.code, e.message, e.remediation);
  } else if (e instanceof Error) {
    console.error("unexpected", e.message);
  }
}
```

Stable codes: `CONFIG-UNKNOWN-KEY` (did-you-mean hint in `remediation`), `CONFIG-YAML-SYNTAX`, `SCAN-CONTRACT-ERROR`, etc. Raw string throws never occur (grep-gated).

## Cancellation (AbortSignal)

The scanning, context-pack and instruction-graph entries accept
`{ signal?: AbortSignal }` and reject with `DOMException { name:"AbortError" }`
within 200ms when `signal.aborted` is true before the call. Mid-flight cancellation
is cooperative at scan batches, pack checkpoints and graph file boundaries;
it is not a fixed wall-clock guarantee for arbitrary caller-supplied rules.

```ts
import { scanRepository } from "@cynrath/agent-context-kit";
import { realpath } from "node:fs/promises";
const root = { canonicalPath: await realpath(process.cwd()) };
const ac = new AbortController();
setTimeout(() => ac.abort(), 10);
try {
  const result = await scanRepository(root, { signal: ac.signal });
  console.log(result.findings.length);
} catch (e) {
  if (e instanceof DOMException && e.name === "AbortError") console.log("aborted");
}
```

Pattern reused from `buildContextPack` checkpoints (6 checkpoints) and `runScan` batch loop.

## Examples

- `examples/sdk-consumer.mjs` — minimal ESM import smoke (isolated tarball install validated).
- Integration tests: `tests/integration/sdk-cancellation.test.ts` proves abort <200ms.

## Compatibility

Pre-1.0 policy: minor may **add** (not remove) symbols; additive fields have defaults. `ackit.yml` v1 files remain valid under v2 (defaults for `readiness`/`profile`/`rulePacks`). At 1.0 the frozen core in ADR-0044 (CLI commands/exit codes, these SDK exports, MCP tool schemas, `ackit.*` wire versions, config/policy contracts) applies: removals or breaking changes require a new major version or a superseding ADR.

## MCP / Action / Dashboard / VS Code reuse

All share this SDK; direct `src/core` imports from `src/cli`/`src/mcp` for scanner pipeline are considered internal implementation of the package (external consumers must not import `src/core`). The public boundary is `src/index.ts`.

