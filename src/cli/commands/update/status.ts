import { emitDiagnostic } from "../../../shared/diagnostics.js";
import { EXIT_CODES, type ExitCodeValue } from "../../../shared/exit-codes.js";
import { getPackageIdentity } from "../../../shared/version.js";
import type { UpdateBase } from "./shared.js";
import {
  ENGINE_MISSING_REASON,
  emitJson,
  emitLine,
  loadProductUpdate,
  stateDirOf,
} from "./shared.js";

/**
 * `ackit update status` — read-only local report. Never performs network
 * requests. The legacy `auto-update` (local native preparation) flag is
 * reported separately and never implies remote-update consent.
 */
export async function runStatus(base: UpdateBase): Promise<ExitCodeValue> {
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
  const guidance =
    report.installationKind === "npm-consumer"
      ? engine.npmUpdateGuidance("@cynrath/agent-context-kit", report.version)
      : null;
  const payload = {
    command: "status",
    ok: true,
    engine: "ready",
    guidance,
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
    if (report.installationKind === "npm-consumer") {
      for (const line of engine.npmUpdateGuidance("@cynrath/agent-context-kit", report.version)) {
        emitLine(base, `  ${line}`);
      }
    } else if (report.installationKind === "vscode") {
      emitLine(base, "  update through VS Code or the Marketplace (native mechanism).");
    } else if (report.installationKind === "action") {
      emitLine(
        base,
        "  pin the GitHub Action to a released tag or commit SHA in the consumer workflow.",
      );
    } else if (report.installationKind === "sdk") {
      emitLine(base, "  update the SDK through the consumer package manager.");
    }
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
