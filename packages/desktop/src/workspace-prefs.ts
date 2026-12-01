/**
 * ACKit Desktop owned default working-directory preference.
 *
 * Stored as `workspace-prefs.json` under the Desktop state dir (0600, atomic
 * tmp+rename, symlink- and size-checked reads, 0700 dir). The default cwd is
 * always validated against the CURRENT authorized roots: it must be an
 * existing real directory resolving inside them, otherwise save is refused
 * and load reports it as invalid. Unlike `resolveCwd` (which may allow
 * external roots when the unknown decision is `allow`), a default cwd
 * outside the authorized roots is ALWAYS refused — a default that silently
 * leaves the authorized scope would be an implicit grant. No paths are ever
 * echoed into diagnostics, reports, or evidence.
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

/** Raw stored default cwd (absolute path or null). Never throws. */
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

/** Recent selections are hints only, never authorization. Read old documents too. */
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

/** Validate a stored default cwd against current access (for snapshots). */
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
