import { createHash } from "node:crypto";
import type { RepositoryRoot } from "../filesystem/root.js";
import { collectScanTargets } from "../filesystem/scan-targets.js";
import { DEFAULT_CONCURRENCY } from "../filesystem/types.js";
import { collectDecodedSecretDrafts } from "./decoded-json.js";
import { readInlineSuppressions } from "./inline-suppressions.js";
import { computeFingerprint, redactEvidence } from "./redact.js";
import { SUPPRESSION_ADVISORY_ID } from "./rules/catalog.js";
import type { Finding, FindingDraft, ScanDiagnostic, ScanResult, ScanRule } from "./types.js";
import { FindingSchema } from "./types.js";

export interface ScanPipelineOptions {
  rules: readonly ScanRule[];
  limits?: import("../filesystem/types.js").TraversalLimits | undefined;
  userExcludeGlobs?: readonly string[] | undefined;
  signal?: AbortSignal | undefined;
  /** Batch size for file evaluation (deterministic order preserved). */
  concurrency?: number | undefined;
  /** Incremental mode: restrict evaluation to these repo-relative paths. */
  filterPaths?: ReadonlySet<string> | undefined;
  /**
   * Cache hot path (audit item 10): when set, unchanged files with valid
   * cache entries skip rule evaluation entirely. Key = content hash +
   * config digest + policy digest + rule schema + engine version.
   */
  cache?:
    | {
        root: RepositoryRoot;
        configDigest: string;
        policyDigest: string;
        /**
         * Repo-shipped (git-tracked) cache keys to distrust, hoisted to one
         * git call per scan by the caller. `null` = git could not answer
         * (fail closed); omitted = memoized per-root fallback in cacheGet.
         */
        repoShippedKeys?: ReadonlySet<string> | null | undefined;
      }
    | undefined;
}

interface LineColumn {
  line: number;
  column: number;
}

/**
 * Scan pipeline (REQ-SCAN-001): discovery → ignore/filter → text/binary →
 * bounded parallel rule evaluation → normalize (redact at construction) →
 * fingerprint → deterministic sort (relativePath → ruleId → line → column).
 * Cancellation keeps the result structurally valid with aborted=true.
 */
export async function runScan(
  root: RepositoryRoot,
  options: ScanPipelineOptions,
): Promise<ScanResult> {
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY);
  const diagnostics: ScanDiagnostic[] = [];
  const findings: Finding[] = [];
  const knownRules = new Set(options.rules.map((rule) => rule.id));
  let filesScanned = 0;
  let aborted = false;

  const collection = await collectScanTargets(root, {
    limits: options.limits,
    userExcludeGlobs: options.userExcludeGlobs,
  });
  diagnostics.push(...collection.diagnostics);
  const filterPaths = options.filterPaths;
  // Audit item 6: undefined = full scan; defined (even empty) = restrict to set.
  const inFilter = (relativePath: string): boolean =>
    filterPaths === undefined || filterPaths.has(relativePath);

  // Binary-classified files are skipped by design; the decision is surfaced
  // as a diagnostic instead of silence (classifier owns the call, REQ-FS-004).
  for (const target of collection.targets) {
    if (target.kind !== "text" && inFilter(target.relativePath)) {
      diagnostics.push({
        code: "SCAN-BINARY-SKIPPED",
        message:
          "file classified as binary by content sniffing; text rules not applied (unknown extensions are always content-scanned)",
        relativePath: target.relativePath,
      });
    }
  }
  if (options.signal?.aborted) {
    return { findings, diagnostics, filesScanned, aborted: true };
  }

  const textTargets = collection.targets.filter(
    (target) => target.kind === "text" && inFilter(target.relativePath),
  );

  for (let offset = 0; offset < textTargets.length; offset += concurrency) {
    if (options.signal?.aborted) {
      aborted = true;
      break;
    }
    const batch = textTargets.slice(offset, offset + concurrency);
    const batchResults = await Promise.all(
      batch.map((target) => evaluateTarget(target, options.rules, knownRules, options.cache)),
    );
    for (const result of batchResults) {
      filesScanned += 1;
      findings.push(...result.findings);
      diagnostics.push(...result.diagnostics);
    }
  }

  if (options.signal?.aborted && !aborted) {
    aborted = true;
  }

  sortFindings(findings);
  return { findings, diagnostics, filesScanned, aborted };
}

