/**
 * Managed-runtime bootstrap install (TASK-0129 adapters, ADR-0039).
 *
 * `installManagedRuntime` adopts an explicitly resolved product tree as the
 * first immutable slot and activates it. The payload is an allowlist of
 * runtime paths — never the whole checkout (no `node_modules`, no `.git`,
 * no state, no tests). Symlinks anywhere in the collected tree refuse the
 * install. Re-running on an already-managed state dir refuses safely;
 * migration of the dev tree is never implicit.
 *
 * First-party completeness: the allowlist covers the root CLI/MCP tree, the
 * Desktop broker tree AND the local-tools workspace tree, so every
 * in-repo module a slot entry imports is present. Third-party production
 * dependencies (`node_modules`) are NOT copied raw — raw installs contain
 * symlinks and dev-only packages — so a slot staged only from this payload
 * is not yet independently bootable: production dependency materialization
 * is a separate explicit step (pending), and health-gated handoff refuses to
 * activate a slot that never boots. This payload never claims otherwise.
 */

import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import type { AdoptBase } from "./slots.js";
import { adoptCurrentSlot, SLOT_ENTRY_REL } from "./slots.js";
import { ProductUpdateFault } from "./types.js";
import { assertSafeArchiveEntry } from "./verify.js";

/** Exact files collected from the install root. */
const INSTALL_FILES = [
  "package.json",
  "README.md",
  "CHANGELOG.md",
  "LICENSE",
  "packages/desktop/package.json",
  "packages/desktop/README.md",
  "packages/desktop/LICENSE",
  "packages/desktop/THIRD-PARTY-NOTICES.md",
  "packages/local-tools/package.json",
  "packages/local-tools/README.md",
  "packages/local-tools/LICENSE",
  "packages/local-tools/THIRD-PARTY-NOTICES.md",
] as const;

/** Directory prefixes collected recursively from the install root. */
const INSTALL_DIRS = [
  "dist",
  "templates",
  "schemas",
  "packages/desktop/dist",
  "packages/desktop/assets",
  "packages/desktop/tray",
  "packages/local-tools/dist",
] as const;

export const MAX_INSTALL_BYTES = 512 * 1024 * 1024;
export const MAX_INSTALL_FILES = 4096;

/** The v1 install payload must contain both product entries. */
const REQUIRED_ENTRIES = [SLOT_ENTRY_REL, "dist/cli/index.js"] as const;

export interface InstallPayload {
  files: { relative: string; bytes: Uint8Array }[];
  version: string;
}

function fail(code: string, message: string): never {
  throw new ProductUpdateFault(code, message);
}

async function collectDir(
  root: string,
  relative: string,
  out: { relative: string; bytes: Uint8Array }[],
  budget: { bytes: number },
): Promise<void> {
  const { readdir } = await import("node:fs/promises");
  const current = path.join(root, relative);
  const st = await lstat(current).catch(() => null);
  if (!st || st.isSymbolicLink()) fail("install-link", `Install tree unsafe at '${relative}'`);
  if (!st.isDirectory()) fail("install-layout", `Install tree missing directory '${relative}'`);
  const names = (await readdir(current)).sort();
  for (const name of names) {
    if (name === "" || name === "." || name === "..")
      fail("install-layout", "Bad install tree name");
    const rel = `${relative}/${name}`;
    assertSafeArchiveEntry(rel);
    const full = path.join(root, rel);
    const entry = await lstat(full).catch(() => null);
    if (!entry || entry.isSymbolicLink()) fail("install-link", `Install tree unsafe at '${rel}'`);
    if (entry.isDirectory()) {
      await collectDir(root, rel, out, budget);
    } else if (entry.isFile()) {
      if (entry.size > MAX_INSTALL_BYTES) fail("install-size", `Install file too large: '${rel}'`);
      const bytes = new Uint8Array(await readFile(full));
      budget.bytes += bytes.length;
      if (budget.bytes > MAX_INSTALL_BYTES)
        fail("install-size", "Install payload exceeds the size bound");
      out.push({ relative: rel, bytes });
      if (out.length > MAX_INSTALL_FILES)
        fail("install-size", "Install payload has too many files");
    } else {
      fail("install-entry", `Install tree has a non-regular entry at '${rel}'`);
    }
  }
}

