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

function noGoReason(code: string, candidateTag: string): string {
  if (code === "downgrade-needs-consent") {
    return `Candidate ${candidateTag} is a downgrade: re-run with --allow-downgrade for explicit consent.`;
  }
  if (code === "distribution-pending")
    return "Remote check is unavailable: distribution transport missing.";
  if (code === "no-stable-artifact") {
    return "No suitable stable artifact: need a published non-draft vX.Y.Z release with a matching platform artifact and aligned package/commit identity.";
  }
  if (code === "no-preview-artifact") {
    return "No suitable preview artifact on this channel; the channel is not switched silently.";
  }
  if (code === "development-needs-sha") {
    return "Development resolves from an explicit branch + exact SHA at stage time, not from release metadata.";
  }
  return `Check resolved NO-GO (${code}).`;
}

/**
 * `ackit update check` — the explicit remote step. Resolves the exact
 * candidate for the stored channel (tag→SHA verified, platform matched,
 * npm/commit identity aligned) without downloading anything.
 */
export async function runCheck(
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
    if (result.developmentObservation) {
      const observed = result.developmentObservation;
      if (base.json) {
        emitJson({
          command: "check",
          ok: true,
          channel: "development",
          ...observed,
          eligibleForStaging: result.noGo === null && result.candidate !== null,
          reason: result.noGo,
        });
      } else {
        emitLine(base, `Development branch: ${observed.branch}`);
        emitLine(base, `  Remote commit: ${observed.commit}`);
        emitLine(
          base,
          `  CI: ${observed.ciStatus}${observed.rateLimited ? " (rate limited)" : ""}`,
        );
        emitLine(
          base,
          result.noGo === null
            ? "  Commit observed; staging and activation require separate verification."
            : "  Commit observed; staging is not eligible under the current checks.",
        );
      }
      return EXIT_CODES.ok;
    }
    if (result.noGo || !result.candidate) {
      const code = result.noGo ?? "distribution-pending";
      const reason = noGoReason(code, result.candidate?.tag ?? "");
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
