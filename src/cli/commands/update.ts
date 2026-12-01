import path from "node:path";
import process from "node:process";
import type { Command } from "commander";
import { emitDiagnostic } from "../../shared/diagnostics.js";
import { EXIT_CODES, type ExitCodeValue } from "../../shared/exit-codes.js";
import { getPackageIdentity } from "../../shared/version.js";
import type { CliInvocation, GlobalOptions } from "../context.js";

/**
 * Structural view of the shared product-update engine owned by
 * `@cynrath/ackit-desktop` (`packages/desktop/src/product-update/`).
 * Declared structurally (not `typeof import(...)`) so the root typecheck
 * stays independent of the desktop `dist` freshness; the Desktop resident
 * and web panel consume the same engine directly. Field-for-field
 * compatibility with the engine is covered by the CLI contract tests.
 */
interface ProductUpdateStateLike {
  channel: "stable" | "preview" | "development";
  developmentBranch: string;
  autoUpdate: boolean;
  autoIntervalHours: 1 | 6 | 12 | 24;
  autoRestart: boolean;
  lastCheck: { at: string; result: string } | null;
  lastResult: { state: string; at: string; version: string | null } | null;
  activeSlot: string | null;
  previousSlot: string | null;
}

interface ProductUpdateEngine {
  desktopStateDir(env: NodeJS.ProcessEnv): string;
  migrateProductUpdate(dir: string): Promise<unknown>;
  loadProductUpdate(dir: string): Promise<ProductUpdateStateLike | null>;
  defaultProductUpdateState(): ProductUpdateStateLike;
  detectInstallationKind(options: { stateDir: string; env?: NodeJS.ProcessEnv }): Promise<string>;
  autoUpdateEnabled(dir: string): Promise<boolean>;
  updateProductPrefs(
    dir: string,
    patch: {
      channel?: "stable" | "preview" | "development";
      developmentBranch?: string;
      autoUpdate?: boolean;
      autoIntervalHours?: 1 | 6 | 12 | 24;
      autoRestart?: boolean;
    },
  ): Promise<ProductUpdateStateLike>;
  appendProductJournal(
    dir: string,
    event: { op: string; result: string; detail: string },
  ): Promise<void>;
  validateManifest(input: unknown): {
    version: string;
    commit: string;
    tag: string;
    channel: string;
  };
  isProductChannel(value: unknown): value is "stable" | "preview" | "development";
  MAX_MANIFEST_BYTES: number;
  ProductUpdateFault: new (code: string, message: string) => Error;
}

async function loadProductUpdate(): Promise<ProductUpdateEngine | null> {
  try {
    const module = (await import(
      "@cynrath/ackit-desktop"
    )) as unknown as Partial<ProductUpdateEngine>;
    if (
      typeof module.desktopStateDir !== "function" ||
      typeof module.loadProductUpdate !== "function" ||
      typeof module.defaultProductUpdateState !== "function" ||
      typeof module.updateProductPrefs !== "function" ||
      typeof module.validateManifest !== "function"
    ) {
      return null;
    }
    return module as ProductUpdateEngine;
  } catch {
    return null;
  }
}

interface UpdateBase {
  json: boolean;
  quiet: boolean;
  debug: boolean;
}

function emitJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function emitLine(base: UpdateBase, line: string): void {
  if (!base.quiet) process.stdout.write(`${line}\n`);
}

/** Absolute paths and secrets never reach stdout: basenames only. */
function safeName(p: string): string {
  return path.basename(p).slice(0, 128);
}

const ENGINE_MISSING_CODE = "engine-unavailable";
const ENGINE_MISSING_REASON =
  "The managed product-update engine is not installed in this checkout. " +
  "Status shown is local-only; install the optional ACKit Desktop package to manage product updates.";

async function stateDirOf(engine: ProductUpdateEngine | null): Promise<string | null> {
  if (!engine) return null;
  try {
    return engine.desktopStateDir(process.env);
  } catch {
    return null;
  }
}

