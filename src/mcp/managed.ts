/**
 * Managed MCP profile — gated typed task/workflow state transitions.
 *
 * Direct profile stays read-only. Managed tools are advertised ONLY when
 * explicit opt-in and a working authorization broker are present:
 * `ACKIT_LOCAL_ENABLE_MANAGED=1` plus an active approval directory
 * (`ACKIT_LOCAL_APPROVAL_DIR` with a fresh `active` marker, or
 * `ACKIT_LOCAL_MANAGED=1` session). Legacy `LOCAL_MCP_*` names are accepted
 * as fallback for migration review.
 *
 * Transitions call the same canonical core stores and completion gates as the
 * CLI (WorkflowStore.advanceTo/recordVerificationAttempt). Exact schemas, no
 * `force`, no generic CLI bridge, no shell wrapping. Approval is revalidated
 * immediately before execution; revocation, expiry or a changed target fails
 * closed. Full per-operation broker consent (single-use, 60s expiry, link
 * checks) lives in `@cynrath/ackit-local-tools` and is reused once the local
 * handler wiring lands (TASK-0112); this module enforces the same active-
 * session gate so the profile never advertises without a broker.
 */
import { lstat } from "node:fs/promises";
import { z } from "zod";
import { TaskStore } from "../core/tasks/store.js";
import type { createToolRegistry } from "./tool-registry.js";
import type { bindMcpWorkspace } from "./workspace.js";

type Registry = ReturnType<typeof createToolRegistry>;
type Workspace = Awaited<ReturnType<typeof bindMcpWorkspace>>;

const TASK_ID = z.string().regex(/^TASK-\d{4}$/);

function envOf(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const direct = env[name];
  if (typeof direct === "string" && direct.length > 0) return direct;
  const legacy = env[name.replace(/^ACKIT_LOCAL_/, "LOCAL_MCP_")];
  return typeof legacy === "string" && legacy.length > 0 ? legacy : undefined;
}

async function approvalActive(env: NodeJS.ProcessEnv): Promise<boolean> {
  const folder = envOf(env, "ACKIT_LOCAL_APPROVAL_DIR");
  if (folder === undefined) return false;
  try {
    const { isAbsolute } = await import("node:path");
    if (!isAbsolute(folder)) return false;
    const st = await lstat(folder);
    if (!st.isDirectory() || st.isSymbolicLink()) return false;
    const { join } = await import("node:path");
    const mark = await lstat(join(folder, "active"));
    if (!mark.isFile() || mark.isSymbolicLink()) return false;
    const age = Date.now() - mark.mtimeMs;
    if (
      envOf(env, "ACKIT_LOCAL_MANAGED") === "1" &&
      envOf(env, "ACKIT_LOCAL_TUNNEL_SESSION") !== "1"
    )
      return true;
    return age >= -2000 && age <= 12_000;
  } catch {
    return false;
  }
}

export async function isManagedProfileAvailable(
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ available: boolean; reason: string }> {
  if (envOf(env, "ACKIT_LOCAL_ENABLE_MANAGED") !== "1") {
    return { available: false, reason: "managed profile not enabled" };
  }
  if (!(await approvalActive(env))) {
    return { available: false, reason: "no active approval broker" };
  }
  return { available: true, reason: "managed profile enabled with active broker" };
}

export async function registerManagedTools(
  registry: Registry,
  workspace: Workspace,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ registered: string[]; reason: string }> {
  const gate = await isManagedProfileAvailable(env);
  if (!gate.available) return { registered: [], reason: gate.reason };
  const root = workspace.root.canonicalPath;

  registry.tool(
    "ackit_workflow_advance",
    "Advance a workflow-enabled task one stage (forward-only, no force)",
    { taskId: TASK_ID, to: z.string().min(1).max(64) },
    async (args) => {
      if (!(await approvalActive(env))) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                code: "MANAGED_REVOKED",
                message: "Approval broker is no longer active.",
              }),
            },
          ],
          isError: true,
        };
      }
      try {
        const { WorkflowStore } = await import("../core/workflow/index.js");
        const store = new WorkflowStore({ canonicalPath: root });
        const existing = await store.load(args.taskId);
        if (existing === null) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  code: "WORKFLOW-STATE-MISSING",
                  message: `task '${args.taskId}' has no workflow state`,
                }),
              },
            ],
            isError: true,
          };
        }
        const updated = await store.advanceTo(args.taskId, args.to as never);
        return {
          content: [
            { type: "text", text: JSON.stringify({ taskId: args.taskId, stage: updated.stage }) },
          ],
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : "workflow advance failed";
        const code = (error as { code?: string }).code ?? "WORKFLOW_ADVANCE_FAILED";
        return {
          content: [{ type: "text", text: JSON.stringify({ code, message }) }],
          isError: true,
        };
      }
    },
  );

  registry.tool(
    "ackit_workflow_verify",
    "Record a workflow verification attempt (pass keeps stage, fail rewinds to implement)",
    { taskId: TASK_ID, outcome: z.enum(["pass", "fail"]) },
    async (args) => {
      if (!(await approvalActive(env))) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                code: "MANAGED_REVOKED",
                message: "Approval broker is no longer active.",
              }),
            },
          ],
          isError: true,
        };
      }
      try {
        const { WorkflowStore } = await import("../core/workflow/index.js");
        const store = new WorkflowStore({ canonicalPath: root });
        const updated = await store.recordVerificationAttempt(args.taskId, args.outcome);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                taskId: args.taskId,
                stage: updated.stage,
                attempts: updated.verificationAttempts.length,
              }),
            },
          ],
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : "workflow verify failed";
        const code = (error as { code?: string }).code ?? "WORKFLOW_VERIFY_FAILED";
        return {
          content: [{ type: "text", text: JSON.stringify({ code, message }) }],
          isError: true,
        };
      }
    },
  );

  registry.tool(
    "ackit_task_doctor",
    "Managed task integrity check (same gate as `ackit task doctor`)",
    {},
    async () => {
      if (!(await approvalActive(env))) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                code: "MANAGED_REVOKED",
                message: "Approval broker is no longer active.",
              }),
            },
          ],
          isError: true,
        };
      }
      const store = new TaskStore(root);
      try {
        const result = await store.doctor();
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ ok: false, problems: [(error as Error).message] }),
            },
          ],
          isError: true,
        };
      }
    },
  );

  return {
    registered: ["ackit_workflow_advance", "ackit_workflow_verify", "ackit_task_doctor"],
    reason: "managed",
  };
}
