/**
 * Managed process tools (opt-in, exact argv, owned sessions only).
 *
 * MCP surface over the ported `ProcessManager` + `authorizeCommand` /
 * `sessionPolicy` gates. Spawn is always exact argv (`shell: false`); the
 * subprocess environment is controlled, output/timeout bounded, and only
 * manager-owned PIDs are addressable. Revoking workspace authority disposes
 * every owned session.
 *
 * Deliberate differences vs the source operator:
 * - `kill_process` addresses owned sessions only (arbitrary-PID kill is an
 *   excluded sniffing/DoS surface); `list_processes` (system-wide
 *   enumeration) is excluded, `list_sessions` covers owned sessions.
 * - No shell REPLs, no `ackit` CLI bridge token, no telemetry.
 */
import { z } from "zod";
import { isManagedProfileAvailable } from "./managed.js";
import type { createToolRegistry } from "./tool-registry.js";
import type { bindMcpWorkspace } from "./workspace.js";

type Registry = ReturnType<typeof createToolRegistry>;
type Workspace = Awaited<ReturnType<typeof bindMcpWorkspace>>;
type LocalTools = typeof import("@cynrath/ackit-local-tools");
type Manager = InstanceType<LocalTools["ProcessManager"]>;
type Core = Awaited<ReturnType<LocalTools["LocalCore"]["open"]>>;

async function loadLocalTools(): Promise<LocalTools | null> {
  try {
    return await import("@cynrath/ackit-local-tools");
  } catch {
    return null;
  }
}

const managers = new Map<string, Manager>();

export async function disposeManagedProcesses(root?: string): Promise<void> {
  if (root === undefined) {
    for (const manager of managers.values()) await manager.dispose().catch(() => undefined);
    managers.clear();
    return;
  }
  const manager = managers.get(root);
  if (manager) {
    await manager.dispose().catch(() => undefined);
    managers.delete(root);
  }
}

function fail(
  code: string,
  message: string,
): {
  content: Array<{ type: "text"; text: string }>;
  isError: boolean;
} {
  return { content: [{ type: "text", text: JSON.stringify({ code, message }) }], isError: true };
}

function ok(data: unknown): { content: Array<{ type: "text"; text: string }> } {
  return { content: [{ type: "text", text: JSON.stringify(data) }] };
}

/** Revalidates the recorded origin (permission + cwd) before touching a session. */
async function checkSession(
  tools: LocalTools,
  core: Core,
  manager: Manager,
  pid: number,
  name: string,
  extra: Record<string, unknown> = {},
): Promise<void> {
  const original = manager.originOf(pid);
  if (!original || !manager.has(pid)) throw new Error("Unknown local MCP session.");
  await tools.sessionPolicy(core, {
    name,
    arguments: { pid, ...extra },
    original: { command: original.command, cwd: original.cwd },
  });
}

