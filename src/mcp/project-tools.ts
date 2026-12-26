import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { loadAckitConfig } from "../core/config/load.js";
import { buildCanonicalContextSections, buildContextPack } from "../core/context/index.js";
import { EvidenceStore } from "../core/evidence/store.js";
import { resolveEvidenceRequirements, validateEvidence } from "../core/evidence/validate.js";
import { normalizeRelativePath } from "../core/filesystem/paths.js";
import type { RepositoryRoot } from "../core/filesystem/root.js";
import { buildInstructionGraph, resolveEffectiveStack } from "../core/instructions/graph.js";
import { PROVIDERS } from "../core/instructions/types.js";
import { assessRepositoryReadiness } from "../core/readiness/orchestrate.js";
import { groupScanFindings } from "../core/scanner/classify-findings.js";
import { executeConfiguredScan } from "../core/scanner/orchestrate.js";
import { TaskStore } from "../core/tasks/store.js";
import { getPackageIdentity } from "../shared/version.js";
import type { createToolRegistry } from "./tool-registry.js";
import type { bindMcpWorkspace } from "./workspace.js";

type Registry = ReturnType<typeof createToolRegistry>;
type Workspace = Awaited<ReturnType<typeof bindMcpWorkspace>>;
const offset = z.number().int().nonnegative().optional();
const limit = z.number().int().min(1).max(100).optional();

function json(data: Record<string, unknown>, isError = false): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(data) }],
    structuredContent: data,
    ...(isError ? { isError: true } : {}),
  };
}

function unavailable(code: string, message: string): CallToolResult {
  return json({ code, message }, true);
}

function page<T>(items: readonly T[], start = 0, size = 10) {
  const rows = items.slice(start, start + size);
  return {
    total: items.length,
    nextOffset: start + rows.length < items.length ? start + rows.length : null,
    rows,
  };
}

export async function buildProjectPack(
  root: RepositoryRoot,
  options: {
    maxTokens?: number | undefined;
    format?: "json" | "markdown" | undefined;
    manifest?: "full" | "compact" | undefined;
    signal: AbortSignal;
  },
) {
  const config = await loadAckitConfig(root.canonicalPath);
  const maxTokens = options.maxTokens ?? (config.ok ? config.config.context.maxTokens : 100_000);
  const contextSections = await buildCanonicalContextSections(root, { signal: options.signal });
  return buildContextPack(root, {
    ...options,
    maxTokens,
    contextSections,
    limits: config.ok ? config.config.limits : undefined,
    userExcludeGlobs: config.ok ? config.config.scan.exclude : undefined,
  });
}

