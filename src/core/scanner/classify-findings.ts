import { SUPPRESSION_ADVISORY_ID } from "./rules/catalog.js";
import type { Finding } from "./types.js";

export function isActionableFinding(finding: Pick<Finding, "ruleId" | "suppressed">): boolean {
  return !finding.suppressed && finding.ruleId !== SUPPRESSION_ADVISORY_ID;
}

export function groupScanFindings(findings: readonly Finding[]) {
  const active: Finding[] = [];
  const suppressed: Finding[] = [];
  const audit: Finding[] = [];
  for (const finding of findings) {
    if (finding.ruleId === SUPPRESSION_ADVISORY_ID) audit.push(finding);
    else if (finding.suppressed) suppressed.push(finding);
    else active.push(finding);
  }
  return { active, suppressed, audit };
}