export async function registerManagedProcessTools(
  registry: Registry,
  workspace: Workspace,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ registered: string[]; reason: string }> {
  const gate = await isManagedProfileAvailable(env);
  if (!gate.available) return { registered: [], reason: gate.reason };
  const loaded = await loadLocalTools();
  if (!loaded) return { registered: [], reason: "local-tools package not installed" };
  const tools: LocalTools = loaded;
  const root = workspace.root.canonicalPath;
  await disposeManagedProcesses(root);
  const manager: Manager = new tools.ProcessManager();
  managers.set(root, manager);
  workspace.signal.addEventListener("abort", () => void disposeManagedProcesses(root), {
    once: true,
  });

  async function core(): Promise<Core> {
    return tools.LocalCore.open({ ...env, ACKIT_LOCAL_ROOT: root });
  }

  if (env["ACKIT_LOCAL_TUNNEL_SESSION"] === "1") {
    registry.tool(
      "run_command",
      "Run exact argv in the authorized workspace with the existing command policy",
      {
        command: z.array(z.string().min(1).max(256)).min(1).max(48),
        cwd: z.string().max(1024).optional(),
      },
      async (args) => {
        try {
          return ok(
            await tools.runCommand(await core(), {
              command: args.command,
              ...(args.cwd !== undefined ? { cwd: args.cwd } : {}),
            }),
          );
        } catch (error) {
          return fail((error as { code?: string }).code ?? "RUN_FAILED", (error as Error).message);
        }
      },
    );
  }

  const connected = env["ACKIT_LOCAL_TUNNEL_SESSION"] === "1";
  registry.tool(
    "ackit_process_start",
    "Start an approved local process with exact argv tokens (no shell)",
    {
      command: z.array(z.string().min(1).max(256)).min(1).max(48),
      cwd: z.string().max(1024).optional(),
      timeout_ms: z.number().int().min(0).max(30_000).optional(),
    },
    async (args, request) => {
      try {
        const c = await core();
        const { argv, cwd } = await tools.authorizeCommand(c, {
          command: args.command,
          ...(args.cwd !== undefined ? { cwd: args.cwd } : {}),
        });
        const started = await manager.start(argv, cwd, tools.childEnv(c.env), {
          ...(args.timeout_ms !== undefined ? { timeoutMs: args.timeout_ms } : {}),
          signal: request.signal,
          origin: { command: [...args.command], cwd: args.cwd ?? "." },
        });
        return ok({ ...started });
      } catch (error) {
        return fail((error as { code?: string }).code ?? "START_FAILED", (error as Error).message);
      }
    },
    connected ? ["start_process"] : [],
  );

  registry.tool(
    "ackit_process_read",
    "Read paginated output of an owned process session",
    {
      pid: z.number().int().positive(),
      offset: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(1000).optional(),
    },
    async (args) => {
      try {
        const c = await core();
        await checkSession(tools, c, manager, args.pid, "read_process_output");
        return ok(manager.read(args.pid, args.offset ?? 0, args.limit ?? 100));
      } catch (error) {
        return fail((error as { code?: string }).code ?? "READ_FAILED", (error as Error).message);
      }
    },
  );

  registry.tool(
    "ackit_process_interact",
    "Send stdin input to an owned running process (bounded, revalidated)",
    { pid: z.number().int().positive(), input: z.string().max(1200) },
    async (args) => {
      try {
        const c = await core();
        await checkSession(tools, c, manager, args.pid, "interact_with_process", {
          input: args.input,
        });
        return ok(await manager.interact(args.pid, args.input));
      } catch (error) {
        return fail(
          (error as { code?: string }).code ?? "INTERACT_FAILED",
          (error as Error).message,
        );
      }
    },
  );

  registry.tool(
    "ackit_process_terminate",
    "Force-terminate an owned process tree",
    { pid: z.number().int().positive() },
    async (args) => {
      try {
        const c = await core();
        await checkSession(tools, c, manager, args.pid, "force_terminate");
        return ok(await manager.terminate(args.pid));
      } catch (error) {
        return fail(
          (error as { code?: string }).code ?? "TERMINATE_FAILED",
          (error as Error).message,
        );
      }
    },
    connected ? ["force_terminate"] : [],
  );

  registry.tool(
    "ackit_process_kill",
    "Kill an owned session (arbitrary PIDs are rejected by design)",
    { pid: z.number().int().positive() },
    async (args) => {
      try {
        const c = await core();
        await checkSession(tools, c, manager, args.pid, "force_terminate");
        return ok(await manager.terminate(args.pid));
      } catch (error) {
        return fail((error as { code?: string }).code ?? "KILL_FAILED", (error as Error).message);
      }
    },
  );

  registry.tool(
    "ackit_process_list",
    "List owned process sessions",
    {},
    async () => {
      try {
        const c = await core();
        await tools.sessionPolicy(c, { name: "list_sessions", arguments: {} });
        return ok({ sessions: manager.list() });
      } catch (error) {
        return fail((error as { code?: string }).code ?? "LIST_FAILED", (error as Error).message);
      }
    },
    connected ? ["list_sessions"] : [],
  );

  if (connected) {
    registry.tool(
      "read_process_output",
      "Read bounded retained process output (absolute offset or negative tail)",
      {
        pid: z.number().int().positive(),
        offset: z.number().int().optional(),
        length: z.number().int().min(1).max(1000).optional(),
      },
      async (args) => {
        try {
          const c = await core();
          await checkSession(tools, c, manager, args.pid, "read_process_output");
          const offset = args.offset ?? 0;
          const start =
            offset < 0 ? Math.max(0, manager.read(args.pid, 0, 1).totalLines + offset) : offset;
          return ok(manager.read(args.pid, start, args.length ?? 100));
        } catch (error) {
          return fail((error as { code?: string }).code ?? "READ_FAILED", (error as Error).message);
        }
      },
    );
    registry.tool(
      "interact_with_process",
      "Send bounded input to an owned process after policy revalidation",
      { pid: z.number().int().positive(), input: z.string().max(1200) },
      async (args) => {
        try {
          const c = await core();
          await checkSession(tools, c, manager, args.pid, "interact_with_process", {
            input: args.input,
          });
          return ok(await manager.interact(args.pid, args.input));
        } catch (error) {
          return fail(
            (error as { code?: string }).code ?? "INTERACT_FAILED",
            (error as Error).message,
          );
        }
      },
    );
  }

  return {
    registered: [
      "ackit_process_start",
      "ackit_process_read",
      "ackit_process_interact",
      "ackit_process_terminate",
      "ackit_process_kill",
      "ackit_process_list",
    ],
    reason: "managed",
  };
}
