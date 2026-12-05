import type { PackManifestEntry } from "../../context/pack.js";
import type { Deduction, ReadinessInputs } from "../types.js";

export function collectContextDeductions(
  pack: ReadinessInputs["pack"] | null | undefined,
): Deduction[] {
  if (!pack?.manifest) return [];
  const out: Deduction[] = [];
  const manifest = [...pack.manifest].sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath, "en"),
  );
  const byPath = new Map(
    manifest.filter((entry) => entry.sha256).map((entry) => [entry.relativePath, entry]),
  );
  const duplicate = manifest.find((entry) => {
    if (entry.action !== "excluded" || !entry.reason.startsWith("duplicate of ") || !entry.sha256)
      return false;
    const originalPath = entry.reason.slice("duplicate of ".length);
    return originalPath !== entry.relativePath && byPath.get(originalPath)?.sha256 === entry.sha256;
  });
  if (duplicate) {
    out.push(
      deduction(
        "READINESS-CTX-DUPLICATE-001",
        10,
        "high",
        duplicate,
        "Duplicate content in pack candidates",
        duplicate.reason,
        "Remove the redundant copy or link to the canonical file.",
      ),
    );
  }

  const max = pack.maxTokens;
  const oversized = manifest.find(
    (entry) =>
      (entry.action === "included" && entry.bytes > 50_000) ||
      (entry.action === "excluded" &&
        max !== undefined &&
        entry.reason.startsWith("budget exhausted") &&
        entry.estimatedTokens > max),
  );
  if (oversized) {
    out.push(
      deduction(
        "READINESS-CTX-OVERSIZE-001",
        12,
        "high",
        oversized,
        "Large context candidate",
        `${oversized.estimatedTokens} estimated tokens, ${oversized.bytes} bytes`,
        "Split the file or load focused sections on demand.",
      ),
    );
  }

  const lowValue = manifest.find(
    (entry) =>
      entry.action === "included" &&
      entry.relativePath !== oversized?.relativePath &&
      /^score -[1-9]\d*$/.test(entry.reason),
  );
  if (lowValue) {
    out.push(
      deduction(
        "READINESS-CTX-LOW-VALUE-001",
        5,
        "medium",
        lowValue,
        "Included context candidate with a negative rank",
        lowValue.reason,
        "Narrow the pack to files relevant to the task.",
      ),
    );
  }

  if (
    max !== undefined &&
    pack.totalIncludedTokens !== undefined &&
    pack.totalIncludedTokens > max
  ) {
    out.push({
      id: "READINESS-CTX-BUDGET-001",
      category: "contextEfficiency",
      severity: "low",
      points: 1,
      reason: "Included tokens exceed the requested context budget",
      evidence: {
        relativePath: ".",
        excerpt: `${pack.totalIncludedTokens} included tokens, budget ${max}`,
      },
      remediation: "Check the context pack budget calculation.",
      fingerprint: "READINESS-CTX-BUDGET-001:.",
    });
  }
  return out;
}

function deduction(
  id: string,
  points: number,
  severity: Deduction["severity"],
  entry: PackManifestEntry,
  reason: string,
  excerpt: string,
  remediation: string,
): Deduction {
  return {
    id,
    category: "contextEfficiency",
    severity,
    points,
    reason,
    evidence: { relativePath: entry.relativePath, excerpt },
    remediation,
    fingerprint: `${id}:${entry.relativePath}`,
  };
}
