import { isActionableFinding } from "../../scanner/classify-findings.js";
import type { Deduction, ReadinessInputs } from "../types.js";
import { pointsForSeverity, SEVERITY_ORDER } from "../weights.js";

export function collectPolicyDeductions(policy: ReadinessInputs["policy"]): Deduction[] {
  if (!policy) return [];
  const id = "READINESS-POLICY-FINDING-001";
  if ("findings" in policy) {
    const finding = policy.findings
      .filter(isActionableFinding)
      .sort(
        (a, b) =>
          SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity] ||
          a.relativePath.localeCompare(b.relativePath, "en") ||
          a.line - b.line,
      )[0];
    if (!finding) return [];
    return [
      {
        id,
        category: "policy",
        points: pointsForSeverity(finding.severity),
        severity: finding.severity,
        reason: `Active policy finding (${finding.ruleId})`,
        evidence: {
          relativePath: finding.relativePath,
          line: finding.line,
          excerpt: finding.evidence,
        },
        remediation: finding.remediation,
        fingerprint: `${id}:${finding.relativePath}`,
      },
    ];
  }
  if (policy.diagnostics.length === 0) return [];
  return [
    {
      id,
      category: "policy",
      points: 2,
      severity: "low",
      reason: "Policy resolution reported diagnostics",
      evidence: { relativePath: ".", excerpt: `${policy.diagnostics.length} diagnostics` },
      remediation: "Run ackit policy check and review the policy diagnostics.",
      fingerprint: `${id}:.`,
    },
  ];
}
