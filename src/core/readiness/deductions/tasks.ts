import type { Deduction, TaskHealth } from "../types.js";

export function collectTaskDeductions(tasks: TaskHealth | null | undefined): Deduction[] {
  if (!tasks?.dirExists) return [];
  const signals = [
    [
      "SCHEMA",
      Math.max(tasks.schemaIssues ?? 0, tasks.diagnostics?.length ?? 0),
      "critical",
      15,
      "Task integrity issues",
      "Run ackit task doctor for the affected records.",
    ],
    [
      "STALE",
      tasks.staleReferences ?? 0,
      "medium",
      5,
      "Unresolved task references",
      "Resolve the dependencies or artifact references.",
    ],
    [
      "DUPLICATE",
      tasks.duplicateIds ?? 0,
      "high",
      10,
      "Duplicate task IDs",
      "Ensure task IDs are unique.",
    ],
    [
      "BLOCKED",
      tasks.blockedTasks ?? 0,
      "low",
      2,
      "Blocked tasks",
      "Review the recorded blockers.",
    ],
    [
      "ACTIVE-OVERFLOW",
      (tasks.activeTasks ?? 0) > 1 ? (tasks.activeTasks ?? 0) : 0,
      "low",
      2,
      "Simultaneously active tasks",
      "Restore the single active task.",
    ],
  ] as const;
  return signals
    .filter(([, count]) => count > 0)
    .map(([key, count, severity, points, label, remediation]) => {
      const id = `READINESS-TASK-${key}-001`;
      return {
        id,
        category: "taskHygiene",
        points,
        severity,
        reason: label,
        evidence: { relativePath: "docs/tasks", excerpt: `${String(count)} reported` },
        remediation,
        fingerprint: `${id}:docs/tasks`,
      };
    });
}
