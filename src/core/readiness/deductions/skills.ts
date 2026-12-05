import type { SkillIssue } from "../../skills/types.js";
import type { Deduction, ReadinessInputs } from "../types.js";

export function collectSkillDeductions(
  skills: ReadinessInputs["skills"] | null | undefined,
): Deduction[] {
  if (!skills) return [];
  const issues = Array.isArray(skills)
    ? skills.filter((entry): entry is SkillIssue => "tier" in entry)
    : (skills.issues ?? []);
  const sorted = [...issues].sort(
    (a, b) => a.relativePath.localeCompare(b.relativePath, "en") || a.id.localeCompare(b.id, "en"),
  );
  const groups = [
    {
      code: "MISSING",
      match: /^SKILL-(?:FRONTMATTER-MISSING|NAME-MISSING|DIR-MISMATCH|READ)$/,
      severity: "high",
      points: 10,
      remedy: "Repair the skill file and frontmatter.",
    },
    {
      code: "INVALID",
      match: /^SKILL-(?:NAME-INVALID|DESCRIPTION-MISSING|DESCRIPTION-LONG|ROOT-ESCAPE|BROKEN-REF)$/,
      severity: "medium",
      points: 5,
      remedy: "Correct the skill metadata and references.",
    },
    {
      code: "OVERSIZE",
      match: /^SKILL-OVERSIZE$/,
      severity: "low",
      points: 2,
      remedy: "Load detail from referenced files when needed.",
    },
  ] as const;
  return groups.flatMap((group): Deduction[] => {
    const issue = sorted.find((entry) => group.match.test(entry.id));
    if (!issue) return [];
    const id = `READINESS-SKILL-${group.code}-001`;
    return [
      {
        id,
        category: "skills",
        points: group.points,
        severity: group.severity,
        reason: `Skill validation reported ${issue.id}`,
        evidence: { relativePath: issue.relativePath, excerpt: issue.message },
        remediation: group.remedy,
        fingerprint: `${id}:${issue.relativePath}`,
      },
    ];
  });
}
