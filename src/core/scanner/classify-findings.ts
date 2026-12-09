import { SUPPRESSION_ADVISORY_ID } from "./rules/catalog.js";
import type { Finding } from "./types.js";

export type FindingStatus = "suppression-audit" | "suppressed" | "active";

/** Single authority for finding classification (TASK-0142). */
export function classifyFindingStatus(
  finding: Pick<Finding, "ruleId" | "suppressed">,
): FindingStatus {
  if (finding.ruleId === SUPPRESSION_ADVISORY_ID) return "suppression-audit";
  return finding.suppressed ? "suppressed" : "active";
}

export function isActionableFinding(finding: Pick<Finding, "ruleId" | "suppressed">): boolean {
  return !finding.suppressed && finding.ruleId !== SUPPRESSION_ADVISORY_ID;
}

export function groupScanFindings(findings: readonly Finding[]) {
  const active: Finding[] = [];
  const suppressed: Finding[] = [];
  const audit: Finding[] = [];
  for (const finding of findings) {
    const status = classifyFindingStatus(finding);
    if (status === "suppression-audit") audit.push(finding);
    else if (status === "suppressed") suppressed.push(finding);
    else active.push(finding);
  }
  return { active, suppressed, audit };
}
