/**
 * Managed file/search tools (opt-in, permission-gated, offline).
 *
 * Thin MCP surface over the ported `filePolicy` core: directory listing,
 * multi-file read authorization, directory creation, same-extension moves and
 * bounded one-shot literal search. Process tools (`start_process` family)
 * need the terminal-manager port and land separately.
 *
 * Same gates as the document tools: managed opt-in + active broker + explicit
 * `ACKIT_LOCAL_ENABLE_WRITE` (mutations) / `ACKIT_LOCAL_ENABLE_SEARCH`
 * (search). Read-only directory listing still requires broker approval
 * (fail closed). No per-call roots: everything resolves inside the canonical
 * workspace root bound at server construction.
 */
import { z } from "zod";
import { isManagedProfileAvailable } from "./managed.js";
import type { createToolRegistry } from "./tool-registry.js";
import type { bindMcpWorkspace } from "./workspace.js";

type Registry = ReturnType<typeof createToolRegistry>;
type Workspace = Awaited<ReturnType<typeof bindMcpWorkspace>>;
type LocalTools = typeof import("@cynrath/ackit-local-tools");

async function loadLocalTools(): Promise<LocalTools | null> {
  try {
    return await import("@cynrath/ackit-local-tools");
  } catch {
    return null;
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

type Core = Awaited<ReturnType<LocalTools["LocalCore"]["open"]>>;

async function coreFor(tools: LocalTools, root: string, env: NodeJS.ProcessEnv): Promise<Core> {
  return tools.LocalCore.open({ ...env, ACKIT_LOCAL_ROOT: root });
}

export async function registerManagedFileTools(
  registry: Registry,
  workspace: Workspace,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ registered: string[]; reason: string }> {
  const gate = await isManagedProfileAvailable(env);
  if (!gate.available) return { registered: [], reason: gate.reason };
  const tools = await loadLocalTools();
  if (!tools) return { registered: [], reason: "local-tools package not installed" };
  const root = workspace.root.canonicalPath;

  if (env["ACKIT_LOCAL_TUNNEL_SESSION"] === "1") {
    registry.tool(
      "list_directory",
      "List visible directory entries after local authorization",
      {
        path: z.string().max(1024),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(5000).optional(),
      },
      async (args) => {
        try {
          return ok(
            await tools.filePolicy(await coreFor(tools, root, env), {
              op: "legacy",
              name: "list_directory",
              arguments: args,
            }),
          );
        } catch (error) {
          return fail((error as { code?: string }).code ?? "LIST_FAILED", (error as Error).message);
        }
      },
    );
    registry.tool(
      "read_text_file",
      "Read a bounded UTF-8 file after native approval; results may reach the connected client",
      { path: z.string().max(1024) },
      async (args) => {
        try {
          return ok(
            await tools.filePolicy(await coreFor(tools, root, env), {
              op: "legacy",
              name: "read_text_file",
              arguments: args,
            }),
          );
        } catch (error) {
          return fail((error as { code?: string }).code ?? "READ_FAILED", (error as Error).message);
        }
      },
    );
  }

  registry.tool(
    "ackit_fs_list",
    "List visible directory entries in the authorized workspace (paginated, approval-bound)",
    {
      path: z.string().max(1024).optional(),
      offset: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
    async (args) => {
      try {
        const core = await coreFor(tools, root, env);
        return ok(
          await tools.filePolicy(core, {
            op: "legacy",
            name: "list_directory",
            arguments: {
              ...(args.path !== undefined ? { path: args.path } : {}),
              ...(args.offset !== undefined ? { offset: args.offset } : {}),
              ...(args.limit !== undefined ? { limit: args.limit } : {}),
            },
          }),
        );
      } catch (error) {
        return fail((error as { code?: string }).code ?? "LIST_FAILED", (error as Error).message);
      }
    },
  );

  registry.tool(
    "ackit_fs_read_many",
    "Authorize and read up to 16 text files in the authorized workspace",
    { paths: z.array(z.string().max(1024)).min(1).max(16) },
    async (args) => {
      try {
        const core = await coreFor(tools, root, env);
        const authorized = (await tools.filePolicy(core, {
          op: "authorize-read",
          name: "read_multiple_files",
          arguments: { paths: args.paths },
        })) as string[];
        const { readFile } = await import("node:fs/promises");
        const files: Array<{ path: string; bytes: number }> = [];
        for (const p of authorized) {
          files.push({ path: p, bytes: (await readFile(p)).length });
        }
        return ok({ files, contents: await Promise.all(authorized.map((p) => core.readText(p))) });
      } catch (error) {
        return fail((error as { code?: string }).code ?? "READ_FAILED", (error as Error).message);
      }
    },
  );

  registry.tool(
    "ackit_fs_mkdir",
    "Create one directory in the authorized workspace (approval-bound)",
    { path: z.string().max(1024) },
    async (args) => {
      try {
        const core = await coreFor(tools, root, env);
        return ok(
          await tools.filePolicy(core, {
            op: "file-operation",
            name: "create_directory",
            arguments: { path: args.path },
          }),
        );
      } catch (error) {
        return fail((error as { code?: string }).code ?? "MKDIR_FAILED", (error as Error).message);
      }
    },
  );

  registry.tool(
    "ackit_fs_move",
    "Atomically move a file within the workspace (same extension, approval-bound)",
    { source: z.string().max(1024), destination: z.string().max(1024) },
    async (args) => {
      try {
        const core = await coreFor(tools, root, env);
        return ok(
          await tools.filePolicy(core, {
            op: "file-operation",
            name: "move_file",
            arguments: { source: args.source, destination: args.destination },
          }),
        );
      } catch (error) {
        return fail((error as { code?: string }).code ?? "MOVE_FAILED", (error as Error).message);
      }
    },
  );

  registry.tool(
    "ackit_search",
    "Bounded literal search in the authorized workspace (opt-in, approval-bound)",
    {
      path: z.string().max(1024).optional(),
      pattern: z.string().min(1).max(200),
      searchType: z.enum(["files", "content"]).optional(),
      maxResults: z.number().int().min(1).max(500).optional(),
    },
    async (args) => {
      try {
        const core = await coreFor(tools, root, env);
        return ok(
          await tools.filePolicy(core, {
            op: "file-operation",
            name: "start_search",
            arguments: {
              ...(args.path !== undefined ? { path: args.path } : {}),
              pattern: args.pattern,
              ...(args.searchType !== undefined ? { searchType: args.searchType } : {}),
              ...(args.maxResults !== undefined ? { maxResults: args.maxResults } : {}),
            },
          }),
        );
      } catch (error) {
        return fail((error as { code?: string }).code ?? "SEARCH_FAILED", (error as Error).message);
      }
    },
  );

  return {
    registered: [
      "ackit_fs_list",
      "ackit_fs_read_many",
      "ackit_fs_mkdir",
      "ackit_fs_move",
      "ackit_search",
    ],
    reason: "managed",
  };
}
