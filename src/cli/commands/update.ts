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

interface ProductCandidateLike {
  channel: string;
  version: string;
  tag: string;
  commit: string;
  draft: boolean;
  prerelease: boolean;
  os: string;
  arch: string;
}

interface ObservedReleaseLike {
  tag: string;
  draft: boolean;
  prerelease: boolean;
  commit: string;
  assets: { name: string; os: string; arch: string; size: number; url: string }[];
  notes: string;
  publishedAt: string;
}

interface CheckResultLike {
  candidate: ProductCandidateLike | null;
  release: ObservedReleaseLike | null;
  downgrade: boolean;
  noGo: string | null;
}

interface ControllerLike {
  status(): Promise<{
    version: string;
    state: {
      channel: string;
      developmentBranch: string;
      autoUpdate: boolean;
      autoIntervalHours: 1 | 6 | 12 | 24;
      autoRestart: boolean;
      lastCheck: { at: string; result: string } | null;
      lastResult: { state: string; at: string; version: string | null } | null;
      activeSlot: string | null;
      previousSlot: string | null;
    };
    installationKind: string;
    activeSlot: string | null;
    pendingActivation: string | null;
    legacyLocalPrepareAuto: boolean;
  }>;
  setChannel(channel: "stable" | "preview" | "development", branch?: string): Promise<unknown>;
  setAuto(patch: {
    autoUpdate: boolean;
    autoIntervalHours?: 1 | 6 | 12 | 24;
    autoRestart?: boolean;
  }): Promise<{
    autoUpdate: boolean;
    autoIntervalHours: 1 | 6 | 12 | 24;
    autoRestart: boolean;
    channel: string;
    developmentBranch: string;
  }>;
  check(options?: { allowDowngrade?: boolean }): Promise<CheckResultLike>;
  stageRelease(release: ObservedReleaseLike, candidate: ProductCandidateLike): Promise<string>;
  stageDevelopment(options: { branch: string; sha?: string }): Promise<string>;
  applyStaged(slotId: string): Promise<{ active: string; previous: string | null }>;
  rollback(): Promise<{ active: string }>;
  setPending(slotId: string | null): Promise<void>;
  installManaged(options: { fromDir?: string; commit?: string; entryFile?: string }): Promise<{
    slotId: string;
    active: string;
  }>;
}

