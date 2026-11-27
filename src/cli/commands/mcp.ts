import type { Command } from "commander";
import type { CliInvocation, GlobalOptions } from "../context.js";

/** MCP command family: stdio server plus scoped client setup. */
export function registerMcpCommands(program: Command, invocation: CliInvocation): void {
  const mcpCommand = program
    .command("mcp")
    .description("Model Context Protocol integration (official SDK, stdio only)");
  mcpCommand
    .command("serve")
    .description("serve the ACKit MCP server over stdio (protocol-pure stdout)")
    .option("--workspace <directory>", "select a project within the authorized root")
    .action(async (options: { workspace?: string }) => {
      // Bind the advertised startup root without reopening per-tool overrides.
      const { serveAckitMcp } = await import("../../mcp/stdio.js");
      await serveAckitMcp((program.opts() as Partial<GlobalOptions>).root, options.workspace);
      // stdio entry keeps the process alive until the transport closes.
      return new Promise<void>((resolve) => {
        process.on("exit", () => resolve());
      });
    });

  mcpCommand
    .command("setup")
    .description("preview or manage one local MCP client registration")
    .option("--client <name>", "select a client. Omit to detect supported local clients")
    .option("--scope <scope>", "project or global", "project")
    .option("--dry-run", "preview configuration without writing")
    .option("--status", "show the existing registration status")
    .option("--apply", "install or update the owned registration")
    .option("--uninstall", "remove the owned registration")
    .action(
      async (options: {
        client?: string;
        scope: string;
        dryRun?: boolean;
        status?: boolean;
        apply?: boolean;
        uninstall?: boolean;
      }) => {
        const { runMcpSetupCommand } = await import("./mcp-setup.js");
        const parentOptions = program.opts() as Partial<GlobalOptions>;
        invocation.exitCode = await runMcpSetupCommand({
          ...options,
          root: parentOptions.root,
          json: parentOptions.json ?? false,
          quiet: parentOptions.quiet ?? false,
          debug: parentOptions.debug ?? false,
        });
      },
    );
}
