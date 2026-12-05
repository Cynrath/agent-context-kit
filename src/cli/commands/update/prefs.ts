import process from "node:process";
import { emitDiagnostic } from "../../../shared/diagnostics.js";
import { EXIT_CODES, type ExitCodeValue } from "../../../shared/exit-codes.js";
import { getPackageIdentity } from "../../../shared/version.js";
import type { UpdateBase } from "./shared.js";
import {
  ENGINE_MISSING_CODE,
  ENGINE_MISSING_REASON,
  emitJson,
  emitLine,
  loadProductUpdate,
  stateDirOf,
} from "./shared.js";

/** `ackit update channel <stable|preview|development> [--branch]` — real preference. */
export async function runChannel(
  base: UpdateBase,
  channel: string,
  branch: string | undefined,
): Promise<ExitCodeValue> {
  const engine = await loadProductUpdate();
  if (!engine) {
    emitDiagnostic({ code: ENGINE_MISSING_CODE, message: ENGINE_MISSING_REASON }, base);
    return EXIT_CODES.environment;
  }
  if (!engine.isProductChannel(channel)) {
    emitDiagnostic(
      {
        code: "usage-error",
        message: `Unknown channel '${channel}'. Use stable, preview, or development.`,
      },
      base,
    );
    return EXIT_CODES.usage;
  }
  if (channel === "development") {
    if (typeof branch !== "string" || branch.length === 0 || branch.length > 128) {
      emitDiagnostic(
        {
          code: "usage-error",
          message:
            "Development channel needs --branch <name> (explicit opt-in, exact SHA pinned at check time)",
        },
        base,
      );
      return EXIT_CODES.usage;
    }
    if (/[~^:?*\\[\s$`'";&|<>]/.test(branch)) {
      emitDiagnostic(
        { code: "usage-error", message: "Development branch ref is unsafe; refusing" },
        base,
      );
      return EXIT_CODES.usage;
    }
  }
  const dir = stateDirOf(engine);
  if (!dir) {
    emitDiagnostic(
      { code: "environment-error", message: "Unable to resolve the owned state directory" },
      base,
    );
    return EXIT_CODES.environment;
  }
  try {
    const version = getPackageIdentity().version;
    const saved = await new engine.ProductController({
      stateDir: dir,
      version,
      env: process.env,
    }).setChannel(channel, channel === "development" ? (branch as string) : undefined);
    void saved;
    const report = await new engine.ProductController({
      stateDir: dir,
      version,
      env: process.env,
    }).status();
    if (base.json) {
      emitJson({
        command: "channel",
        ok: true,
        channel: report.state.channel,
        developmentBranch: report.state.developmentBranch,
      });
    } else {
      emitLine(
        base,
        `Product update channel: ${report.state.channel}${report.state.channel === "development" ? ` (branch ${report.state.developmentBranch}; exact SHA pinned at check)` : ""}.`,
      );
    }
    return EXIT_CODES.ok;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Channel update failed";
    emitDiagnostic({ code: "update-error", message }, base);
    return error instanceof engine.ProductUpdateFault ? EXIT_CODES.usage : EXIT_CODES.internal;
  }
}

/** `ackit update auto <on|off>` — real scheduler preference (default off). */
export async function runAuto(
  base: UpdateBase,
  mode: string,
  intervalHours: string | undefined,
  restart: string | undefined,
): Promise<ExitCodeValue> {
  const engine = await loadProductUpdate();
  if (!engine) {
    emitDiagnostic({ code: ENGINE_MISSING_CODE, message: ENGINE_MISSING_REASON }, base);
    return EXIT_CODES.environment;
  }
  if (mode !== "on" && mode !== "off") {
    emitDiagnostic({ code: "usage-error", message: `Use 'ackit update auto on|off'.` }, base);
    return EXIT_CODES.usage;
  }
  let interval: 1 | 6 | 12 | 24 | undefined;
  if (intervalHours !== undefined) {
    const n = Number(intervalHours);
    if (n !== 1 && n !== 6 && n !== 12 && n !== 24) {
      emitDiagnostic(
        { code: "usage-error", message: "Interval must be one of 1, 6, 12, 24 (hours)." },
        base,
      );
      return EXIT_CODES.usage;
    }
    interval = n;
  }
  let autoRestart: boolean | undefined;
  if (restart !== undefined) {
    if (restart !== "on" && restart !== "off") {
      emitDiagnostic({ code: "usage-error", message: "Use --restart on|off." }, base);
      return EXIT_CODES.usage;
    }
    autoRestart = restart === "on";
  }
  const dir = stateDirOf(engine);
  if (!dir) {
    emitDiagnostic(
      { code: "environment-error", message: "Unable to resolve the owned state directory" },
      base,
    );
    return EXIT_CODES.environment;
  }
  try {
    const version = getPackageIdentity().version;
    const saved = await new engine.ProductController({
      stateDir: dir,
      version,
      env: process.env,
    }).setAuto({
      autoUpdate: mode === "on",
      ...(interval === undefined ? {} : { autoIntervalHours: interval }),
      ...(autoRestart === undefined ? {} : { autoRestart }),
    });
    if (base.json) {
      emitJson({
        command: "auto",
        ok: true,
        autoUpdate: saved.autoUpdate,
        autoIntervalHours: saved.autoIntervalHours,
        autoRestart: saved.autoRestart,
      });
    } else {
      emitLine(
        base,
        `Automatic product checks: ${saved.autoUpdate ? `on (every ${String(saved.autoIntervalHours)}h)` : "off (manual)"}. Automatic restart: ${saved.autoRestart ? "on" : "off"}.`,
      );
    }
    return EXIT_CODES.ok;
  } catch (error) {
    emitDiagnostic(
      {
        code: "update-error",
        message: error instanceof Error ? error.message : "Auto update failed",
      },
      base,
    );
    return EXIT_CODES.internal;
  }
}