interface ProductUpdateEngine {
  desktopStateDir(env: NodeJS.ProcessEnv): string;
  isResidentLive(stateDir: string): Promise<boolean>;
  launchDetached(options: {
    stateDir: string;
    env?: NodeJS.ProcessEnv;
    cliEntry?: string;
  }): Promise<{
    pid: number;
  }>;
  slotsDir(stateDir: string): string;
  SLOT_ENTRY_REL: string;
  activateSlot(
    stateDir: string,
    slotId: string,
  ): Promise<{ active: string; previous: string | null }>;
  adoptSlotDir(
    stateDir: string,
    base: {
      version: string;
      commit: string;
      tag: string;
      channel: "stable" | "preview" | "development";
      os: string;
      arch: string;
      minimumRuntime: string;
      components: { cli: string; desktop: string; mcp: string; helper: string };
      stateSchema: { min: number; max: number };
    },
    payloadDir: string,
    slotId?: string,
  ): Promise<string>;
  stageArtifactSlot(stateDir: string, artifact: Uint8Array, manifest: unknown): Promise<string>;
  parseManifestBytes(bytes: Uint8Array): {
    version: string;
    commit: string;
    tag: string;
    channel: string;
    os: string;
    arch: string;
    artifact: { filename: string; size: number; digest: string };
    components: Record<string, string>;
  };
  ProductController: new (deps: {
    stateDir: string;
    version: string;
    env?: NodeJS.ProcessEnv;
    transport?: unknown;
  }) => ControllerLike;
  createGitHubTransport(options?: { timeoutMs?: number }): unknown;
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
      typeof module.isResidentLive !== "function" ||
      typeof module.ProductController !== "function" ||
      typeof module.createGitHubTransport !== "function" ||
      typeof module.parseManifestBytes !== "function"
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

function controllerOf(engine: ProductUpdateEngine, dir: string, offline: boolean): ControllerLike {
  const version = getPackageIdentity().version;
  const transport = offline ? null : (engine.createGitHubTransport() as unknown);
  return new engine.ProductController({ stateDir: dir, version, env: process.env, transport });
}

function stateDirOf(engine: ProductUpdateEngine | null): string | null {
  if (!engine) return null;
  try {
    return engine.desktopStateDir(process.env);
  } catch {
    return null;
  }
}

function noGo(reason: string): { code: string; reason: string } {
  return { code: "distribution-pending", reason };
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
  const dir = stateDirOf(engine);
  if (!dir) {
    emitDiagnostic(
      { code: "environment-error", message: "Unable to resolve the owned state directory" },
      base,
    );
    return EXIT_CODES.environment;
  }
  const report = await new engine.ProductController({
    stateDir: dir,
    version,
    env: process.env,
  }).status();
  const payload = {
    command: "status",
    ok: true,
    engine: "ready",
    version: report.version,
    channel: report.state.channel,
    developmentBranch: report.state.channel === "development" ? report.state.developmentBranch : "",
    autoUpdate: report.state.autoUpdate,
    autoIntervalHours: report.state.autoIntervalHours,
    autoRestart: report.state.autoRestart,
    installationKind: report.installationKind,
    legacyLocalPrepareAuto: report.legacyLocalPrepareAuto,
    lastCheck: report.state.lastCheck,
    lastResult: report.state.lastResult,
    activeSlot: report.activeSlot,
    previousSlot: report.state.previousSlot,
    pendingActivation: report.pendingActivation,
  };
  if (base.json) {
    emitJson(payload);
  } else {
    emitLine(base, "ACKit product update status (no network request made)");
    emitLine(base, `  version: ${report.version}`);
    emitLine(
      base,
      `  channel: ${report.state.channel}${report.state.channel === "development" ? ` (branch ${report.state.developmentBranch})` : ""}`,
    );
    emitLine(base, `  installation: ${report.installationKind}`);
    emitLine(
      base,
      `  automatic checks: ${report.state.autoUpdate ? `on (every ${String(report.state.autoIntervalHours)}h)` : "off (manual)"}`,
    );
    emitLine(base, `  automatic restart: ${report.state.autoRestart ? "on" : "off"}`);
    emitLine(
      base,
      `  legacy local-prepare auto: ${report.legacyLocalPrepareAuto ? "on (local only, not a product update)" : "off"}`,
    );
    if (report.state.lastCheck) {
      emitLine(
        base,
        `  last check: ${report.state.lastCheck.at} (${report.state.lastCheck.result})`,
      );
    }
    if (report.state.lastResult) {
      emitLine(
        base,
        `  last result: ${report.state.lastResult.state} ${report.state.lastResult.at}`,
      );
    }
    if (report.activeSlot) emitLine(base, `  active slot: ${report.activeSlot}`);
    if (report.pendingActivation)
      emitLine(base, `  staged slot: ${report.pendingActivation} (restart to activate)`);
    else if (report.state.previousSlot)
      emitLine(base, `  previous-good slot: available (owned only)`);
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

/**
 * `ackit update check` — the explicit remote step. Resolves the exact
 * candidate for the stored channel (tag→SHA verified, platform matched,
 * npm/commit identity aligned) without downloading anything.
 */
async function runCheck(
  base: UpdateBase,
  options: { allowDowngrade: boolean; offline: boolean },
): Promise<ExitCodeValue> {
  const engine = await loadProductUpdate();
  if (!engine) {
    emitDiagnostic({ code: ENGINE_MISSING_CODE, message: ENGINE_MISSING_REASON }, base);
    return EXIT_CODES.environment;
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
    const result = await controllerOf(engine, dir, options.offline).check({
      allowDowngrade: options.allowDowngrade,
    });
    if (result.noGo || !result.candidate) {
      const code = result.noGo ?? noGo("check failed").code;
      const reason =
        result.noGo === "downgrade-needs-consent"
          ? `Candidate ${result.candidate?.tag ?? ""} is a downgrade: re-run with --allow-downgrade for explicit consent.`
          : result.noGo === "distribution-pending"
            ? "Remote check is unavailable: distribution transport missing."
            : result.noGo === "no-stable-artifact"
              ? "No suitable stable artifact: need a published non-draft vX.Y.Z release with a matching platform artifact and aligned package/commit identity."
              : result.noGo === "no-preview-artifact"
                ? "No suitable preview artifact on this channel; the channel is not switched silently."
                : result.noGo === "development-needs-sha"
                  ? "Development resolves from an explicit branch + exact SHA at stage time, not from release metadata."
                  : `Check resolved NO-GO (${code}).`;
      if (base.json) emitJson({ command: "check", ok: false, code, reason });
      else {
        emitLine(base, `Product update check: NO-GO (${code}).`);
        emitLine(base, `  ${reason}`);
      }
      return EXIT_CODES.thresholdExceeded;
    }
    const candidate = result.candidate;
    if (base.json) {
      emitJson({
        command: "check",
        ok: true,
        version: candidate.version,
        tag: candidate.tag,
        commit: candidate.commit,
        channel: candidate.channel,
        downgrade: result.downgrade,
      });
    } else {
      emitLine(base, `Update available: ${candidate.tag} (${candidate.channel})`);
      emitLine(base, `  commit: ${candidate.commit}`);
      if (result.downgrade) emitLine(base, "  explicit downgrade consented (--allow-downgrade).");
      if (result.release?.notes) {
        emitLine(base, "  release notes (plain text):");
        for (const line of result.release.notes.slice(0, 2000).split("\n").slice(0, 12)) {
          emitLine(base, `  | ${line.slice(0, 200)}`);
        }
      }
    }
    return EXIT_CODES.ok;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Check failed";
    emitDiagnostic({ code: "check-failed", message }, base);
    return EXIT_CODES.environment;
  }
}

/**
 * `ackit update apply` — re-resolves the exact candidate, stages the
 * verified slot, and records it as pending activation. `--restart` also
 * activates, but only when no live resident owns the state (otherwise the
 * resident performs the handoff via the panel/restart path).
 */
async function runApply(
  base: UpdateBase,
  options: {
    allowDowngrade: boolean;
    restart: boolean;
    branch?: string;
    sha?: string;
    offline: boolean;
  },
): Promise<ExitCodeValue> {
  const engine = await loadProductUpdate();
  if (!engine) {
    emitDiagnostic({ code: ENGINE_MISSING_CODE, message: ENGINE_MISSING_REASON }, base);
    return EXIT_CODES.environment;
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
    const controller = controllerOf(engine, dir, options.offline);
    const status = await controller.status();
    let slotId: string;
    if (status.state.channel === "development") {
      const branch = options.branch ?? status.state.developmentBranch;
      if (!branch) {
        emitDiagnostic(
          { code: "usage-error", message: "Development apply needs --branch <name>." },
          base,
        );
        return EXIT_CODES.usage;
      }
      slotId = await controller.stageDevelopment({ branch, sha: options.sha });
    } else {
      const checked = await controller.check({ allowDowngrade: options.allowDowngrade });
      if (checked.noGo || !checked.candidate || !checked.release) {
        const code = checked.noGo ?? "nothing-staged";
        const reason =
          checked.noGo === "downgrade-needs-consent"
            ? "Candidate is a downgrade: re-run with --allow-downgrade for explicit consent."
            : checked.noGo === "development-needs-sha"
              ? "Development channel stages from an explicit branch + exact SHA."
              : `Apply resolved NO-GO (${code}); nothing was staged.`;
        if (base.json) emitJson({ command: "apply", ok: false, code, reason });
        else emitLine(base, `Product update apply: NO-GO (${code}). ${reason}`);
        return EXIT_CODES.thresholdExceeded;
      }
      slotId = await controller.stageRelease(checked.release, checked.candidate);
    }
    await controller.setPending(slotId);
    if (options.restart) {
      const live = await engine.isResidentLive(dir).catch(() => true);
      if (live) {
        const reason =
          "A live resident owns this state: staged only; restart from the local panel or stop the resident first (the updater never kills a foreign-owned process).";
        if (base.json)
          emitJson({ command: "apply", ok: false, code: "resident-live", reason, slotId });
        else {
          emitLine(base, `Staged ${slotId}; NOT restarted (resident is live).`);
          emitLine(base, `  ${reason}`);
        }
        return EXIT_CODES.thresholdExceeded;
      }
      const activated = await controller.applyStaged(slotId);
      const entry = path.join(engine.slotsDir(dir), activated.active, engine.SLOT_ENTRY_REL);
      const resident = await engine.launchDetached({
        stateDir: dir,
        env: process.env,
        cliEntry: entry,
      });
      if (base.json)
        emitJson({
          command: "apply",
          ok: true,
          slotId,
          active: activated.active,
          pid: resident.pid,
        });
      else
        emitLine(
          base,
          `Updated to ${activated.active} and restarted (pid ${String(resident.pid)}).`,
        );
      return EXIT_CODES.ok;
    }
    if (base.json) emitJson({ command: "apply", ok: true, slotId, pending: true });
    else {
      emitLine(base, `Staged ${slotId}; pending activation.`);
      emitLine(
        base,
        "  Restart the resident (panel “Güncelle ve yeniden başlat” or ackit-desktop restart) to activate.",
      );
    }
    return EXIT_CODES.ok;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Apply failed";
    if (error instanceof engine.ProductUpdateFault) {
      if (base.json)
        emitJson({ command: "apply", ok: false, code: "apply-refused", reason: message });
      else emitDiagnostic({ code: "apply-refused", message }, base);
      return EXIT_CODES.securityBoundary;
    }
    emitDiagnostic({ code: "apply-failed", message }, base);
    return EXIT_CODES.environment;
  }
}

/**
 * `ackit update install` — one-time managed-runtime bootstrap from an
 * explicit product tree (defaults to the enclosing product root of the
 * running CLI). Refuses when the state is already managed; never touches
 * the source tree.
 */
async function runInstall(
  base: UpdateBase,
  options: { fromDir?: string; commit?: string },
): Promise<ExitCodeValue> {
  const engine = await loadProductUpdate();
  if (!engine) {
    emitDiagnostic({ code: ENGINE_MISSING_CODE, message: ENGINE_MISSING_REASON }, base);
    return EXIT_CODES.environment;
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
    const result = await new engine.ProductController({
      stateDir: dir,
      version,
      env: process.env,
    }).installManaged({
      ...(options.fromDir === undefined ? {} : { fromDir: options.fromDir }),
      ...(options.commit === undefined ? {} : { commit: options.commit }),
      entryFile: process.argv[1],
    });
    if (base.json)
      emitJson({ command: "install", ok: true, slotId: result.slotId, active: result.active });
    else {
      emitLine(base, `Managed runtime installed: ${result.active}.`);
      emitLine(base, "  Start (or restart) the resident to run from the managed slot.");
    }
    return EXIT_CODES.ok;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Install failed";
    if (message.includes("already a managed runtime")) {
      if (base.json)
        emitJson({ command: "install", ok: false, code: "already-managed", reason: message });
      else emitLine(base, `Product install: NO-GO (already-managed). ${message}`);
      return EXIT_CODES.thresholdExceeded;
    }
    if (error instanceof engine.ProductUpdateFault) {
      if (base.json)
        emitJson({ command: "install", ok: false, code: "install-refused", reason: message });
      else emitDiagnostic({ code: "install-refused", message }, base);
      return EXIT_CODES.securityBoundary;
    }
    emitDiagnostic({ code: "install-failed", message }, base);
    return EXIT_CODES.environment;
  }
}

/** `ackit update rollback` — only to the owned previous-good product slot. */
async function runRollback(base: UpdateBase): Promise<ExitCodeValue> {
  const engine = await loadProductUpdate();
  if (!engine) {
    emitDiagnostic({ code: ENGINE_MISSING_CODE, message: ENGINE_MISSING_REASON }, base);
    return EXIT_CODES.environment;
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
    const result = await new engine.ProductController({
      stateDir: dir,
      version,
      env: process.env,
    }).rollback();
    if (base.json) emitJson({ command: "rollback", ok: true, active: result.active });
    else emitLine(base, `Rolled back to owned previous-good slot ${result.active}.`);
    return EXIT_CODES.ok;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Rollback failed";
    if (base.json)
      emitJson({ command: "rollback", ok: false, code: "no-previous-product", reason: message });
    else emitLine(base, `Product rollback: NO-GO (no-previous-product). ${message}`);
    return EXIT_CODES.thresholdExceeded;
  }
}

/**
 * `ackit update import <path>` — offline verified import. A manifest JSON
 * file validates without activating; a `.tar.gz` with a companion
 * `.manifest.json` sidecar stages a slot; a directory with `manifest.json`
 * + `payload/` stages a slot. Nothing auto-activates.
 */
async function runImport(base: UpdateBase, input: string): Promise<ExitCodeValue> {
  const engine = await loadProductUpdate();
  if (!engine) {
    emitDiagnostic({ code: ENGINE_MISSING_CODE, message: ENGINE_MISSING_REASON }, base);
    return EXIT_CODES.environment;
  }
  const { readFile, lstat, readdir } = await import("node:fs/promises");
  try {
    const st = await lstat(input);
    if (st.isSymbolicLink())
      throw new engine.ProductUpdateFault("import-link", "Refusing a symlinked import path");
    const dir = stateDirOf(engine);
    if (!dir) {
      emitDiagnostic(
        { code: "environment-error", message: "Unable to resolve the owned state directory" },
        base,
      );
      return EXIT_CODES.environment;
    }
    const version = getPackageIdentity().version;
    const controller = new engine.ProductController({ stateDir: dir, version, env: process.env });
    if (st.isDirectory()) {
      const manifestPath = path.join(input, "manifest.json");
      const payloadDir = path.join(input, "payload");
      for (const p of [manifestPath, payloadDir]) {
        const pst = await lstat(p).catch(() => null);
        if (!pst || pst.isSymbolicLink()) {
          throw new engine.ProductUpdateFault(
            "import-layout",
            `Directory import needs manifest.json + payload/ (got ${safeName(input)}).`,
          );
        }
      }
      const manifest = engine.parseManifestBytes(new Uint8Array(await readFile(manifestPath)));
      const names = (await readdir(payloadDir)).sort();
      if (names.length === 0)
        throw new engine.ProductUpdateFault("import-empty", "Import payload is empty");
      const slotId = await engine.adoptSlotDir(
        dir,
        {
          version: manifest.version,
          commit: manifest.commit,
          tag: manifest.tag,
          channel: manifest.channel as "stable" | "preview" | "development",
          os: manifest.os,
          arch: manifest.arch,
          minimumRuntime: "node>=22",
          components: {
            cli: manifest.version,
            desktop: manifest.version,
            mcp: manifest.version,
            helper: manifest.version,
          },
          stateSchema: { min: 1, max: 1 },
        },
        payloadDir,
      );
      await controller.setPending(slotId);
      if (base.json) emitJson({ command: "import", ok: true, slotId, pending: true });
      else
        emitLine(
          base,
          `Imported ${safeName(input)} as staged slot ${slotId}; restart to activate.`,
        );
      return EXIT_CODES.ok;
    }
    if (!st.isFile() || st.size > 512 * 1024 * 1024) {
      throw new engine.ProductUpdateFault(
        "import-file",
        "Manifest file is missing, unsafe, or oversized",
      );
    }
    if (input.endsWith(".tar.gz")) {
      const sidecar = input.replace(/\.tar\.gz$/, ".manifest.json");
      const sst = await lstat(sidecar).catch(() => null);
      const sidecarUsable = sst?.isFile() === true && !sst.isSymbolicLink();
      if (!sidecarUsable) {
        throw new engine.ProductUpdateFault(
          "import-manifest",
          `Tarball import needs a companion manifest (${safeName(sidecar)}).`,
        );
      }
      const manifest = engine.parseManifestBytes(new Uint8Array(await readFile(sidecar)));
      const artifact = new Uint8Array(await readFile(input));
      const slotId = await engine.stageArtifactSlot(dir, artifact, manifest);
      await controller.setPending(slotId);
      if (base.json) emitJson({ command: "import", ok: true, slotId, pending: true });
      else
        emitLine(
          base,
          `Imported ${safeName(input)} as staged slot ${slotId}; restart to activate.`,
        );
      return EXIT_CODES.ok;
    }
    if (!input.endsWith(".json")) {
      const reason = `Only manifest JSON, artifact tarballs with a companion manifest, or bundle directories import offline (${safeName(input)} refused).`;
      if (base.json)
        emitJson({ command: "import", ok: false, code: "import-kind-pending", reason });
      else emitLine(base, `Product import: NO-GO (import-kind-pending). ${reason}`);
      return EXIT_CODES.thresholdExceeded;
    }
    const manifest = engine.parseManifestBytes(
      new Uint8Array(await readFile(input).catch(() => Buffer.alloc(0))),
    );
    void manifest;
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
        `Imported manifest ${safeName(input)}: version ${manifest.version}, channel ${manifest.channel} — validated, not activated.`,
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
          { code: "manifest-rejected", message: `${safeName(input)}: ${message}` },
          base,
        );
      return EXIT_CODES.securityBoundary;
    }
    if (base.json)
      emitJson({ command: "import", ok: false, code: "import-failed", reason: message });
    else emitDiagnostic({ code: "import-failed", message: `${safeName(input)}: ${message}` }, base);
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
