import { createHash } from "node:crypto";
import { promises as fsp } from "node:fs";
import picomatch from "picomatch";
import { estimateTokens } from "../../shared/tokens.js";
import { getPackageIdentity } from "../../shared/version.js";
import type { RepositoryRoot } from "../filesystem/root.js";
import { collectScanTargets } from "../filesystem/scan-targets.js";
import { decodedJsonGateLines } from "../scanner/decoded-json.js";
import {
  ackit001TokenFormats,
  ackit002PrivateKeyBlock,
  ackit003GenericCredentialAssignment,
  ackit004ConnectionString,
  CREDENTIAL_FIELD_END,
} from "../scanner/rules/secret-rules.js";
import type { FindingDraft, ScanRule } from "../scanner/types.js";

export const PACK_SCHEMA_VERSION = "ackit.pack.v0";
export const PACK_PREAMBLE_LABEL = "token counts are estimates";
/** Stable abort message surfaced when a pack is cancelled mid-flight. */
export const PACK_ABORTED_MESSAGE = "context pack aborted";
/**
 * Stable manifest reason prefix (REQ-GOV-007) recorded when a candidate file
 * cannot be read at pack time. The parenthesized suffix is a deterministic
 * errno category (e.g. ENOENT, EACCES) or "unknown" — never a raw message,
 * absolute path, or secret content.
 */
export const PACK_READ_FAILED_REASON = "pack-read-failed";

/** Ranking weight table (REQ-CTX-003 / ADR-0012) — transparent and documented. */
export const RANKING_WEIGHTS = {
  explicitInclude: 100,
  changed: 60,
  activeTaskRef: 50,
  instructionScope: 40,
  importProximity: 30,
  readmeArchRelevance: 20,
  baseByType: 10,
  sizePenaltyPer4k: 5,
  sizePenaltyCap: 40,
  /** Task-aware ranking (TASK-0049 / ADR-0027 §5): declared task scope. */
  taskDeclaredScope: 80,
  /** Task-aware ranking: files referenced by task/intent/plan/evidence docs. */
  taskReference: 70,
  /**
   * Completed-task history penalty: archived task records often share the
   * instruction-scope path weight, so at constrained budgets they crowded
   * out active instructions/source (measured 86–100% of pack file tokens
   * on real repos). The penalty drops them below skills/active material;
   * explicit includes and task references still outrank it, and large
   * budgets still include history when it fits.
   */
  archivedHistoryPenalty: 60,
} as const;

