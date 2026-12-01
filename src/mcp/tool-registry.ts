import type { McpServer, ToolCallback } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { type bindMcpWorkspace, McpWorkspaceError } from "./workspace.js";

type ToolRequest = Parameters<ToolCallback>[0];
type Workspace = Awaited<ReturnType<typeof bindMcpWorkspace>>;

export function createToolRegistry(server: McpServer, workspace: Workspace) {
  const names = new Set<string>();

  function tool<Shape extends z.ZodRawShape>(
    name: string,
    description: string,
    shape: Shape,
    handler: (
      args: z.output<z.ZodObject<Shape>>,
      request: ToolRequest,
    ) => CallToolResult | Promise<CallToolResult>,
    aliases: readonly string[] = [],
  ) {
    const inputSchema = z.strictObject(shape);
    for (const registeredName of [name, ...aliases]) {
      server.registerTool<z.ZodRawShape, typeof inputSchema>(
        registeredName,
        { description, inputSchema },
        async (args, request) => {
          try {
            const signal = AbortSignal.any([request.signal, workspace.signal]);
            signal.throwIfAborted();
            await workspace.assertCurrent();
            const result = await handler(args, { ...request, signal });
            signal.throwIfAborted();
            await workspace.assertCurrent();
            return result;
          } catch (error) {
            if (!(error instanceof McpWorkspaceError)) throw error;
            return {
              isError: true,
              content: [
                {
                  type: "text",
                  text: JSON.stringify({ code: error.code, message: error.message }),
                },
              ],
            };
          }
        },
      );
      names.add(registeredName);
    }
  }

  return {
    tool,
    inventory: () => [...names].sort().map((name) => ({ name, access: "read" as const })),
  };
}
