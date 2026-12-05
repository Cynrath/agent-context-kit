/**
 * Installed product version for updater identity (TASK-0130, TASK-0145).
 *
 * Reads the product package version by walking up from this module to the
 * enclosing package boundary, so the repo layout
 * (`packages/desktop/package.json`), the packed root layout
 * (`package.json` at the install root), and the npm-vendored layout
 * (`dist/vendor/ackit-desktop/dist/...` files with the version only at the
 * install root) all report the same pinned version. Never throws: falls back
 * to `0.0.0` when no readable manifest is found. No dependency on a source
 * checkout or a custom runtime directory.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function readVersionAt(dir: string): { name?: unknown; version?: unknown } | null {
  try {
    const file = path.join(dir, "package.json");
    if (!existsSync(file)) return null;
    return JSON.parse(readFileSync(file, "utf8")) as { name?: unknown; version?: unknown };
  } catch {
    return null;
  }
}

function validVersion(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

export function installedProductVersion(): string {
  try {
    let dir = path.dirname(fileURLToPath(import.meta.url));
    for (let depth = 0; depth < 8; depth++) {
      const pkg = readVersionAt(dir);
      if (pkg) {
        if (pkg.name === "@cynrath/agent-context-kit") {
          return validVersion(pkg.version) ?? "0.0.0";
        }
        if (pkg.name === "@cynrath/ackit-desktop") {
          const v = validVersion(pkg.version);
          if (v) return v;
        }
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    // Second pass: any enclosing version when the scoped names are absent
    // (keeps the never-throw contract on repackaged layouts).
    let dir2 = path.dirname(fileURLToPath(import.meta.url));
    for (let depth = 0; depth < 8; depth++) {
      const pkg = readVersionAt(dir2);
      const v = pkg ? validVersion(pkg.version) : null;
      if (v) return v;
      const parent = path.dirname(dir2);
      if (parent === dir2) break;
      dir2 = parent;
    }
    return "0.0.0";
  } catch {
    return "0.0.0";
  }
}
