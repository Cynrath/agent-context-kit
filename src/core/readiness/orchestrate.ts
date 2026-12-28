import { stat } from "node:fs/promises";
import { buildContextPack, PACK_READ_FAILED_REASON } from "../context/pack.js";
import { FilesystemEngine } from "../filesystem/engine.js";
import type { RepositoryRoot } from "../filesystem/root.js";
import { buildInstructionGraph } from "../instructions/graph.js";
import type { ExecutedScan } from "../scanner/orchestrate.js";
import { validateSkills } from "../skills/validate.js";
import { TaskStore } from "../tasks/store.js";
import { scoreRepository } from "./engine.js";
import type { ScoreReport, TaskHealth } from "./types.js";

interface ReadinessAssessmentOptions {
  failBelow?: number | undefined;
  strict?: boolean | undefined;
  signal?: AbortSignal | undefined;
  graph?: Awaited<ReturnType<typeof buildInstructionGraph>> | undefined;
}

export function parseReadinessThreshold(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || String(parsed) !== raw.trim() || parsed < 0 || parsed > 100) {
    throw new Error("--fail-below must be integer 0..100");
  }
  return parsed;
}

export async function assessRepositoryReadiness(
  executed: ExecutedScan,
  options: ReadinessAssessmentOptions = {},
): Promise<ScoreReport> {
  const { root, result, config } = executed;
  const signal = options.signal;
  signal?.throwIfAborted();
  if (
    result.aborted ||
    result.diagnostics.some(({ code }) =>
      /^(?:SCAN-(?:RULE|READ)-FAILED|FS-READ-FAILED|FS-LIMIT-|POL-PACK-LOAD-FAILED)/.test(code),
    )
  ) {
    throw new Error("Readiness requires a complete scan.");
  }

  const [graph, pack, skills, tasks] = await Promise.all([
    options.graph ?? buildInstructionGraph(root, { signal }),
    buildContextPack(root, {
      maxTokens: config.context.maxTokens,
      signal,
      limits: config.limits,
      userExcludeGlobs: config.scan.exclude,
    }),
    validateSkills(root),
    readTaskHealth(root),
  ]);
  signal?.throwIfAborted();
  if (
    graph.diagnostics.some(
      ({ code }) => code === "INSTR-READ-FAILED" || code.startsWith("INSTR-LIMIT-"),
    ) ||
    pack.manifest.some(({ reason }) => reason.startsWith(PACK_READ_FAILED_REASON)) ||
    skills.issues.some(({ id }) => id === "SKILL-READ")
  ) {
    throw new Error("Readiness could not collect all required repository inputs.");
  }

  const explicit = options.failBelow;
  const configured = options.strict ? config.readiness?.strictThreshold : undefined;
  const report = scoreRepository(
    {
      graph,
      pack,
      scan: result,
      skills,
      policy: {
        findings: result.findings.filter((finding) => finding.category === "config-problem"),
      },
      tasks,
    },
    {
      weights: config.readiness?.weights,
      failBelow: explicit ?? configured,
      ...(options.strict ? { strict: true } : {}),
    },
  );
  if (explicit === undefined && configured !== undefined && report.threshold) {
    report.threshold.source = "config: readiness.strictThreshold";
  }
  return report;
}

async function readTaskHealth(root: RepositoryRoot): Promise<TaskHealth> {
  const directory = await new FilesystemEngine(root).resolveWithinRoot("docs/tasks");
  if (!directory.ok) {
    if ("notFound" in directory) return { dirExists: false };
    throw new Error("The task directory could not be resolved safely.");
  }
  if (!(await stat(directory.absolutePath)).isDirectory()) {
    throw new Error("The task path is not a directory.");
  }
  const store = new TaskStore(root.canonicalPath);
  const doctor = await store.doctor();
  const stale = doctor.problems.filter(
    (problem) => problem.includes("does not exist") || problem.startsWith("TASK-REF-MISSING:"),
  ).length;
  const duplicates = doctor.problems.filter((problem) =>
    problem.startsWith("duplicate task id "),
  ).length;
  const active = doctor.problems.find((problem) =>
    /^\d+ tasks are simultaneously active$/.test(problem),
  );
  return {
    dirExists: true,
    staleReferences: stale,
    duplicateIds: duplicates,
    activeTasks: active === undefined ? 0 : Number.parseInt(active, 10),
    schemaIssues: doctor.problems.length - stale - duplicates - (active === undefined ? 0 : 1),
  };
}
