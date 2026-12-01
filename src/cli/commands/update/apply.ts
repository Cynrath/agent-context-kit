import path from "node:path";
import process from "node:process";
import { emitDiagnostic } from "../../../shared/diagnostics.js";
import { EXIT_CODES, type ExitCodeValue } from "../../../shared/exit-codes.js";
import type { UpdateBase } from "./shared.js";
import {
  controllerOf,
  ENGINE_MISSING_CODE,
  ENGINE_MISSING_REASON,
  emitJson,
  emitLine,
  loadProductUpdate,
  stateDirOf,
} from "./shared.js";

/**
 * `ackit update apply` — re-resolves the exact candidate, stages the
 * verified slot, and records it as pending activation. `--restart` also
 * activates, but only when no live resident owns the state (otherwise the
 * resident performs the handoff via the panel/restart path).
 */
export async function runApply(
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
      if (base.json) {
        emitJson({
          command: "apply",
          ok: true,
          slotId,
          active: activated.active,
          pid: resident.pid,
        });
      } else {
        emitLine(
          base,
          `Updated to ${activated.active} and restarted (pid ${String(resident.pid)}).`,
        );
      }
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
