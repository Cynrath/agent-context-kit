import type { Command } from "commander";
import type { CliInvocation, GlobalOptions } from "../../context.js";
import { runApply } from "./apply.js";
import { runCheck } from "./check.js";
import { runImport, runInstall, runRollback } from "./maintenance.js";
import { runAuto, runChannel } from "./prefs.js";
import type { UpdateBase } from "./shared.js";
import { runStatus } from "./status.js";

export function registerUpdateCommands(program: Command, invocation: CliInvocation): void {
  const update = program
    .command("update")
    .description(
      "user-controlled ACKit product updates: Stable/Preview/Development channels (offline-first)",
    );
  const baseOf = (): UpdateBase => {
    const parentOptions = (program.opts() ?? {}) as Partial<GlobalOptions>;
    return {
      json: parentOptions.json ?? false,
      quiet: parentOptions.quiet ?? false,
      debug: parentOptions.debug ?? false,
    };
  };

  update
    .command("status")
    .description("local product-update report (never makes network requests)")
    .action(async () => {
      invocation.exitCode = await runStatus(baseOf());
    });

  update
    .command("channel")
    .description("select the product channel: stable|preview|development")
    .argument("<name>", "stable, preview, or development")
    .option("--branch <name>", "development branch (required for development)")
    .action(async (name: string, opts: { branch?: string }) => {
      invocation.exitCode = await runChannel(baseOf(), name, opts.branch);
    });

  update
    .command("auto")
    .description("automatic product checks: on|off (default off; manual otherwise)")
    .argument("<mode>", "on or off")
    .option("--interval-hours <n>", "1, 6, 12, or 24 (default 24)")
    .option("--restart <mode>", "automatic restart after staging: on|off")
    .action(async (mode: string, opts: { intervalHours?: string; restart?: string }) => {
      invocation.exitCode = await runAuto(baseOf(), mode, opts.intervalHours, opts.restart);
    });

  update
    .command("check")
    .description("explicit network update check (the only update command that may use the network)")
    .option("--allow-downgrade", "consent to a downgrade explicitly", false)
    .option("--offline", "never use the network; report cached/NO-GO state only", false)
    .action(async (opts: { allowDowngrade?: boolean; offline?: boolean }) => {
      invocation.exitCode = await runCheck(baseOf(), {
        allowDowngrade: opts.allowDowngrade === true,
        offline: opts.offline === true,
      });
    });

  update
    .command("apply")
    .description(
      "stage the exact verified candidate (re-resolves; restart only with --restart and no live resident)",
    )
    .option("--allow-downgrade", "consent to a downgrade explicitly", false)
    .option("--restart", "activate and restart when no live resident owns the state", false)
    .option("--branch <name>", "development branch (development channel)")
    .option("--sha <sha>", "exact development commit SHA (development channel)")
    .option("--offline", "never use the network", false)
    .action(
      async (opts: {
        allowDowngrade?: boolean;
        restart?: boolean;
        branch?: string;
        sha?: string;
        offline?: boolean;
      }) => {
        invocation.exitCode = await runApply(baseOf(), {
          allowDowngrade: opts.allowDowngrade === true,
          restart: opts.restart === true,
          branch: opts.branch,
          sha: opts.sha,
          offline: opts.offline === true,
        });
      },
    );

  update
    .command("install")
    .description(
      "one-time managed-runtime bootstrap from an explicit product tree (refuses when already managed)",
    )
    .option(
      "--from <dir>",
      "product tree to adopt (default: enclosing product root of the running CLI)",
    )
    .option("--commit <sha>", "exact 40-hex commit for the tree (default: local rev-parse)")
    .action(async (opts: { from?: string; commit?: string }) => {
      invocation.exitCode = await runInstall(baseOf(), { fromDir: opts.from, commit: opts.commit });
    });

  update
    .command("rollback")
    .description("restore the owned previous-good product slot")
    .action(async () => {
      invocation.exitCode = await runRollback(baseOf());
    });

  update
    .command("import")
    .description(
      "offline verified import of a local update manifest, tarball, or bundle (never auto-activates)",
    )
    .argument("<path>", "local manifest JSON, .tar.gz with companion manifest, or bundle directory")
    .action(async (input: string) => {
      invocation.exitCode = await runImport(baseOf(), input);
    });
}
