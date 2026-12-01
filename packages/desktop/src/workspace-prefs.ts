/**
 * ACKit Desktop workspace start-directory preference (first-root model).
 *
 * The single ordered workspace list is authoritative: the first valid root
 * is the start directory. Stored order is preserved exactly (no sorting;
 * duplicates collapse to their first occurrence, case-insensitive on
 * Windows). Every root is canonicalized and validated: absolute, exists,
 * real directory (not a symlink itself), inside the installation policy
 * boundary and protected-path checks.
 *
 * Legacy `workspace-prefs.json` (`defaultCwd`/`recentCwds`) is obsolete but
 * remains readable for migration: it is never used to auto-add a new root
 * (a legacy sub-directory never becomes a root), and stored workspace order
 * always wins. Unlike `resolveCwd` (which may allow external roots when the
 * unknown decision is `allow`), a start directory outside the authorized
 * roots is ALWAYS refused — a default that silently leaves the authorized
 * scope would be an implicit grant. An empty list (or no valid root) blocks
 * connect with a visible error; there is no home/system fallback. No paths
 * are ever echoed into diagnostics, reports, or evidence.
 */

import { randomBytes } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { lstat, mkdir, realpath, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { type Access, validateRoot, within } from "@cynrath/ackit-local-tools";

export const WORKSPACE_PREFS_FILE = "workspace-prefs.json";

const MAX_PREFS_BYTES = 4096;
const MAX_RECENT_CWDS = 8;

function prefsFile(dir: string): string {
  return path.join(dir, WORKSPACE_PREFS_FILE);
}

function samePath(a: string, b: string): boolean {
  if (process.platform === "win32") return a.toLowerCase() === b.toLowerCase();
  return a === b;
}

/** True when a canonical path lies inside one of the authorized roots. */
export function insideRoots(candidate: string, roots: string[]): boolean {
  return roots.some((w) => samePath(w, candidate) || within(w, candidate));
}

/**
 * Collapse an ordered canonical list to its first occurrences,
 * case-insensitive on Windows. Order is otherwise preserved exactly:
 * no sorting, no other reordering.
 */
export function dedupeOrdered(canonical: string[]): string[] {
  const out: string[] = [];
  for (const entry of canonical) {
    if (!out.some((seen) => samePath(seen, entry))) out.push(entry);
  }
  return out;
}

/**
 * Single shared default: the first valid root in stored order.
 * Returns the canonical start directory, or null when the list is empty
 * or holds no valid root. Invalid entries are skipped, never widened to
 * a home/system fallback; callers keep showing the stored list so an
 * invalid first root stays visible.
 */
export async function resolveStartDirectory(
  env: NodeJS.ProcessEnv,
  workspaces: string[],
): Promise<{ dir: string | null; valid: boolean }> {
  if (!Array.isArray(workspaces) || workspaces.length === 0) {
    return { dir: null, valid: false };
  }
  for (const raw of workspaces) {
    const canonical = await canonicalWorkspaceDir(env, raw).catch(() => null);
    if (canonical !== null) return { dir: canonical, valid: true };
  }
  return { dir: null, valid: false };
}

/**
 * Legacy workspace state for read-compatible migration. Returns the
 * obsolete `defaultCwd`/`recentCwds` exactly as stored (filtered to
 * absolute strings, bounded). Callers must never auto-add these as new
 * roots: a legacy sub-directory inside a workspace is not a root, and
 * stored workspace order always wins.
 */
export function loadLegacyWorkspaceState(dir: string): {
  defaultCwd: string | null;
  recentCwds: string[];
} {
  return { defaultCwd: loadWorkspaceCwd(dir), recentCwds: loadRecentCwds(dir) };
}

/**
 * Canonicalize and validate a candidate workspace root or default cwd:
 * absolute, exists, is a real directory (not a symlink itself), inside the
 * installation root boundary. Returns the canonical path. Thrown messages
 * never echo the value.
 */
export async function canonicalWorkspaceDir(env: NodeJS.ProcessEnv, raw: unknown): Promise<string> {
  if (typeof raw !== "string" || raw.trim() === "" || !path.isAbsolute(raw)) {
    throw new Error("Invalid workspace path");
  }
  let canonical: string;
  try {
    canonical = await realpath(raw);
  } catch {
    throw new Error("Invalid workspace path");
  }
  const st = await lstat(canonical).catch(() => null);
  if (st === null || !st.isDirectory() || st.isSymbolicLink()) {
    throw new Error("Invalid workspace path");
  }
  try {
    await validateRoot(canonical, env);
  } catch {
    throw new Error("Workspace path denied by policy");
  }
  return canonical;
}

/** Raw stored default cwd (absolute path or null). Never throws.
 * Obsolete: kept for read-compatible migration only. New code uses the
 * first valid workspace root (`resolveStartDirectory`) as the single
 * default; this file is never used to auto-add a root. */
export function loadWorkspaceCwd(dir: string): string | null {
  try {
    const file = prefsFile(dir);
    const st = lstatSync(file);
    if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_PREFS_BYTES) return null;
    const v: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (v === null || typeof v !== "object" || Array.isArray(v)) return null;
    const cwd = (v as Record<string, unknown>)["defaultCwd"];
    if (cwd === null || cwd === undefined) return null;
    if (typeof cwd !== "string" || !path.isAbsolute(cwd)) return null;
    return cwd;
  } catch {
    return null;
  }
}

