import process from "node:process";
import type { SetupClient } from "../../mcp/setup/formats.js";
import {
  discoverMcpSetupClients,
  SETUP_CLIENTS,
  SetupError,
  setupMcpClient,
} from "../../mcp/setup/index.js";
import { McpWorkspaceError } from "../../mcp/workspace.js";
import { emitDiagnostic } from "../../shared/diagnostics.js";
import { EXIT_CODES, type ExitCodeValue } from "../../shared/exit-codes.js";

export async function runMcpSetupCommand(options: {
  root?: string | undefined;
  client?: string | undefined;
  scope: string;
  dryRun?: boolean | undefined;
  status?: boolean | undefined;
  apply?: boolean | undefined;
  uninstall?: boolean | undefined;
  json: boolean;
  quiet: boolean;
  debug: boolean;
}): Promise<ExitCodeValue> {
  try {
    if (options.client === undefined) {
      if (options.apply || options.uninstall || options.dryRun || options.status) {
        throw new SetupError("SETUP_CLIENT_REQUIRED", "Select a client with --client.");
      }
      const clients = await discoverMcpSetupClients();
      if (options.json) process.stdout.write(`${JSON.stringify({ clients }, null, 2)}\n`);
      else if (!options.quiet) {
        for (const client of clients) {
          const launcher =
            client.installed === null
              ? "desktop launcher detection unavailable"
              : client.installed
                ? "launcher detected"
                : "launcher unavailable";
          process.stdout.write(`${client.client} · ${launcher}\n`);
        }
      }
      return EXIT_CODES.ok;
    }
    if (!(SETUP_CLIENTS as readonly string[]).includes(options.client)) {
      throw new SetupError(
        "SETUP_CLIENT_INVALID",
        "Choose one of the clients listed in the MCP setup reference.",
      );
    }
    if (options.scope !== "project" && options.scope !== "global") {
      throw new SetupError("SETUP_SCOPE_INVALID", "--scope must be project or global.");
    }
    if (
      [options.dryRun, options.status, options.apply, options.uninstall].filter(Boolean).length > 1
    ) {
      throw new SetupError("SETUP_MODE_CONFLICT", "Choose one setup operation.");
    }
    const mode = options.apply
      ? "apply"
      : options.uninstall
        ? "uninstall"
        : options.status
          ? "status"
          : "preview";
    const result = await setupMcpClient({
      client: options.client as SetupClient,
      root: options.root,
      scope: options.scope,
      mode,
    });
    if (options.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    else if (!options.quiet) {
      process.stdout.write(
        `${result.client} ${result.scope} ${result.status} (${result.config})\n`,
      );
      if (result.fragment) process.stdout.write(result.fragment);
    }
    return EXIT_CODES.ok;
  } catch (error) {
    if (error instanceof SetupError || error instanceof McpWorkspaceError) {
      emitDiagnostic({ code: error.code, message: error.message }, options);
      return error.code === "SETUP_UNSAFE_PATH" ? EXIT_CODES.securityBoundary : EXIT_CODES.usage;
    }
    emitDiagnostic(
      {
        code: "SETUP_IO_ERROR",
        message: "The selected configuration could not be read or updated.",
      },
      options,
    );
    return EXIT_CODES.environment;
  }
}
