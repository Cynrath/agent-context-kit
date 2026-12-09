import type { InstructionGraph, InstructionNode } from "../../instructions/types.js";
import type { Deduction } from "../types.js";

export function collectInstructionDeductions(
  graph: InstructionGraph | null | undefined,
): Deduction[] {
  if (!graph) return [];
  const nodes = graph.nodes
    .filter((node) => node.kind === "instruction")
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath, "en"));
  if (nodes.length === 0) {
    return [
      {
        id: "READINESS-INST-MISSING-001",
        category: "instructions",
        severity: "high",
        points: 10,
        reason: "No repository instructions were discovered",
        evidence: { relativePath: "." },
        remediation: "Add repository instructions for the coding agents used here.",
        fingerprint: "READINESS-INST-MISSING-001:.",
      },
    ];
  }

  const byId = new Map(nodes.map((node) => [node.id, node]));
  const out: Deduction[] = [];
  const duplicate = nodes.find((node) => node.duplicateOf && byId.has(node.duplicateOf));
  if (duplicate?.duplicateOf) {
    const original = byId.get(duplicate.duplicateOf);
    out.push(
      deduction(
        "READINESS-INST-DUPLICATE-001",
        duplicate,
        "medium",
        5,
        "Duplicate instruction guidance",
        original?.relativePath,
        "Share the guidance through a canonical instruction file.",
      ),
    );
  }
  const conflict = nodes.find((node) => node.conflicts.length > 0);
  if (conflict) {
    out.push(
      deduction(
        "READINESS-INST-CONFLICT-001",
        conflict,
        "high",
        10,
        "Conflicting instruction guidance",
        conflict.conflicts[0],
        "Resolve the conflicting guidance.",
      ),
    );
  }
  const broken = nodes.find(
    (node) => node.status === "unreachable" || node.status === "broken-reference",
  );
  if (broken) {
    out.push(
      deduction(
        "READINESS-INST-UNREACHABLE-001",
        broken,
        "medium",
        5,
        "Instruction discovery reports an unreachable file or reference",
        broken.status,
        "Repair the affected reference or scope.",
      ),
    );
  }
  const broad = nodes.find(
    (node) =>
      node.applyTo?.some((glob) => glob === "**" || glob === "**/*") &&
      !node.includeScopes?.length &&
      !node.excludeScopes?.length &&
      node.conflicts.length > 0,
  );
  if (broad) {
    out.push(
      deduction(
        "READINESS-INST-BROAD-SCOPE-001",
        broad,
        "low",
        2,
        "Conflicting path-specific guidance applies repository-wide",
        broad.applyTo?.find((glob) => glob === "**" || glob === "**/*"),
        "Narrow the scope of the conflicting path-specific instruction.",
      ),
    );
  }
  // Normal precedence between providers or between a parent and a child scope
  // is insufficient evidence that one instruction is unusable.
  const shadowed = nodes.find((node) => {
    const winner = node.shadowedBy ? byId.get(node.shadowedBy) : undefined;
    return (
      winner?.provider === node.provider &&
      winner?.scopeRoot === node.scopeRoot &&
      JSON.stringify(winner.applyTo) === JSON.stringify(node.applyTo)
    );
  });
  if (shadowed?.shadowedBy) {
    out.push(
      deduction(
        "READINESS-INST-SHADOWED-001",
        shadowed,
        "low",
        2,
        "Instruction is shadowed under the same provider and scope",
        byId.get(shadowed.shadowedBy)?.relativePath,
        "Consolidate same-scope instruction guidance.",
      ),
    );
  }
  return out;
}

function deduction(
  id: string,
  node: InstructionNode,
  severity: Deduction["severity"],
  points: number,
  reason: string,
  excerpt: string | undefined,
  remediation: string,
): Deduction {
  return {
    id,
    category: "instructions",
    points,
    severity,
    reason,
    evidence: { relativePath: node.relativePath, ...(excerpt ? { excerpt } : {}) },
    remediation,
    fingerprint: `${id}:${node.relativePath}`,
  };
}
