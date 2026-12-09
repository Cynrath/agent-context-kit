import type { Command } from "commander";
import type { ExitCodeValue } from "../../shared/exit-codes.js";
import type { CliInvocation } from "../context.js";

type DesktopModule = typeof import("@cynrath/ackit-desktop");

async function loadDesktop(): Promise<DesktopModule> {
  try {
    return await import("@cynrath/ackit-desktop");
  } catch {
    throw new Error(
      "The optional ACKit Desktop package is not installed in this checkout. " +
        "Install it explicitly to manage local approvals (see packages/desktop/README.md).",
    );
  }
}

/** Desktop command family: optional native broker lifecycle (isolated state). */
export function registerDesktopCommands(program: Command, invocation: CliInvocation): void {
  program
    .command("desktop")
    .description("optional ACKit Desktop: approval broker, tray, native helper (isolated state)")
    .argument("[args...]", "desktop command and options (see `ackit-desktop --help`)")
    .action(async (args: string[]) => {
      const desktop = await loadDesktop();
      const code = await desktop.runDesktopCli(args);
      invocation.exitCode = (code === 0 || code === 1 || code === 2 ? code : 1) as ExitCodeValue;
    });
}