export function registerProjectQueries(registry: Registry, workspace: Workspace): void {
  const root = workspace.root;
  // Compatibility metadata for the previously registered local connector.
  // No subprocess or generic CLI execution is needed to return the version.
  if (process.env["ACKIT_LOCAL_TUNNEL_SESSION"] === "1") {
    registry.tool("ackit_version", "Read the running ACKit version", {}, async () =>
      json({ version: getPackageIdentity().version }),
    );
  }
  registry.tool(
    "ackit_capabilities",
    "Show ACKit version and workspace capabilities",
    {},
    async () =>
      json({
        version: getPackageIdentity().version,
        profile: "project",
        workspace: workspace.describe(),
        toolCount: registry.inventory().length,
        inventoryResource: "repo://workspace",
      }),
  );

  registry.tool(
    "ackit_scan_summary",
    "Summarize findings, with a page of selected results",
    {
      changed: z.boolean().optional(),
      ci: z.boolean().optional(),
      group: z.enum(["active", "suppressed", "audit"]).optional(),
      severity: z.enum(["low", "medium", "high", "critical"]).optional(),
      offset,
      limit,
    },
    async (args, { signal }) => {
      try {
        const execution = await executeConfiguredScan(root.canonicalPath, {
          changed: args.changed,
          cache: false,
          signal,
        });
        const groups = groupScanFindings(execution.findings);
        const rows = groups[args.group ?? "active"].filter(
          (finding) => !args.severity || finding.severity === args.severity,
        );
        const levels = ["critical", "high", "medium", "low"] as const;
        const readiness = args.ci
          ? await assessRepositoryReadiness(execution, { signal, strict: true })
          : undefined;
        return json({
          filesScanned: execution.result.filesScanned,
          aborted: execution.result.aborted,
          diagnosticCount: execution.result.diagnostics.length,
          activeBySeverity: Object.fromEntries(
            levels.map((level) => [
              level,
              groups.active.filter((item) => item.severity === level).length,
            ]),
          ),
          suppressed: groups.suppressed.length,
          audit: groups.audit.length,
          gate: args.ci
            ? {
                severityPassed: !execution.exceededThreshold,
                readinessPassed: readiness?.threshold?.passed,
              }
            : null,
          ...page(
            rows.map((item) => ({
              ruleId: item.ruleId,
              severity: item.severity,
              relativePath: item.relativePath,
              line: item.line,
              fingerprint: item.fingerprint,
            })),
            args.offset,
            args.limit,
          ),
        });
      } catch {
        signal.throwIfAborted();
        return unavailable(
          "SCAN_SUMMARY_UNAVAILABLE",
          "The repository scan or a requested gate could not be evaluated.",
        );
      }
    },
  );

  registry.tool(
    "ackit_readiness",
    "Score the repository from current evidence",
    {
      details: z.boolean().optional(),
    },
    async (args, { signal }) => {
      try {
        const execution = await executeConfiguredScan(root.canonicalPath, { cache: false, signal });
        const report = await assessRepositoryReadiness(execution, { signal });
        if (args.details) return json({ ...report });
        return json({
          overall: report.overall,
          categories: Object.fromEntries(
            report.categories.map((category) => [category.id, category.score]),
          ),
          deductionCount: report.deductions.length,
        });
      } catch {
        signal.throwIfAborted();
        return unavailable(
          "READINESS_UNAVAILABLE",
          "The repository readiness assessment could not be collected.",
        );
      }
    },
  );

  registry.tool(
    "ackit_pack_summary",
    "Show the context budget and a page of manifest entries",
    {
      maxTokens: z.number().int().min(1).max(100_000).optional(),
      offset,
      limit,
    },
    async (args, { signal }) => {
      try {
        const pack = await buildProjectPack(root, { maxTokens: args.maxTokens, signal });
        return json({
          maxTokens: pack.maxTokens,
          totalIncludedTokens: pack.totalIncludedTokens,
          includedFiles: pack.manifest.filter((entry) => entry.action === "included").length,
          ...page(
            pack.manifest.map(({ relativePath, action, estimatedTokens }) => ({
              relativePath,
              action,
              estimatedTokens,
            })),
            args.offset,
            args.limit,
          ),
        });
      } catch {
        signal.throwIfAborted();
        return unavailable("CONTEXT_UNAVAILABLE", "The context pack could not be built.");
      }
    },
  );

  registry.tool(
    "ackit_scope_instructions",
    "Resolve the instruction stack for a repository path",
    {
      provider: z.enum(PROVIDERS),
      path: z.string().max(1024).optional(),
      offset,
      limit,
    },
    async (args, { signal }) => {
      const scope = normalizeRelativePath(args.path ?? "");
      if (!scope.ok || /^[A-Za-z]:/.test(scope.value)) {
        return unavailable("INVALID_SCOPE", "Use a path relative to the selected workspace.");
      }
      try {
        const graph = await buildInstructionGraph(root, { signal });
        const stack = resolveEffectiveStack(graph, args.provider, scope.value, { signal });
        if (!Array.isArray(stack))
          return unavailable(
            "INSTRUCTIONS_UNAVAILABLE",
            "The instruction stack could not be resolved.",
          );
        return json({
          provider: args.provider,
          path: scope.value,
          ...page(stack, args.offset, args.limit),
        });
      } catch {
        signal.throwIfAborted();
        return unavailable(
          "INSTRUCTIONS_UNAVAILABLE",
          "The instruction stack could not be resolved.",
        );
      }
    },
  );

  registry.tool(
    "ackit_evidence_status",
    "Show evidence coverage for one task",
    {
      taskId: z.string().regex(/^TASK-\d{4}$/),
      offset,
      limit,
    },
    async (args) => {
      try {
        if (!(await new TaskStore(root.canonicalPath).find(args.taskId))) {
          return unavailable("TASK_NOT_FOUND", "The task does not exist in this workspace.");
        }
        const evidence = await new EvidenceStore(root).load(args.taskId);
        if (!evidence) return json({ taskId: args.taskId, status: "no-registry" });
        const validation = validateEvidence(
          evidence,
          await resolveEvidenceRequirements(root.canonicalPath),
        );
        return json({
          taskId: args.taskId,
          status: validation.ok ? "complete" : "incomplete",
          problemCount: validation.problems.length,
          ...page(
            evidence.criteria.map((criterion) => ({
              id: criterion.id,
              status: criterion.status,
              evidenceCount: criterion.evidence.length,
            })),
            args.offset,
            args.limit,
          ),
        });
      } catch {
        return unavailable("EVIDENCE_UNAVAILABLE", "The task evidence could not be read.");
      }
    },
  );
}