function sortFindings(findings: Finding[]): void {
  findings.sort((a, b) => {
    if (a.relativePath !== b.relativePath) return a.relativePath < b.relativePath ? -1 : 1;
    if (a.ruleId !== b.ruleId) return a.ruleId < b.ruleId ? -1 : 1;
    if (a.line !== b.line) return a.line - b.line;
    return a.column - b.column;
  });
}

async function evaluateTarget(
  target: { relativePath: string; absolutePath: string; kind: string },
  rules: readonly ScanRule[],
  knownRules: ReadonlySet<string>,
  cache?:
    | {
        root: RepositoryRoot;
        configDigest: string;
        policyDigest: string;
        repoShippedKeys?: ReadonlySet<string> | null | undefined;
      }
    | undefined,
): Promise<{ findings: Finding[]; diagnostics: ScanDiagnostic[] }> {
  const findings: Finding[] = [];
  const diagnostics: ScanDiagnostic[] = [];
  let content: string;
  try {
    const raw = await import("node:fs/promises");
    const buffer = await raw.readFile(target.absolutePath);
    content = buffer.toString("utf8");
  } catch (error) {
    diagnostics.push({
      code: "SCAN-READ-FAILED",
      message: `cannot read file for evaluation: ${(error as Error).message}`,
      relativePath: target.relativePath,
    });
    return { findings, diagnostics };
  }

  // Cache hot path (audit item 10): check for valid cached results before
  // evaluating rules. Key binds content hash + config/policy digests +
  // rule schema version + engine version. mtime is never trusted.
  let cacheKey: string | undefined;
  if (cache) {
    const contentHash = createHash("sha256").update(content).digest("hex");
    const { computeCacheKey, cacheGet } = await import("../cache/cache.js");
    cacheKey = computeCacheKey({
      contentHash,
      configDigest: cache.configDigest,
      policyDigest: cache.policyDigest,
      relativePath: target.relativePath,
    });
    const cached = await cacheGet(
      cache.root,
      cacheKey,
      {
        configDigest: cache.configDigest,
        policyDigest: cache.policyDigest,
      },
      cache.repoShippedKeys,
    );
    if (cached !== null) {
      // Re-validate untrusted bytes: schema-parse every cached finding and
      // re-verify its fingerprint binding before trusting it. A planted or
      // corrupted entry fails closed to a fresh evaluation below.
      const trusted: Finding[] = [];
      let cacheValid = true;
      for (const item of cached.findings) {
        const parsed = FindingSchema.safeParse(item);
        if (!parsed.success) {
          cacheValid = false;
          break;
        }
        const recomputed = computeFingerprint({
          ruleId: parsed.data.ruleId,
          relativePath: parsed.data.relativePath,
          line: parsed.data.line,
          column: parsed.data.column,
          redactedEvidence: parsed.data.evidence,
        });
        if (recomputed !== parsed.data.fingerprint) {
          cacheValid = false;
          break;
        }
        trusted.push(parsed.data);
      }
      if (cacheValid) {
        return {
          findings: trusted,
          diagnostics: Array.isArray(cached.diagnostics) ? cached.diagnostics : diagnostics,
        };
      }
    }
  }
  const suppressions = readInlineSuppressions(content, target.relativePath, knownRules);
  diagnostics.push(...suppressions.diagnostics);

  const emitDraft = (draft: FindingDraft): void => {
    const position = offsetToLineColumn(content, draft.offset);
    const evidence = redactEvidence(draft.rawEvidence);
    const relativePath = target.relativePath;
    const matchesRule = (directive: { ids: Set<string> }): boolean =>
      directive.ids.has(draft.ruleId);
    const suppression =
      suppressions.directives.get(position.line)?.find(matchesRule) ??
      suppressions.directives.get(position.line - 1)?.find(matchesRule);
    if (suppression) suppression.used = true;
    const finding = FindingSchema.parse({
      ruleId: draft.ruleId,
      severity: draft.severity,
      category: draft.category,
      message: draft.message,
      relativePath,
      line: position.line,
      column: position.column,
      fingerprint: computeFingerprint({
        ruleId: draft.ruleId,
        relativePath,
        line: position.line,
        column: position.column,
        redactedEvidence: evidence,
      }),
      evidence,
      remediation: draft.remediation,
      documentationKey: draft.documentationKey,
      suppressed: suppression !== undefined,
      suppressionReason:
        suppression !== undefined ? `inline ackit-ignore on line ${suppression.line}` : null,
    });
    findings.push(finding);
    if (suppression !== undefined) {
      // Every applied bypass is itself a visible, non-suppressible advisory.
      findings.push(
        FindingSchema.parse({
          ruleId: SUPPRESSION_ADVISORY_ID,
          severity: "low",
          category: "hygiene",
          message: `finding ${draft.ruleId} suppressed via inline marker; verify the reason is still valid`,
          relativePath,
          line: suppression.line,
          column: 1,
          fingerprint: computeFingerprint({
            ruleId: SUPPRESSION_ADVISORY_ID,
            relativePath,
            line: suppression.line,
            column: 1,
            redactedEvidence: `suppressed:${draft.ruleId}`,
          }),
          evidence: `ackit-ignore:${draft.ruleId}`,
          remediation:
            "Remove the stale ackit-ignore marker once the underlying finding is resolved.",
          documentationKey: "rules/ACKIT099",
          suppressed: false,
          suppressionReason: null,
        }),
      );
    }
  };

  for (const rule of rules) {
    if (!rule.appliesTo(target.relativePath)) continue;
    let drafts: FindingDraft[];
    try {
      drafts = rule.evaluate({ relativePath: target.relativePath, content });
    } catch (error) {
      diagnostics.push({
        code: "SCAN-RULE-FAILED",
        message: `rule ${rule.id} failed: ${(error as Error).message}`,
        relativePath: target.relativePath,
      });
      continue;
    }
    for (const draft of drafts) emitDraft(draft);
  }

  // Decoded-JSON pass: the pack secret gate decodes JSON-container
  // candidates, so scan must agree on the same content — secret rules run
  // again over decoded string tokens with raw-offset mapping, de-duplicated
  // against raw findings (same rule, line and redacted evidence keep the
  // precise raw finding). Failures here never break raw scanning.
  try {
    for (const draft of collectDecodedSecretDrafts(content, target.relativePath, rules)) {
      const position = offsetToLineColumn(content, draft.offset);
      const evidence = redactEvidence(draft.rawEvidence);
      const duplicate = findings.some(
        (finding) =>
          finding.ruleId === draft.ruleId &&
          finding.line === position.line &&
          finding.evidence === evidence,
      );
      if (!duplicate) emitDraft(draft);
    }
  } catch {
    // Decoded pass is additive; raw results above stand.
  }

  for (const markers of suppressions.directives.values()) {
    for (const marker of markers) {
      if (!marker.used) {
        diagnostics.push({
          code: "SCAN-SUPPRESSION-UNUSED",
          relativePath: target.relativePath,
          message: `line ${marker.line}: no matching finding on the directive or next line`,
        });
      }
    }
  }

  // Findings and suppression diagnostics belong to this path as well as to its content.
  if (cache && cacheKey) {
    const { RULE_SCHEMA_VERSION, cacheSet } = await import("../cache/cache.js");
    const { getPackageIdentity } = await import("../../shared/version.js");
    const identity = getPackageIdentity();
    await cacheSet(cache.root, {
      key: cacheKey,
      ruleSchemaVersion: RULE_SCHEMA_VERSION,
      engineVersion: identity.version,
      configDigest: cache.configDigest,
      policyDigest: cache.policyDigest,
      findings,
      diagnostics: diagnostics.filter((item) => item.code.startsWith("SCAN-SUPPRESSION-")),
    }).catch(() => undefined); // cache write failures never block scanning
  }
  return { findings, diagnostics };
}

function offsetToLineColumn(content: string, offset: number): LineColumn {
  const clamped = Math.max(0, Math.min(offset, content.length));
  let line = 1;
  let column = 1;
  for (let index = 0; index < clamped; index += 1) {
    if (content.charCodeAt(index) === 10) {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  }
  return { line, column };
}
