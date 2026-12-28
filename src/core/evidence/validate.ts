import { existsSync } from "node:fs";
import path from "node:path";
import { runSecretGateOnContent } from "../intent/gate.js";
import {
  EVIDENCE_PROBLEM_CODES,
  type EvidenceProblem,
  type EvidenceRegistry,
  type EvidenceType,
  type EvidenceValidationResult,
} from "./types.js";

export interface EvidenceRequirements {
  /**
   * Evidence types that satisfy a criterion. Default: every type except
   * `manual` (manual-only evidence is insufficient unless explicitly
   * configured — ADR-0026 §2).
   */
  allowedTypes?: readonly EvidenceType[] | undefined;
  /**
   * Repository root for referential-integrity checks (TASK-0174): when set,
   * path-like refs must exist on disk. Absent = pure-structure validation
   * (back-compatible for in-memory callers).
   */
  rootPath?: string | undefined;
}

/**
 * A ref is path-like when it is a single whitespace-free token that names
 * a file: contains a separator or a trailing extension, optionally with a
 * `:line[:col]` anchor. Command/prose refs (whitespace), URLs, globs, and
 * scheme-like tokens are never existence-checked.
 */
function isPathLikeRef(ref: string): boolean {
  const trimmed = ref.trim();
  if (trimmed.length === 0 || /\s/.test(trimmed)) return false;
  if (trimmed.includes("://")) return false;
  if (/[*?[\]]/.test(trimmed)) return false;
  const bare = trimmed.replace(/:\d+(:\d+)?$/, "");
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(bare) && !/^[A-Za-z]:[\\/]/.test(bare)) return false;
  return bare.includes("/") || bare.includes("\\") || /\.[A-Za-z0-9]+$/.test(bare);
}

function refTargetPath(ref: string, rootPath: string): string {
  const bare = ref.trim().replace(/:\d+(:\d+)?$/, "");
  return path.isAbsolute(bare) ? bare : path.join(rootPath, bare);
}

export const EVIDENCE_DEFAULT_ALLOWED_TYPES: readonly EvidenceType[] = [
  "test",
  "build",
  "lint",
  "typecheck",
  "benchmark",
  "runtime",
  "e2e",
  "ci",
  "git",
  "static-analysis",
  "security-scan",
  "external",
  "verifier-verdict",
];

const DEFAULT_ALLOWED: readonly EvidenceType[] = EVIDENCE_DEFAULT_ALLOWED_TYPES;

/** One entry qualifies when its type is allowed and its ref is non-empty. */
export function evidenceEntryQualifies(
  entry: { type: EvidenceType; ref: string },
  allowed: readonly EvidenceType[],
): boolean {
  return allowed.includes(entry.type) && entry.ref.trim().length > 0;
}

/**
 * Resolve effective evidence requirements from repo config
 * (`evidence.allowedTypes` in ackit.yml). This is the ONLY sanctioned way
 * manual-only evidence can qualify: an explicit, reviewable config entry —
 * never by re-recording the same proof under a stronger type label.
 * Missing/invalid config yields the defaults (manual excluded).
 */
export async function resolveEvidenceRequirements(rootPath: string): Promise<EvidenceRequirements> {
  try {
    const { loadAckitConfig } = await import("../config/index.js");
    const result = await loadAckitConfig(rootPath);
    if (!result.ok) return { rootPath };
    const allowed = result.config.evidence?.allowedTypes;
    return allowed !== undefined && allowed.length > 0
      ? { allowedTypes: [...allowed], rootPath }
      : { rootPath };
  } catch {
    return { rootPath };
  }
}

/**
 * Deterministic completeness validation (ADR-0026 §2): structure and coverage
 * only — ACKit never executes evidence or judges semantic satisfaction.
 * Stable finding codes; per-criterion problems; ordered by criterion id.
 */
export function validateEvidence(
  registry: EvidenceRegistry,
  requirements: EvidenceRequirements = {},
): EvidenceValidationResult {
  const allowed = requirements.allowedTypes ?? DEFAULT_ALLOWED;
  const problems: EvidenceProblem[] = [];
  const seen = new Map<string, number>();
  for (const criterion of registry.criteria) {
    const count = seen.get(criterion.id) ?? 0;
    seen.set(criterion.id, count + 1);
    if (count > 0) {
      problems.push({
        code: "EVIDENCE-CRITERION-DUPLICATE",
        criterionId: criterion.id,
        message: `duplicate criterion id ${criterion.id}`,
      });
    }
    for (const entry of criterion.evidence) {
      if (entry.ref.trim().length === 0) {
        problems.push({
          code: EVIDENCE_PROBLEM_CODES.evidenceRefInvalid,
          criterionId: criterion.id,
          message: `${criterion.id}: evidence ref must not be empty`,
        });
      }
      if (runSecretGateOnContent(entry.ref).length > 0) {
        problems.push({
          code: EVIDENCE_PROBLEM_CODES.secretRef,
          criterionId: criterion.id,
          message: `${criterion.id}: evidence ref contains secret-shaped content — redact before recording`,
        });
      }
      // Referential integrity (TASK-0174): a path-like ref that does not
      // resolve is structurally incomplete — the same defect class as a
      // forged criterion id. Content truth remains unjudged by design.
      if (
        requirements.rootPath !== undefined &&
        entry.ref.trim().length > 0 &&
        isPathLikeRef(entry.ref) &&
        !existsSync(refTargetPath(entry.ref, requirements.rootPath))
      ) {
        problems.push({
          code: EVIDENCE_PROBLEM_CODES.evidenceRefInvalid,
          criterionId: criterion.id,
          message: `${criterion.id}: evidence ref not found: ${entry.ref}`,
        });
      }
    }
    const qualifying = criterion.evidence.filter(
      (entry) => allowed.includes(entry.type) && entry.ref.trim().length > 0,
    );
    if (criterion.status !== "verified") {
      problems.push({
        code: EVIDENCE_PROBLEM_CODES.criterionUnverified,
        criterionId: criterion.id,
        message: `${criterion.id}: acceptance criterion is not verified`,
      });
    }
    if (qualifying.length === 0) {
      problems.push({
        code: EVIDENCE_PROBLEM_CODES.requiredEvidenceMissing,
        criterionId: criterion.id,
        message:
          criterion.evidence.length > 0
            ? `${criterion.id}: recorded evidence does not satisfy the allowed types (${criterion.evidence.map((e) => e.type).join(", ")}) — manual-only evidence is insufficient unless configured via evidence.allowedTypes in ackit.yml; record qualifying proof instead of relabelling manual evidence`
            : `${criterion.id}: no qualifying evidence recorded`,
      });
    }
  }
  problems.sort(
    (a, b) =>
      (a.criterionId ?? "").localeCompare(b.criterionId ?? "") || a.code.localeCompare(b.code),
  );
  return { ok: problems.length === 0, problems };
}