const ABSOLUTE_PATH_PATTERNS: readonly RegExp[] = [
  /\b[A-Z]:\\(?:Users|Documents and Settings)\\[^\s"'`)\]]*/g,
  /\/home\/[^\s/"'`)\]]+/g,
  /\/Users\/[^\s/"'`)\]]+/g,
];

/**
 * Scrub machine-local absolute paths (REQ-GOV-004) — the shared G4
 * scrubber behind pack rendering, exported for handoff redaction
 * (TASK-0082): same patterns, same `<local-path>` marker, counted so the
 * redaction manifest can state exactly what was scrubbed. Deterministic.
 */
export function scrubAbsolutePaths(content: string): { content: string; scrubbed: number } {
  let scrubbed = 0;
  let next = content;
  for (const pattern of ABSOLUTE_PATH_PATTERNS) {
    next = next.replace(pattern, () => {
      scrubbed += 1;
      return "<local-path>";
    });
  }
  return { content: next, scrubbed };
}

/**
 * Canonical secret safety gate for emitted artifacts.
 *
 * Single source of truth: the SAME catalog rules that power `ackit scan`
 * (ACKIT001 token shapes, ACKIT002 private keys, ACKIT003 credential
 * assignments, ACKIT004 connection strings) evaluate candidate content AND
 * every emitted surface. No parallel/divergent detection list exists.
 */
export const PACK_SECRET_GATE_RULES: readonly ScanRule[] = [
  ackit001TokenFormats,
  ackit002PrivateKeyBlock,
  ackit003GenericCredentialAssignment,
  ackit004ConnectionString,
];

function runSecretGate(content: string, rules = PACK_SECRET_GATE_RULES): string[] {
  const hits: string[] = [];
  for (const rule of rules) {
    try {
      if (rule.evaluate({ relativePath: "(gate)", content }).some((_draft: FindingDraft) => true)) {
        hits.push(rule.id);
      }
    } catch {
      // A rule failing must never open the gate; treat as hit defensively.
      hits.push(rule.id);
    }
  }
  return hits;
}

/**
 * Second gate pass over decoded JSON lines (shared helper in
 * scanner/decoded-json.ts — same decoding the scanner pipeline uses, so
 * scan and pack agree on JSON-container content).
 */
function runSecretGateWithDecodedJson(content: string): string[] {
  const hits = runSecretGate(content);
  if (hits.length > 0) return hits;
  const decoded = decodedJsonGateLines(content);
  if (decoded.length === 0) return hits;
  return runSecretGate(decoded.join("\n"));
}

export interface PackManifestEntry {
  relativePath: string;
  action: "included" | "excluded" | "scrubbed" | "context-section";
  reason: string;
  estimatedTokens: number;
  sha256: string;
  bytes: number;
}

/** Canonical context sections required by REQ-CTX-001 (deterministic order). */
export interface PackContextSection {
  id:
    | "instruction-graph"
    | "active-tasks"
    | "skills-catalog"
    | "policy-summary"
    | "repository-metadata"
    | "task-resume";
  title: string;
  body: string;
}

export interface BuildPackOptions {
  maxTokens?: number | undefined;
  userExcludeGlobs?: readonly string[] | undefined;
  includeGlobs?: readonly string[] | undefined;
  /** Restrict file candidates to exactly this set (git-changed mode). */
  restrictToFiles?: readonly string[] | undefined;
  activeTaskContent?: string | undefined;
  instructionReferenceTargets?: readonly string[] | undefined;
  limits?: import("../filesystem/types.js").TraversalLimits | undefined;
  /** REQ-CTX-001 canonical context sections, pre-rendered by the caller. */
  contextSections?: readonly PackContextSection[] | undefined;
  /** Cancellation signal (REQ-MCP-004 / audit 6C). */
  signal?: AbortSignal | undefined;
  /** Provider-aware profile (TASK-0010): when present, ranking and budget adjust. */
  profile?:
    | import("../profiles/types.js").ResolvedProfile
    | import("../profiles/types.js").Profile
    | undefined;
  /**
   * Manifest verbosity (TASK-0118): "full" preserves the exact contract
   * (per-entry reason + sha256 for all 1000+ scanned files); "compact"
   * keeps identity fields only and replaces the hashes with a single
   * manifest digest for drill-down verification. Default "full".
   */
  manifest?: "full" | "compact" | undefined;
  /**
   * Task-aware ranking context (TASK-0049 / ADR-0027 §5), precomputed by the
   * caller: declared scope globs from the task doc, reference paths from
   * intent/plan/spec/evidence/checkpoint material, and the changed-file boost.
   * Deterministic; no embeddings or semantic retrieval.
   */
  taskContext?: TaskPackContext | undefined;
}

/** Deterministic task-aware ranking inputs (ADR-0027 §5). */
export interface TaskPackContext {
  /** Declared affected-area globs from the task's `## Affected files` section. */
  declaredScopeGlobs: readonly string[];
  /** Concrete reference paths from task/intent/plan/spec/evidence docs. */
  referencePaths: readonly string[];
  /** Changed files to boost (git working set at pack time). */
  changedFiles?: readonly string[] | undefined;
}

export interface PackResult {
  format: "markdown" | "json";
  markdown: string;
  json: string;
  manifest: PackManifestEntry[];
  totalIncludedTokens: number;
  maxTokens: number;
  profile?: { requested: string | null; resolved: string; source: string } | undefined;
}

/**
 * Deterministic, budgeted context pack (REQ-CTX-001..004).
 *
 * Safety gates, in order:
 *   G1 binary content excluded via the CANONICAL filesystem classifier
 *      (extension-agnostic; unknown-extension binaries included in that);
 *   G2 secret detection delegated to the canonical catalog rules — a file
 *      matching any secret rule is excluded with the rule ids in the reason;
 *   G3 content-hash dedupe over eligible scored candidates (highest score
 *      wins each hash; an excluded file never claims a hash);
 *   G4 machine-local absolute paths scrubbed to `<local-path>`.
 * The same secret rules re-verify every EMITTED surface as a final guard.
 * Same repo+config ⇒ byte-identical output (no timestamps in contract).
 */
export async function buildContextPack(
  root: RepositoryRoot,
  options: BuildPackOptions & { format?: "markdown" | "json" | undefined } = {},
): Promise<PackResult> {
  const signal = options.signal;
  // Checkpoint 1: before discovery.
  if (signal?.aborted) throw new DOMException(PACK_ABORTED_MESSAGE, "AbortError");
  const profileData = options.profile as unknown as
    | {
        resolved?: import("../profiles/types.js").Profile;
        provider?: string;
        contextBudget?: { maxTokens: number };
      }
    | undefined;
  const profileBudget =
    profileData !== undefined
      ? "resolved" in profileData && profileData.resolved !== undefined
        ? (profileData.resolved as import("../profiles/types.js").Profile).contextBudget.maxTokens
        : (profileData as import("../profiles/types.js").Profile).contextBudget?.maxTokens
      : undefined;
  const maxTokens = options.maxTokens ?? profileBudget ?? 100_000;
  const collection = await collectScanTargets(root, {
    skipClassification: false,
    // Audit run-1 fix: the declared traversal envelope must actually bind
    // discovery — previously every repo file was read, hashed, and retained
    // before the token budget ran, so untrusted repo size directly drove
    // operator memory/CPU/time.
    limits: options.limits,
    userExcludeGlobs: options.userExcludeGlobs,
  });
  // Checkpoint 2: after discovery, before any content work.
  if (signal?.aborted) throw new DOMException(PACK_ABORTED_MESSAGE, "AbortError");

  const includeMatch =
    options.includeGlobs && options.includeGlobs.length > 0
      ? picomatch([...options.includeGlobs], { dot: true })
      : null;
  const restrictSet =
    options.restrictToFiles === undefined
      ? null
      : new Set(options.restrictToFiles.map((file) => file.split("\\").join("/")));
  const instructionRefs = new Set((options.instructionReferenceTargets ?? []).map(toPosix));
  const activeTaskText = options.activeTaskContent ?? "";
  // Task-aware ranking inputs (TASK-0049): declared-scope matcher and reference
  // set — pure deterministic signals, no semantic retrieval (ADR-0027 §5).
  const taskDeclaredMatch =
    options.taskContext !== undefined && options.taskContext.declaredScopeGlobs.length > 0
      ? picomatch([...options.taskContext.declaredScopeGlobs], { dot: true })
      : null;
  const taskReferenceSet = new Set((options.taskContext?.referencePaths ?? []).map(toPosix));
  const taskChangedSet = new Set((options.taskContext?.changedFiles ?? []).map(toPosix));

  const scored: Scored[] = [];
  const manifestDraft: PackManifestEntry[] = [];

  // ---- Canonical context sections first (REQ-CTX-001), budget-prioritized.
  let usedTokens = 0;
  const sectionBodies = new Map<string, string>();
  for (const section of options.contextSections ?? []) {
    // Checkpoint 3: per context section.
    if (signal?.aborted) throw new DOMException(PACK_ABORTED_MESSAGE, "AbortError");
    const tokens = estimateTokens(section.body);
    const rel = `(context)/${section.id}`;
    if (usedTokens + tokens <= maxTokens) {
      usedTokens += tokens;
      sectionBodies.set(rel, section.body);
      manifestDraft.push({
        relativePath: rel,
        action: "context-section",
        reason: `REQ-CTX-001 canonical context section (${section.title})`,
        estimatedTokens: tokens,
        sha256: createHash("sha256").update(section.body).digest("hex"),
        bytes: Buffer.byteLength(section.body),
      });
    } else {
      manifestDraft.push({
        relativePath: rel,
        action: "excluded",
        reason: `budget exhausted (needs ${tokens}, remaining ${maxTokens - usedTokens})`,
        estimatedTokens: tokens,
        sha256: createHash("sha256").update(section.body).digest("hex"),
        bytes: Buffer.byteLength(section.body),
      });
    }
  }

  for (const target of collection.targets) {
    // Checkpoint 4: per candidate, before read.
    if (signal?.aborted) throw new DOMException(PACK_ABORTED_MESSAGE, "AbortError");
    // G1: binary exclusion via the CANONICAL classifier (extension-agnostic).
    if (target.kind !== "text") {
      manifestDraft.push({
        relativePath: target.relativePath,
        action: "excluded",
        reason: "binary content excluded by canonical classifier",
        estimatedTokens: 0,
        sha256: createHash("sha256").update(`${target.relativePath}:binary`).digest("hex"),
        bytes: target.sizeBytes,
      });
      continue;
    }

    let content: string;
    try {
      content = await fsp.readFile(target.absolutePath, "utf8");
    } catch (error) {
      // REQ-GOV-007: a candidate read failure is never silent — it becomes an
      // explicit manifest exclusion record with a stable errno category and a
      // repo-relative path only. The pack continues with the remaining set.
      manifestDraft.push({
        relativePath: target.relativePath,
        action: "excluded",
        reason: `${PACK_READ_FAILED_REASON} (${readFailureCategory(error)})`,
        estimatedTokens: 0,
        sha256: createHash("sha256").update(`${target.relativePath}:unreadable`).digest("hex"),
        bytes: target.sizeBytes,
      });
      continue;
    }
    // Checkpoint 5: after each expensive read.
    if (signal?.aborted) throw new DOMException(PACK_ABORTED_MESSAGE, "AbortError");

    // G2: canonical catalog secret gate (single source of truth with scan),
    // plus a decoded-JSON pass for candidates that parse as JSON containers.
    const secretRuleIds = runSecretGateWithDecodedJson(content);
    if (secretRuleIds.length > 0) {
      manifestDraft.push({
        relativePath: target.relativePath,
        action: "excluded",
        reason: `potential secret detected (${secretRuleIds.join(", ")})`,
        estimatedTokens: 0,
        sha256: createHash("sha256").update(content).digest("hex"),
        bytes: Buffer.byteLength(content),
      });
      continue;
    }

    const hash = createHash("sha256").update(content).digest("hex");

    // Restrictive git-changed mode: candidates limited to the changed set.
    // This eligibility filter runs BEFORE content-hash dedupe (G3 below) so
    // an out-of-scope file can never claim a hash and thereby exclude an
    // eligible file with identical content (TASK-0173).
    if (restrictSet !== null && !restrictSet.has(target.relativePath)) {
      manifestDraft.push({
        relativePath: target.relativePath,
        action: "excluded",
        reason: "outside requested changed-file set",
        estimatedTokens: 0,
        sha256: hash,
        bytes: Buffer.byteLength(content),
      });
      continue;
    }

    // G4: scrub machine-local absolute paths (REQ-GOV-004) via the
    // shared scrubber (same patterns/marker as handoff redaction).
    const scrubResult = scrubAbsolutePaths(content);
    content = scrubResult.content;
    const scrubbed = scrubResult.scrubbed;

    // The documented `changed` weight applies once per file, however the
    // changed signal arrives (restrict set and/or task-changed set can
    // describe the same git working set; see docs/concepts/context-budget.md).
    const isChanged =
      (restrictSet !== null && restrictSet.has(target.relativePath)) ||
      taskChangedSet.has(target.relativePath);

    let score =
      (includeMatch?.(target.relativePath) ? RANKING_WEIGHTS.explicitInclude : 0) +
      (isChanged ? RANKING_WEIGHTS.changed : 0) +
      (taskDeclaredMatch?.(target.relativePath) === true ? RANKING_WEIGHTS.taskDeclaredScope : 0) +
      (taskReferenceSet.has(target.relativePath) ? RANKING_WEIGHTS.taskReference : 0) +
      (activeTaskText.length > 0 && activeTaskText.includes(target.relativePath)
        ? RANKING_WEIGHTS.activeTaskRef
        : 0) +
      (isInstructionScope(target.relativePath) ? RANKING_WEIGHTS.instructionScope : 0) +
      (instructionRefs.has(target.relativePath) ? RANKING_WEIGHTS.importProximity : 0) +
      (isReadmeOrArchitecture(target.relativePath) ? RANKING_WEIGHTS.readmeArchRelevance : 0) +
      typeWeight(target.relativePath);

    // Profile includePriority adjustment
    if (profileData !== undefined) {
      const includePriority = (
        "resolved" in profileData && profileData.resolved !== undefined
          ? (profileData.resolved as import("../profiles/types.js").Profile).contextBudget
              .includePriority
          : (profileData as import("../profiles/types.js").Profile).contextBudget?.includePriority
      ) as Record<string, number> | undefined;
      if (includePriority) {
        const basename = target.relativePath.split("/").pop() ?? target.relativePath;
        let weight: number | undefined;
        if (includePriority[target.relativePath] !== undefined)
          weight = includePriority[target.relativePath];
        else if (includePriority[basename] !== undefined) weight = includePriority[basename];
        else {
          // glob match via picomatch
          for (const [pattern, w] of Object.entries(includePriority)) {
            if (pattern.includes("*") || pattern.includes("?")) {
              try {
                if (
                  picomatch(pattern, { dot: true })(target.relativePath) ||
                  picomatch(pattern, { dot: true })(basename)
                ) {
                  weight = w;
                  break;
                }
              } catch {
                // ignore invalid pattern
              }
            }
          }
        }
        if (weight !== undefined) {
          const multiplier = Math.max(0.5, Math.min(2.0, 1 + weight * 0.1));
          score = Math.round(score * multiplier);
        }
      }
    }

    const penalty = Math.min(
      Math.floor(Buffer.byteLength(content) / 4096) * RANKING_WEIGHTS.sizePenaltyPer4k,
      RANKING_WEIGHTS.sizePenaltyCap,
    );
    const archivedPenalty = target.relativePath.startsWith("docs/tasks/archive/")
      ? RANKING_WEIGHTS.archivedHistoryPenalty
      : 0;

    scored.push({
      relativePath: target.relativePath,
      content,
      score: score - penalty - archivedPenalty,
      tokens: estimateTokens(content),
      hash,
      bytes: Buffer.byteLength(content),
      scrubbed,
    });
  }

  scored.sort((a, b) => b.score - a.score || (a.relativePath < b.relativePath ? -1 : 1));
  // Checkpoint 6: after ranking, before budget selection and rendering.
  if (signal?.aborted) throw new DOMException(PACK_ABORTED_MESSAGE, "AbortError");

  // G3: content-hash dedupe over ELIGIBLE scored candidates only. The sort
  // above makes the winner deterministic: highest score wins each hash,
  // ties break by ascending path. Losers get one manifest entry each and
  // never consume budget (TASK-0173).
  const deduped: Scored[] = [];
  const winnerByHash = new Map<string, string>();
  for (const candidate of scored) {
    const winner = winnerByHash.get(candidate.hash);
    if (winner !== undefined) {
      manifestDraft.push({
        relativePath: candidate.relativePath,
        action: "excluded",
        reason: `duplicate of ${winner}`,
        estimatedTokens: 0,
        sha256: candidate.hash,
        bytes: candidate.bytes,
      });
      continue;
    }
    winnerByHash.set(candidate.hash, candidate.relativePath);
    deduped.push(candidate);
  }

  const included: Scored[] = [];
  for (const candidate of deduped) {
    if (usedTokens + candidate.tokens <= maxTokens) {
      included.push(candidate);
      usedTokens += candidate.tokens;
      // One manifest entry per candidate: a scrubbed file is included in
      // scrubbed form, so its single entry carries the scrubbed action and
      // reason instead of a second contradictory included/excluded entry.
      manifestDraft.push({
        relativePath: candidate.relativePath,
        action: candidate.scrubbed > 0 ? "scrubbed" : "included",
        reason:
          candidate.scrubbed > 0
            ? `${candidate.scrubbed} machine-local absolute path(s) scrubbed; score ${candidate.score}`
            : `score ${candidate.score}`,
        estimatedTokens: candidate.tokens,
        sha256: candidate.hash,
        bytes: candidate.bytes,
      });
    } else {
      manifestDraft.push({
        relativePath: candidate.relativePath,
        action: "excluded",
        // Preserve the scrubbing fact on the single entry even when the
        // file is not emitted (nothing leaks either way): consumers can
        // still tell the candidate contained machine-local paths.
        reason:
          candidate.scrubbed > 0
            ? `budget exhausted (needs ${candidate.tokens}, remaining ${maxTokens - usedTokens}); ${candidate.scrubbed} machine-local absolute path(s) scrubbed`
            : `budget exhausted (needs ${candidate.tokens}, remaining ${maxTokens - usedTokens})`,
        estimatedTokens: candidate.tokens,
        sha256: candidate.hash,
        bytes: candidate.bytes,
      });
    }
  }

  const manifest = finalizeManifest(manifestDraft);
  const identity = getPackageIdentity();
  // Build profile trace for JSON & result
  let profileTrace: { requested: string | null; resolved: string; source: string } | undefined;
  if (profileData !== undefined) {
    if ("resolved" in profileData && profileData.resolved !== undefined) {
      const rp = profileData as import("../profiles/types.js").ResolvedProfile;
      profileTrace = { requested: rp.requested, resolved: rp.resolved.name, source: rp.source };
    } else {
      const p = profileData as import("../profiles/types.js").Profile;
      profileTrace = { requested: p.name, resolved: p.name, source: "cli" };
    }
  }
  const markdown = renderMarkdown(identity.version, maxTokens, usedTokens, sectionBodies, included);
  const manifestMode = options.manifest ?? "full";
  const json = renderJson(
    identity.version,
    maxTokens,
    usedTokens,
    manifest,
    sectionBodies,
    included,
    profileTrace,
    manifestMode,
  );

  // Final defense-in-depth: the same catalog rules verify EMITTED surfaces.
  assertNoSecretShapes(markdown);
  assertNoJsonSecretShapes(json);

  return {
    format: options.format ?? "markdown",
    markdown,
    json,
    manifest,
    totalIncludedTokens: usedTokens,
    maxTokens,
    profile: profileTrace,
  };
}

interface Scored {
  relativePath: string;
  content: string;
  score: number;
  tokens: number;
  hash: string;
  bytes: number;
  scrubbed: number;
}

function isInstructionScope(relativePath: string): boolean {
  return (
    /^(AGENTS|CLAUDE|GEMINI)\.md$/.test(relativePath) ||
    relativePath.startsWith(".agents/") ||
    relativePath.startsWith(".github/") ||
    relativePath.startsWith("docs/tasks/")
  );
}

function isReadmeOrArchitecture(relativePath: string): boolean {
  const base = relativePath.split("/").pop() ?? "";
  return (
    /^(README\.md|ARCHITECTURE\.md|CONTRIBUTING\.md)$/i.test(base) ||
    relativePath.startsWith("docs/")
  );
}

function typeWeight(relativePath: string): number {
  if (/\.md$/i.test(relativePath)) return RANKING_WEIGHTS.baseByType;
  if (/\.(ts|tsx|js|mjs|cjs|py|go|rs|java|cs)$/.test(relativePath)) return 8;
  if (/\.(json|ya?ml|toml)$/.test(relativePath)) return 6;
  return 2;
}

function finalizeManifest(draft: readonly PackManifestEntry[]): PackManifestEntry[] {
  return [...draft].sort((a, b) =>
    a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0,
  );
}

function renderMarkdown(
  version: string,
  maxTokens: number,
  used: number,
  sections: Map<string, string>,
  files: readonly Scored[],
): string {
  const lines: string[] = [
    "# ACKit Context Pack",
    "",
    `ackit ${version}; budget ${used}/${maxTokens} tokens (${PACK_PREAMBLE_LABEL}).`,
    "",
  ];
  for (const [rel, body] of sections) {
    lines.push(`## ${rel}`, "", body.trim(), "");
  }
  for (const item of files) {
    lines.push(
      `## ${item.relativePath}`,
      "",
      "````",
      item.content.replace(/````/g, "`'`'`'"),
      "````",
      "",
    );
  }
  return lines.join("\n");
}

function renderJson(
  version: string,
  maxTokens: number,
  used: number,
  manifest: readonly PackManifestEntry[],
  sections: Map<string, string>,
  files: readonly Scored[],
  profile: { requested: string | null; resolved: string; source: string } | undefined,
  manifestMode: "full" | "compact",
): string {
  const contextSectionEntries = [...sections.entries()].map(([rel, body]) => ({
    id: rel.replace("(context)/", ""),
    content: body,
    estimatedTokens: estimateTokens(body),
    sha256: createHash("sha256").update(body).digest("hex"),
  }));
  const fileEntries = files.map((f) => ({
    relativePath: f.relativePath,
    content: f.content,
    estimatedTokens: f.tokens,
    sha256: f.hash,
    bytes: f.bytes,
  }));
  const counts = { included: 0, excluded: 0, scrubbed: 0, contextSection: 0 };
  for (const entry of manifest) {
    if (entry.action === "included") counts.included++;
    else if (entry.action === "excluded") counts.excluded++;
    else if (entry.action === "scrubbed") counts.scrubbed++;
    else counts.contextSection++;
  }
  const manifestPayload =
    manifestMode === "compact"
      ? {
          mode: "compact" as const,
          digest: createHash("sha256").update(JSON.stringify(manifest)).digest("hex"),
          counts,
          entries: manifest.map((entry) => ({
            relativePath: entry.relativePath,
            action: entry.action,
            estimatedTokens: entry.estimatedTokens,
            bytes: entry.bytes,
          })),
        }
      : manifest;
  return `${JSON.stringify(
    {
      schemaVersion: PACK_SCHEMA_VERSION,
      tool: "ackit",
      version,
      budget: { maxTokens, totalIncludedTokens: used, estimator: PACK_PREAMBLE_LABEL },
      ...(profile ? { profile } : {}),
      contextSections: contextSectionEntries,
      files: fileEntries,
      manifest: manifestPayload,
    },
    null,
    2,
  )}\n`;
}

/**
 * Real guard: runs the CANONICAL secret catalog over emitted output. Throws
 * if any secret-shaped value leaked past the exclusion gates.
 */
export function assertNoSecretShapes(emitted: string): void {
  const hits = runSecretGate(emitted);
  if (hits.length > 0) {
    throw new Error(`internal error: secret-shaped value reached pack output (${hits.join(", ")})`);
  }
}

/**
 * Scan the exact string tokens of the emitted JSON, including keys and
 * duplicate fields on import. Do not treat JSON escapes as source syntax.
 * Preserve key/value adjacency for credential fields and keep raw text
 * checks for the other catalog rules. Invalid JSON fails closed.
 */
export function assertNoJsonSecretShapes(json: string): void {
  try {
    JSON.parse(json);
  } catch {
    throw new Error("invalid JSON at pack safety gate");
  }
  const lines: string[] = [];
  let key: string | undefined;
  const field = /\s*:\s*(?=["\d-])/y;
  for (const token of json.matchAll(/"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) {
    const raw = token[0];
    const value: string = raw.startsWith('"') ? JSON.parse(raw) : raw;
    lines.push(value);
    if (key !== undefined) {
      lines.push(`${key}: ${raw.startsWith('"') ? JSON.stringify(value) : raw}`);
      key = undefined;
    }
    const after = token.index + raw.length;
    field.lastIndex = after;
    if (field.test(json) && CREDENTIAL_FIELD_END.test(value)) {
      key = value;
    }
  }
  // Second decoding level: a decoded string value that is itself a JSON
  // container (e.g. a .json candidate embedded as pack file content) gets
  // its string keys/values re-checked, so escape-obfuscated assignments
  // cannot hide behind one encoding level.
  const decodedExtra: string[] = [];
  for (const line of lines) decodedExtra.push(...decodedJsonGateLines(line));
  if (decodedExtra.length > 0) lines.push(...decodedExtra);
  assertNoSecretShapes(lines.join("\n"));
  const otherHits = runSecretGate(
    json,
    PACK_SECRET_GATE_RULES.filter((rule) => rule !== ackit003GenericCredentialAssignment),
  );
  if (otherHits.length > 0) {
    throw new Error(
      `internal error: secret-shaped value reached pack output (${otherHits.join(", ")})`,
    );
  }
}

function toPosix(value: string): string {
  return value.split("\\").join("/");
}

/** Deterministic errno category for a read failure (never a raw message). */
function readFailureCategory(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | null | undefined)?.code;
  return typeof code === "string" && code.length > 0 ? code : "unknown";
}
