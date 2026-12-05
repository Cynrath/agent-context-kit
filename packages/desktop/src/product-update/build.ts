/**
 * Isolated development builds (TASK-0129).
 *
 * Exact argv, no shell, pinned trusted tools, frozen lockfile, bounded
 * time, minimal env (no credentials, vault, approval, or tunnel env is
 * forwarded). Production callers use {@link runBuildStep}; tests inject a
 * {@link BuildRunner} fake. Package lifecycle scripts run only the
 * allowlisted minimum (`install --frozen-lockfile`, `build`); publish and
 * post-release scripts are never invoked by this module.
 */

import { spawn } from "node:child_process";
import { ProductUpdateFault } from "./types.js";

export const BUILD_TIMEOUT_MS = 600000;

export interface BuildStep {
  tool: "pnpm" | "npm" | "node";
  args: readonly string[];
}

export type BuildRunner = (options: {
  dir: string;
  steps: readonly BuildStep[];
  timeoutMs?: number;
}) => Promise<void>;

/** Allowlisted build steps for an isolated development checkout. */
export function frozenBuildSteps(): readonly BuildStep[] {
  return [
    { tool: "pnpm", args: ["install", "--frozen-lockfile", "--ignore-scripts"] },
    { tool: "pnpm", args: ["build"] },
  ];
}

/** Production runner: exact argv, no shell, minimal env, bounded time. */
export async function runBuildSteps(options: {
  dir: string;
  steps: readonly BuildStep[];
  timeoutMs?: number;
}): Promise<void> {
  for (const step of options.steps) {
    if (
      (step.tool !== "pnpm" && step.tool !== "npm" && step.tool !== "node") ||
      step.args.length === 0
    ) {
      throw new ProductUpdateFault("build-step", "Refusing a build step outside the allowlist");
    }
    await new Promise<void>((resolve, reject) => {
      const child = spawn(step.tool, [...step.args], {
        cwd: options.dir,
        shell: false,
        windowsHide: true,
        timeout: options.timeoutMs ?? BUILD_TIMEOUT_MS,
        env: {
          PATH: process.env["PATH"] ?? "",
          SYSTEMROOT: process.env["SYSTEMROOT"] ?? "",
          HOME: process.env["HOME"] ?? "",
          USERPROFILE: process.env["USERPROFILE"] ?? "",
          LOCALAPPDATA: process.env["LOCALAPPDATA"] ?? "",
          TEMP: process.env["TEMP"] ?? "",
          TMP: process.env["TMP"] ?? "",
          CI: "true",
        },
        stdio: ["ignore", "ignore", "pipe"],
      });
      let stderr = "";
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8").slice(0, 4096 - stderr.length);
      });
      child.on("error", () =>
        reject(new ProductUpdateFault("build-spawn", `Build tool unavailable: ${step.tool}`)),
      );
      child.on("close", (code) => {
        if (code === 0) resolve();
        else
          reject(
            new ProductUpdateFault(
              "build-failed",
              `Isolated build failed: ${step.tool} exit ${String(code)}`,
            ),
          );
      });
    });
  }
}