/**
 * `ackit update status` — read-only local report. Never performs network
 * requests. The legacy `auto-update` (local native preparation) flag is
 * reported separately and never implies remote-update consent.
 */
async function runStatus(base: UpdateBase): Promise<ExitCodeValue> {
  const version = getPackageIdentity().version;
  const engine = await loadProductUpdate();
  if (!engine) {
    const payload = {
      command: "status",
      ok: true,
      engine: "unavailable",
      version,
      channel: "stable",
      autoUpdate: false,
      installationKind: "unknown",
      note: ENGINE_MISSING_REASON,
    };
    if (base.json) emitJson(payload);
    else {
      emitLine(base, `ACKit product update status (local-only, engine unavailable)`);
      emitLine(base, `  version: ${version}`);
      emitLine(base, `  installation: unknown (${ENGINE_MISSING_REASON})`);
    }
    return EXIT_CODES.ok;
  }
  const dir = await stateDirOf(engine);
  if (!dir) {
    emitDiagnostic(
      { code: "environment-error", message: "Unable to resolve the owned state directory" },
      base,
    );
    return EXIT_CODES.environment;
  }
  await engine.migrateProductUpdate(dir).catch(() => null);
  const stored = (await engine.loadProductUpdate(dir)) ?? engine.defaultProductUpdateState();
  const kind = await engine
    .detectInstallationKind({ stateDir: dir, env: process.env })
    .catch(() => "unknown" as const);
  const legacyAuto = await engine.autoUpdateEnabled(dir).catch(() => false);
  const payload = {
    command: "status",
    ok: true,
    engine: "ready",
    version,
    channel: stored.channel,
    developmentBranch: stored.channel === "development" ? stored.developmentBranch : "",
    autoUpdate: stored.autoUpdate,
    autoIntervalHours: stored.autoIntervalHours,
    autoRestart: stored.autoRestart,
    installationKind: kind,
    legacyLocalPrepareAuto: legacyAuto,
    lastCheck: stored.lastCheck,
    lastResult: stored.lastResult,
    activeSlot: stored.activeSlot,
    previousSlot: stored.previousSlot,
  };
  if (base.json) {
    emitJson(payload);
  } else {
    emitLine(base, "ACKit product update status (no network request made)");
    emitLine(base, `  version: ${version}`);
    emitLine(
      base,
      `  channel: ${stored.channel}${stored.channel === "development" ? ` (branch ${stored.developmentBranch})` : ""}`,
    );
    emitLine(base, `  installation: ${kind}`);
    emitLine(
      base,
      `  automatic checks: ${stored.autoUpdate ? `on (every ${stored.autoIntervalHours}h)` : "off (manual)"}`,
    );
    emitLine(base, `  automatic restart: ${stored.autoRestart ? "on" : "off"}`);
    emitLine(
      base,
      `  legacy local-prepare auto: ${legacyAuto ? "on (local only, not a product update)" : "off"}`,
    );
    if (stored.lastCheck)
      emitLine(base, `  last check: ${stored.lastCheck.at} (${stored.lastCheck.result})`);
    if (stored.lastResult) {
      emitLine(base, `  last result: ${stored.lastResult.state} ${stored.lastResult.at}`);
    }
    if (stored.previousSlot) emitLine(base, `  previous-good slot: available (owned only)`);
  }
  return EXIT_CODES.ok;
}

