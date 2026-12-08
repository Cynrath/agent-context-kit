/**
 * ACKit Desktop owned tunnel connection-profile preference.
 *
 * Stored as `tunnel-profile.json` under the Desktop state dir (0600, atomic
 * tmp+rename, symlink- and size-checked reads, 0700 dir). The profile is a
 * convenience default for the explicit user connect action only: it selects
 * a connection profile name, an authorized root, and a working directory
 * inside that root. It never connects anything by itself and never stores a
 * secret: the runtime key (when the deployment needs one) stays memory-only
 * for the single explicit connect call (see `tunnel.ts`), and the sealed
 * vault allowlist is deliberately not widened here (ADR-0038 point 5 stays
 * an explicit-auth decision for the connect UI slice, not an automatic one).
 *
 * Validation mirrors the workspace boundary: the profile name matches the
 * adapter contract, the root must canonicalize and lie inside the CURRENT
 * authorized roots (anything else is refused, never auto-granted), and the
 * working directory must resolve inside the profile root. Thrown messages
 * never echo values.
 */

import { randomBytes } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Access } from "@cynrath/ackit-local-tools";
import { canonicalWorkspaceDir, insideRoots } from "./workspace-prefs.js";

export const TUNNEL_PROFILE_FILE = "tunnel-profile.json";

const MAX_PROFILE_BYTES = 4096;

const PROFILE = /^[A-Za-z0-9_.-]{1,80}$/;

/**
 * Managed tunnel identifier (local copy of the tunnel selected in
 * Tunnels management). Stored alongside the connection profile so Settings →
 * ChatGPT can show/edit it without touching the upstream profile YAML;
 * `tunnel-client init` still owns the authoritative profile file. The runtime
 * key is never stored here (see `tunnel.ts` + vault).
 */
const TUNNEL_ID = /^tunnel_(?:[a-z0-9]{32}|[a-z0-9]{4}_[a-z0-9]{32})$/;

export function validTunnelId(value: unknown): value is string {
  return typeof value === "string" && TUNNEL_ID.test(value);
}

export type TunnelProfile = {
  profile: string;
  root: string | null;
  cwd: string | null;
  /** Managed tunnel ID (`tunnel_...`); null when not set yet. */
  tunnelId?: string | null;
  enableWrite?: boolean;
  enableSearch?: boolean;
};

function profileFile(dir: string): string {
  return path.join(dir, TUNNEL_PROFILE_FILE);
}

function isProfile(value: unknown): value is TunnelProfile {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  if (typeof v["profile"] !== "string" || !PROFILE.test(v["profile"] as string)) return false;
  for (const key of ["root", "cwd"] as const) {
    const field = v[key];
    if (field !== null && (typeof field !== "string" || !path.isAbsolute(field as string))) {
      return false;
    }
  }
  for (const key of ["enableWrite", "enableSearch"] as const) {
    if (v[key] !== undefined && typeof v[key] !== "boolean") return false;
  }
  if (v["tunnelId"] !== undefined && v["tunnelId"] !== null && !validTunnelId(v["tunnelId"])) {
    return false;
  }
  return true;
}

function capabilities(
  value: Record<string, unknown>,
): Pick<TunnelProfile, "enableWrite" | "enableSearch"> {
  return {
    ...(value["enableWrite"] === true ? { enableWrite: true } : {}),
    ...(value["enableSearch"] === true ? { enableSearch: true } : {}),
  };
}

function tunnelIdOf(value: Record<string, unknown>): Pick<TunnelProfile, "tunnelId"> {
  return value["tunnelId"] === undefined || value["tunnelId"] === null
    ? {}
    : { tunnelId: value["tunnelId"] as string };
}

/** Raw stored profile (null when absent or invalid). Never throws. */
export function loadTunnelProfile(dir: string): TunnelProfile | null {
  try {
    const file = profileFile(dir);
    const st = lstatSync(file);
    if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_PROFILE_BYTES) return null;
    const v: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!isProfile(v)) return null;
    const record = v as Record<string, unknown>;
    return {
      profile: v.profile,
      root: v.root,
      cwd: v.cwd,
      ...tunnelIdOf(record),
      ...capabilities(record),
    };
  } catch {
    return null;
  }
}

