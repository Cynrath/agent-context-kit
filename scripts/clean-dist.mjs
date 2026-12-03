#!/usr/bin/env node
/**
 * Remove TypeScript build outputs before a clean release build.
 *
 * `tsc` never deletes stale outputs: when a source file is moved or deleted
 * (e.g. `src/cli/commands/update.ts` refactored into `update/`), the old
 * `dist/**` files linger and would be packed into the release tarball as
 * dead (but import-rewritten) code. This script deletes only tsc-owned
 * extensions under the three build roots; platform artifacts
 * (`packages/desktop/dist/native/*.exe`) and any other files are kept —
 * `prepare` rebuilds native helpers on demand with digest pinning.
 */
import { readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const ROOTS = ["dist", "packages/local-tools/dist", "packages/desktop/dist"];

function isOwned(name) {
  return (
    name.endsWith(".js") ||
    name.endsWith(".d.ts") ||
    name.endsWith(".js.map") ||
    name.endsWith(".tsbuildinfo")
  );
}

function clean(dir) {
  let removed = 0;
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    if (name.name === "node_modules") continue;
    const full = path.join(dir, name.name);
    if (name.isDirectory()) {
      removed += clean(full);
    } else if (isOwned(name.name)) {
      rmSync(full, { force: true });
      removed++;
    }
  }
  return removed;
}

let total = 0;
for (const root of ROOTS) {
  try {
    total += clean(path.join(repoRoot, root));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}
console.log(`ackit: clean dist outputs removed (${total} files)`);
