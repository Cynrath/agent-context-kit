/**
 * Installed product version for updater identity (TASK-0130).
 *
 * Reads the Desktop package version (pinned to the root package version
 * by the release gate), so CLI, Desktop, MCP, and the native helper report
 * the same version identity. Never throws: falls back to `0.0.0` when the
 * manifest is unreadable.
 */

import { readFileSync } from "node:fs";

export function installedProductVersion(): string {
  try {
    const pkg = JSON.parse(
      readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
    ) as {
      version?: unknown;
    };
    return typeof pkg.version === "string" && pkg.version !== "" ? pkg.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
}