async function writeProfile(dir: string, value: TunnelProfile): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = profileFile(dir);
  const tmp = `${file}.tmp-${randomBytes(6).toString("hex")}`;
  try {
    await writeFile(tmp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
    await rename(tmp, file);
  } finally {
    await unlink(tmp).catch(() => {});
  }
}

/**
 * Validate and persist the tunnel connection profile. The root must resolve
 * inside the CURRENT authorized roots and the working directory inside the
 * profile root; anything else throws without writing. Null root/cwd clears
 * that field; the profile name is always required.
 */
export async function saveTunnelProfile(
  dir: string,
  env: NodeJS.ProcessEnv,
  access: Access,
  raw: unknown,
): Promise<TunnelProfile> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Invalid tunnel profile");
  }
  const v = raw as Record<string, unknown>;
  if (typeof v["profile"] !== "string" || !PROFILE.test(v["profile"] as string)) {
    throw new Error("Invalid tunnel profile");
  }
  let root: string | null = null;
  if (v["root"] !== null && v["root"] !== undefined) {
    const canonical = await canonicalWorkspaceDir(env, v["root"]).catch(() => {
      throw new Error("Invalid tunnel root");
    });
    if (!insideRoots(canonical, access.workspaces)) {
      throw new Error("Tunnel root is outside authorized roots");
    }
    root = canonical;
  }
  let cwd: string | null = null;
  if (v["cwd"] !== null && v["cwd"] !== undefined) {
    if (root === null) throw new Error("Tunnel working directory needs a profile root");
    const canonical = await canonicalWorkspaceDir(env, v["cwd"]).catch(() => {
      throw new Error("Invalid tunnel working directory");
    });
    if (!insideRoots(canonical, [root])) {
      throw new Error("Tunnel working directory is outside the profile root");
    }
    cwd = canonical;
  }
  for (const key of ["enableWrite", "enableSearch"] as const) {
    if (v[key] !== undefined && typeof v[key] !== "boolean") {
      throw new Error("Invalid tunnel capability");
    }
  }
  if (v["tunnelId"] !== undefined && v["tunnelId"] !== null && !validTunnelId(v["tunnelId"])) {
    throw new Error("Invalid tunnel ID");
  }
  const value: TunnelProfile = {
    profile: v["profile"] as string,
    root,
    cwd,
    ...tunnelIdOf(v),
    ...capabilities(v),
  };
  await writeProfile(dir, value);
  return value;
}

/**
 * Re-validate a stored profile against the CURRENT authorized roots (for
 * snapshots). A revoked root or an orphaned cwd reports invalid; the stored
 * document itself is never modified here.
 */
export async function resolveTunnelProfile(
  env: NodeJS.ProcessEnv,
  access: Access,
  stored: TunnelProfile | null,
): Promise<{ profile: TunnelProfile | null; valid: boolean }> {
  if (stored === null) return { profile: null, valid: true };
  try {
    if (!PROFILE.test(stored.profile)) return { profile: stored, valid: false };
    if (
      stored.tunnelId !== undefined &&
      stored.tunnelId !== null &&
      !validTunnelId(stored.tunnelId)
    ) {
      return { profile: stored, valid: false };
    }
    let root: string | null = null;
    if (stored.root !== null) {
      root = await canonicalWorkspaceDir(env, stored.root);
      if (!insideRoots(root, access.workspaces)) return { profile: stored, valid: false };
    }
    if (stored.cwd !== null) {
      if (root === null) return { profile: stored, valid: false };
      const cwd = await canonicalWorkspaceDir(env, stored.cwd);
      if (!insideRoots(cwd, [root])) return { profile: stored, valid: false };
      return { profile: { ...stored, root, cwd }, valid: true };
    }
    return { profile: { ...stored, root, cwd: null }, valid: true };
  } catch {
    return { profile: stored, valid: false };
  }
}