/** Recent selections are hints only, never authorization. Read old documents too.
 * Obsolete: kept for read-compatible migration only. */
function loadRecentCwds(dir: string): string[] {
  try {
    const file = prefsFile(dir);
    const st = lstatSync(file);
    if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_PREFS_BYTES) return [];
    const value = JSON.parse(readFileSync(file, "utf8")) as { recentCwds?: unknown };
    if (!Array.isArray(value?.recentCwds)) return [];
    return value.recentCwds
      .filter((entry): entry is string => typeof entry === "string" && path.isAbsolute(entry))
      .slice(0, MAX_RECENT_CWDS);
  } catch {
    return [];
  }
}

/** Revalidate history against the current workspace boundary before display. */
export async function resolveRecentCwds(
  dir: string,
  env: NodeJS.ProcessEnv,
  access: Access,
): Promise<string[]> {
  const recent: string[] = [];
  for (const raw of [loadWorkspaceCwd(dir), ...loadRecentCwds(dir)]) {
    if (raw === null) continue;
    const canonical = await canonicalWorkspaceDir(env, raw).catch(() => null);
    if (canonical === null || !insideRoots(canonical, access.workspaces)) continue;
    if (!recent.some((entry) => samePath(entry, canonical))) recent.push(canonical);
    if (recent.length === MAX_RECENT_CWDS) break;
  }
  return recent;
}

async function writePrefs(
  dir: string,
  value: { defaultCwd: string | null; recentCwds: string[] },
): Promise<void> {
  while (Buffer.byteLength(JSON.stringify(value), "utf8") > MAX_PREFS_BYTES) {
    if (value.recentCwds.length === 0) throw new Error("Workspace preference exceeds size limit");
    value.recentCwds.pop();
  }
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = prefsFile(dir);
  const tmp = `${file}.tmp-${randomBytes(6).toString("hex")}`;
  try {
    await writeFile(tmp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
    await rename(tmp, file);
  } finally {
    await unlink(tmp).catch(() => {});
  }
}

/**
 * Persist the default cwd (null clears it). The value must resolve inside
 * the CURRENT authorized roots; anything else throws without writing.
 * Obsolete: kept for read-compatible migration only. Never auto-adds a
 * workspace root; new code orders `workspaces` and uses the first valid
 * root as the single default.
 */
export async function saveWorkspaceCwd(
  dir: string,
  env: NodeJS.ProcessEnv,
  access: Access,
  raw: string | null,
): Promise<string | null> {
  if (raw === null) {
    await writePrefs(dir, {
      defaultCwd: null,
      recentCwds: await resolveRecentCwds(dir, env, access),
    });
    return null;
  }
  if (typeof raw !== "string") throw new Error("Invalid default working directory");
  const canonical = await canonicalWorkspaceDir(env, raw);
  if (!insideRoots(canonical, access.workspaces)) {
    throw new Error("Default working directory is outside authorized roots");
  }
  const recentCwds = [
    canonical,
    ...(await resolveRecentCwds(dir, env, access)).filter((entry) => !samePath(entry, canonical)),
  ].slice(0, MAX_RECENT_CWDS);
  await writePrefs(dir, { defaultCwd: canonical, recentCwds });
  return canonical;
}

/** Validate a stored default cwd against current access (for snapshots).
 * Obsolete alias: kept so old `workspace-prefs.json` documents stay
 * readable. The single default is `resolveStartDirectory`. */
export async function resolveDefaultCwd(
  env: NodeJS.ProcessEnv,
  access: Access,
  stored: string | null,
): Promise<{ cwd: string | null; valid: boolean }> {
  if (stored === null) return { cwd: null, valid: true };
  try {
    const canonical = await canonicalWorkspaceDir(env, stored);
    if (!insideRoots(canonical, access.workspaces)) return { cwd: stored, valid: false };
    return { cwd: canonical, valid: true };
  } catch {
    return { cwd: stored, valid: false };
  }
}
