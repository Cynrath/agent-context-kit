import { fileURLToPath } from "node:url";

/**
 * Absolute path of the ACKit CLI entrypoint (`cli/index.js`).
 * `src/` and `dist/` share the same relative layout, so this resolves
 * correctly for repository tests, the built CLI, the packed tarball and an
 * installed consumer alike. Lives in `shared/` so core, MCP and CLI layers
 * can all reference the entrypoint without cross-layer imports.
 */
export function getCliEntrypoint(): string {
  return fileURLToPath(new URL("../cli/index.js", import.meta.url));
}
