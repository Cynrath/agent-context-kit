import { isActionableFinding } from "../../scanner/classify-findings.js";
import type { Finding, ScanResult } from "../../scanner/types.js";
import type { Deduction } from "../types.js";
import { pointsForSeverity, SEVERITY_ORDER } from "../weights.js";

function securityKind(finding: Finding): "key" | "credential" | "path" | undefined {
  if (finding.category === "secrets") return finding.ruleId === "ACKIT002" ? "key" : "credential";
  if (finding.category === "unsafe-path" || finding.category === "absolute-path-leak")
    return "path";
  return undefined;
}

export function collectSecurityDeductions(scan: ScanResult | null | undefined): Deduction[] {
  const candidates = (scan?.findings ?? []).filter(isActionableFinding);
  const keys = new Set(
    candidates.filter((f) => securityKind(f) === "key").map((f) => `${f.relativePath}:${f.line}`),
  );
  const strongest = new Map<"key" | "credential" | "path", Finding>();
  const ordered = candidates.sort(
    (a, b) =>
      SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity] ||
      a.relativePath.localeCompare(b.relativePath, "en") ||
      a.line - b.line ||
      a.column - b.column ||
      a.ruleId.localeCompare(b.ruleId, "en"),
  );
  for (const finding of ordered) {
    const kind = securityKind(finding);
    if (!kind || strongest.has(kind)) continue;
    if (kind === "credential" && keys.has(`${finding.relativePath}:${finding.line}`)) continue;
    strongest.set(kind, finding);
  }
  return [...strongest].map(([kind, finding]) => {
    const ids = {
      key: "READINESS-SEC-PRIVATE-KEY-001",
      credential: "READINESS-SEC-SECRET-001",
      path: "READINESS-SEC-PATH-001",
    } as const;
    const labels = {
      key: "Private key marker",
      credential: "Potential credential exposure",
      path: "Unsafe or machine-local path",
    } as const;
    const id = ids[kind];
    return {
      id,
      category: "security",
      points: pointsForSeverity(finding.severity),
      severity: finding.severity,
      reason: `${labels[kind]} (${finding.ruleId})`,
      evidence: {
        relativePath: finding.relativePath,
        line: finding.line,
        excerpt: finding.evidence,
      },
      remediation: finding.remediation,
      fingerprint: `${id}:${finding.relativePath}`,
    };
  });
}