/**
 * Collect the runtime payload from an explicit install root. Throws on any
 * unsafe or incomplete layout. Never follows symlinks, never includes
 * `node_modules`/`.git`/state/tests (not in the allowlist).
 */
export async function collectInstallPayload(rootDir: string): Promise<InstallPayload> {
  const out: { relative: string; bytes: Uint8Array }[] = [];
  const budget = { bytes: 0 };
  for (const file of INSTALL_FILES) {
    const full = path.join(rootDir, file);
    const st = await lstat(full).catch(() => null);
    if (st?.isFile() !== true || st.isSymbolicLink())
      fail("install-layout", `Install tree missing file '${file}'`);
    if (st.size > MAX_INSTALL_BYTES) fail("install-size", `Install file too large: '${file}'`);
    const bytes = new Uint8Array(await readFile(full));
    budget.bytes += bytes.length;
    out.push({ relative: file, bytes });
  }
  for (const dir of INSTALL_DIRS) {
    await collectDir(rootDir, dir, out, budget);
  }
  const names = new Set(out.map((f) => f.relative));
  for (const required of REQUIRED_ENTRIES) {
    if (!names.has(required))
      fail("install-entry", `Install payload misses the product entry '${required}'`);
  }
  let version = "";
  try {
    const pkg = JSON.parse(
      (await readFile(path.join(rootDir, "package.json"), "utf8")).slice(0, 65536),
    ) as { name?: unknown; version?: unknown };
    if (pkg.name !== "@cynrath/agent-context-kit" || typeof pkg.version !== "string") {
      fail("install-identity", "Install root is not the ACKit product package");
    }
    version = pkg.version;
  } catch (error) {
    if (error instanceof ProductUpdateFault) throw error;
    fail("install-identity", "Install root package identity is unreadable");
  }
  return { files: out, version };
}

/**
 * Resolve the enclosing product root from an explicit file path (the
 * running CLI entry): walk up at most 5 levels for the ACKit package
 * manifest. Returns null instead of guessing.
 */
export async function resolveEnclosingProductRoot(fromFile: string): Promise<string | null> {
  let dir = path.dirname(path.resolve(fromFile));
  for (let i = 0; i < 5; i++) {
    try {
      const st = await lstat(path.join(dir, "package.json"));
      if (st.isFile() && !st.isSymbolicLink()) {
        const pkg = JSON.parse(
          (await readFile(path.join(dir, "package.json"), "utf8")).slice(0, 65536),
        ) as { name?: unknown };
        if (pkg.name === "@cynrath/agent-context-kit") return dir;
      }
    } catch {
      // Keep climbing; absence is reported by the caller.
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

/** Adopt-base for a managed install (channel stable, exact install commit unknown → caller supplies). */
export function installAdoptBase(options: {
  version: string;
  commit: string;
  os: string;
  arch: string;
}): AdoptBase {
  if (!/^[a-f0-9]{40}$/.test(options.commit)) {
    fail("install-commit", "Managed install needs an exact 40-hex commit for the installed tree");
  }
  return {
    version: options.version,
    commit: options.commit,
    tag: `v${options.version}`,
    channel: "stable",
    os: options.os,
    arch: options.arch,
    minimumRuntime: "node>=22",
    components: {
      cli: options.version,
      desktop: options.version,
      mcp: options.version,
      helper: options.version,
    },
    stateSchema: { min: 1, max: 1 },
  };
}

export async function adoptInstallPayload(
  stateDir: string,
  base: AdoptBase,
  files: { relative: string; bytes: Uint8Array }[],
  slotId?: string,
): Promise<string> {
  return adoptCurrentSlot(stateDir, base, files, slotId);
}