/** `ackit update channel <stable|preview|development> [--branch]` — real preference. */
async function runChannel(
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
            "Development channel needs --branch <name> (explicit opt-in, exact SHA resolved at check time)",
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
  const dir = await stateDirOf(engine);
  if (!dir) {
    emitDiagnostic(
      { code: "environment-error", message: "Unable to resolve the owned state directory" },
      base,
    );
    return EXIT_CODES.environment;
  }
  try {
    const saved = await engine.updateProductPrefs(dir, {
      channel,
      ...(channel === "development" ? { developmentBranch: branch as string } : {}),
    });
    await engine.appendProductJournal(dir, {
      op: "channel",
      result: channel,
      detail: `channel=${channel}`,
    });
    if (base.json) {
      emitJson({
        command: "channel",
        ok: true,
        channel: saved.channel,
        developmentBranch: saved.developmentBranch,
      });
    } else {
      emitLine(
        base,
        `Product update channel: ${saved.channel}${saved.channel === "development" ? ` (branch ${saved.developmentBranch}; exact SHA pinned at check)` : ""}.`,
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
async function runAuto(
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
  const dir = await stateDirOf(engine);
  if (!dir) {
    emitDiagnostic(
      { code: "environment-error", message: "Unable to resolve the owned state directory" },
      base,
    );
    return EXIT_CODES.environment;
  }
  try {
    const saved = await engine.updateProductPrefs(dir, {
      autoUpdate: mode === "on",
      ...(interval === undefined ? {} : { autoIntervalHours: interval }),
      ...(autoRestart === undefined ? {} : { autoRestart }),
    });
    await engine.appendProductJournal(dir, {
      op: "auto",
      result: mode,
      detail: `auto=${mode} interval=${String(saved.autoIntervalHours)}`,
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
        `Automatic product checks: ${saved.autoUpdate ? `on (every ${saved.autoIntervalHours}h)` : "off (manual)"}. Automatic restart: ${saved.autoRestart ? "on" : "off"}.`,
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

/**
 * `ackit update check` — the explicit remote step. In this build the
 * distribution fetchers land in TASK-0129, so the honest result is an
 * explanatory NO-GO: current identity is reported, no network is
 * attempted, and nothing is staged.
 */
async function runCheck(base: UpdateBase): Promise<ExitCodeValue> {
  const version = getPackageIdentity().version;
  const engine = await loadProductUpdate();
  const dir = engine ? await stateDirOf(engine) : null;
  let channel: string = "stable";
  if (engine && dir) {
    await engine.migrateProductUpdate(dir).catch(() => null);
    const stored = (await engine.loadProductUpdate(dir)) ?? engine.defaultProductUpdateState();
    channel = stored.channel;
    await engine
      .appendProductJournal(dir, {
        op: "check",
        result: "deferred",
        detail: "distribution-pending",
      })
      .catch(() => {});
  }
  const code = "distribution-pending";
  const reason =
    `Remote check is not wired in this build (TASK-0129 pending): current version ${version}, channel ${channel}. ` +
    "No network request was made and nothing was staged. Stable releases require a published non-draft vX.Y.Z " +
    "release with a matching platform artifact; until the distribution surface exists this command reports NO-GO.";
  if (base.json) {
    emitJson({ command: "check", ok: false, code, reason, version, channel });
  } else {
    emitLine(base, `Product update check: NO-GO (${code}).`);
    emitLine(base, `  ${reason}`);
  }
  return EXIT_CODES.thresholdExceeded;
}

/** `ackit update apply` — refuses without a verified staged candidate. */
async function runApply(base: UpdateBase): Promise<ExitCodeValue> {
  const code = "nothing-staged";
  const reason =
    "Nothing to apply: no verified staged candidate exists in this build (staging lands with TASK-0129/0130). " +
    "The running installation is left untouched.";
  if (base.json) emitJson({ command: "apply", ok: false, code, reason });
  else {
    emitLine(base, `Product update apply: NO-GO (${code}).`);
    emitLine(base, `  ${reason}`);
  }
  return EXIT_CODES.thresholdExceeded;
}

/**
 * `ackit update rollback` — only to the owned previous-good product slot.
 * The legacy local-prepare snapshot (`native.prev.json`) is never a
 * product rollback target.
 */
async function runRollback(base: UpdateBase): Promise<ExitCodeValue> {
  const engine = await loadProductUpdate();
  const dir = engine ? await stateDirOf(engine) : null;
  if (engine && dir) {
    const stored = (await engine.loadProductUpdate(dir)) ?? engine.defaultProductUpdateState();
    if (stored.previousSlot) {
      const code = "rollback-unavailable";
      const reason =
        "A previous-good slot is recorded, but slot activation lands with TASK-0129/0130; refusing to guess. The running installation is left untouched.";
      if (base.json) emitJson({ command: "rollback", ok: false, code, reason });
      else emitLine(base, `Product rollback: NO-GO (${code}). ${reason}`);
      return EXIT_CODES.thresholdExceeded;
    }
  }
  const code = "no-previous-product";
  const reason =
    "No previous product version to restore (owned slots only; local-prepare snapshots do not count).";
  if (base.json) emitJson({ command: "rollback", ok: false, code, reason });
  else emitLine(base, `Product rollback: NO-GO (${code}). ${reason}`);
  return EXIT_CODES.thresholdExceeded;
}

/**
 * `ackit update import <file>` — offline verified manifest import. The
 * manifest is validated with the same gates as remote candidates; a valid
 * manifest is recorded in the journal but never auto-activated (activation
 * lands with TASK-0129/0130).
 */
async function runImport(base: UpdateBase, file: string): Promise<ExitCodeValue> {
  const engine = await loadProductUpdate();
  if (!engine) {
    emitDiagnostic({ code: ENGINE_MISSING_CODE, message: ENGINE_MISSING_REASON }, base);
    return EXIT_CODES.environment;
  }
  if (!file.endsWith(".json")) {
    const reason =
      `Only manifest JSON imports are supported in this build (${safeName(file)} refused); ` +
      "artifact bundles activate with the managed installer (TASK-0129 pending).";
    if (base.json) emitJson({ command: "import", ok: false, code: "import-kind-pending", reason });
    else emitLine(base, `Product import: NO-GO (import-kind-pending). ${reason}`);
    return EXIT_CODES.thresholdExceeded;
  }
  const { readFile, lstat } = await import("node:fs/promises");
  try {
    const st = await lstat(file);
    if (!st.isFile() || st.isSymbolicLink() || st.size > engine.MAX_MANIFEST_BYTES) {
      throw new Error("Manifest file is missing, unsafe, or oversized");
    }
    const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
    const manifest = engine.validateManifest(parsed);
    const dir = await stateDirOf(engine);
    if (dir) {
      await engine.appendProductJournal(dir, {
        op: "import",
        result: "manifest-validated",
        detail: `version=${manifest.version} channel=${manifest.channel}`,
      });
    }
    if (base.json) {
      emitJson({
        command: "import",
        ok: true,
        version: manifest.version,
        commit: manifest.commit,
        tag: manifest.tag,
        channel: manifest.channel,
        activated: false,
      });
    } else {
      emitLine(
        base,
        `Imported manifest ${safeName(file)}: version ${manifest.version}, channel ${manifest.channel} — validated, not activated.`,
      );
    }
    return EXIT_CODES.ok;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Import failed";
    if (error instanceof engine.ProductUpdateFault) {
      if (base.json)
        emitJson({ command: "import", ok: false, code: "manifest-rejected", reason: message });
      else
        emitDiagnostic(
          { code: "manifest-rejected", message: `${safeName(file)}: ${message}` },
          base,
        );
      return EXIT_CODES.securityBoundary;
    }
    if (base.json)
      emitJson({ command: "import", ok: false, code: "import-failed", reason: message });
    else emitDiagnostic({ code: "import-failed", message: `${safeName(file)}: ${message}` }, base);
    return EXIT_CODES.usage;
  }
}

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
    .action(async () => {
      invocation.exitCode = await runCheck(baseOf());
    });

  update
    .command("apply")
    .description("apply the exact verified staged candidate (re-confirms when it changed)")
    .action(async () => {
      invocation.exitCode = await runApply(baseOf());
    });

  update
    .command("rollback")
    .description("restore the owned previous-good product slot")
    .action(async () => {
      invocation.exitCode = await runRollback(baseOf());
    });

  update
    .command("import")
    .description("offline verified import of a local update manifest (never auto-activates)")
    .argument("<file>", "local manifest JSON path")
    .action(async (file: string) => {
      invocation.exitCode = await runImport(baseOf(), file);
    });
}
