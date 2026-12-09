/**
 * ACKit-managed Secure MCP Tunnel client resolution + explicit install.
 *
 * The tunnel client binary itself is never bundled, downloaded, or executed
 * automatically: core stays offline-first (ADR-0038/ADR-0042). This module only
 * runs when the user explicitly chooses Install / re-detect / select-external
 * in Settings → ChatGPT (TASK-0148). No postinstall network/exec, no startup
 * network, no latest-tracking: the in-repo manifest pins exact `v0.0.22`
 * release archives with pre-verified SHA256 per platform.
 *
 * Security contract:
 * - HTTPS allowlist: only the manifest `allowlistedBaseUrl` (+ exact asset
 *   URLs) is fetched; off-host redirects are rejected by the caller-supplied
 *   fetch surface (tests pin this; production uses the same guard).
 * - Archive validation before activation: exact SHA256, compressed/extracted
 *   size + entry-count limits, no absolute paths, no `..`, no symlinks, no
 *   unexpected entries, staging + executable/version verification + atomic
 *   activation. Failure or cancellation keeps the previously working version.
 * - External binaries are validated before use (basename, absolute, regular
 *   file, `--version` pinned match); suspicious paths are rejected, never
 *   silently trusted. `PATH`/env lookup stays backward compatible.
 * - Runtime key never touches this module (installer handles bytes, not
 *   secrets); nothing here logs secrets, tunnel IDs, or raw provider output.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import {
  access,
  constants,
  lstat,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import { locateTunnelClient } from "./tunnel.js";
import { validTunnelId } from "./tunnel-profile.js";

export const TUNNEL_CLIENT_PINNED_VERSION = "v0.0.22";
export const TUNNEL_CLIENT_VERSION_NUMBER = "0.0.22";
export const TUNNEL_CLIENT_MANIFEST_FILE = "tunnel-client-manifest.json";
const MANIFEST_STATE_FILE = "tunnel-client.json";

type ManifestPlatform = {
  asset: string;
  sha256: string;
  size: number;
  url: string;
  supported: boolean | string;
  installNote: string;
};

export type TunnelClientManifest = {
  schemaVersion: 1;
  pinnedVersion: string;
  allowlistedBaseUrl: string;
  flavor: string;
  expectedBinary: { win32: string; default: string };
  limits: {
    maxArchiveBytes: number;
    maxExtractedBytes: number;
    maxEntries: number;
    maxEntryBytes: number;
  };
  platforms: Record<string, ManifestPlatform>;
};

export type TunnelClientSource = "ackit-managed" | "env" | "system" | "user-selected";

export type TunnelClientStatus =
  | { state: "missing"; path: null; source: null; version: null; detail: string }
  | {
      state: "ready" | "incompatible" | "unverified";
      path: string;
      source: TunnelClientSource;
      version: string | null;
      detail: string;
    };

export type ManagedClientRecord = {
  version: 1;
  pinnedVersion: string;
  path: string;
  source: "ackit-managed";
  installedAt: string;
};

function manifestCandidates(): string[] {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return [
    // Source checkout: packages/desktop/assets/...
    path.resolve(here, "..", "assets", TUNNEL_CLIENT_MANIFEST_FILE),
    // Built layouts: dist points back into the shipped assets tree.
    path.resolve(here, "..", "..", "assets", TUNNEL_CLIENT_MANIFEST_FILE),
    path.resolve(here, "assets", TUNNEL_CLIENT_MANIFEST_FILE),
  ];
}

/** Load the pinned install manifest (throws when absent/invalid). */
export async function loadTunnelClientManifest(): Promise<TunnelClientManifest> {
  for (const candidate of manifestCandidates()) {
    try {
      const st = await lstat(candidate);
      if (!st.isFile() || st.isSymbolicLink() || st.size > 65536) continue;
      const parsed = JSON.parse(await readFile(candidate, "utf8")) as TunnelClientManifest;
      if (
        parsed.schemaVersion !== 1 ||
        typeof parsed.allowlistedBaseUrl !== "string" ||
        typeof parsed.platforms !== "object"
      ) {
        continue;
      }
      return parsed;
    } catch {
      // Keep scanning the remaining candidates.
    }
  }
  throw new Error("Tunnel client manifest unavailable");
}

export function platformKey(
  platform: NodeJS.Platform | string = process.platform,
  arch: string = process.arch,
): string {
  const archNorm = arch === "x64" ? "x64" : arch === "arm64" ? "arm64" : arch;
  if (platform === "win32") return `win32-${archNorm}`;
  if (platform === "darwin") return `darwin-${archNorm}`;
  if (platform === "linux") return `linux-${archNorm}`;
  return `${String(platform)}-${archNorm}`;
}

function binaryName(platform: NodeJS.Platform | string, manifest: TunnelClientManifest): string {
  return platform === "win32" ? manifest.expectedBinary.win32 : manifest.expectedBinary.default;
}

/** ACKit-managed install root: owned state dir, never config/log/vault. */
export function managedClientDir(stateDir: string, pinned = TUNNEL_CLIENT_PINNED_VERSION): string {
  return path.join(stateDir, "tools", "tunnel-client", pinned);
}

export function managedClientBinary(
  stateDir: string,
  platform: NodeJS.Platform | string = process.platform,
  manifest?: TunnelClientManifest,
): string {
  const name =
    manifest !== undefined
      ? binaryName(platform, manifest)
      : platform === "win32"
        ? "tunnel-client.exe"
        : "tunnel-client";
  return path.join(managedClientDir(stateDir), name);
}

function managedRecordFile(stateDir: string): string {
  return path.join(stateDir, "tools", "tunnel-client", MANIFEST_STATE_FILE);
}

const EXTERNAL_STATE_FILE = "tunnel-client-select.json";

function externalRecordFile(stateDir: string): string {
  return path.join(stateDir, "tools", "tunnel-client", EXTERNAL_STATE_FILE);
}

type ExternalClientRecord = {
  version: 1;
  path: string;
  source: "user-selected";
  selectedAt: string;
};

/** User-selected external binary (validated on save, re-checked on resolve). */
export async function readExternalClientRecord(stateDir: string): Promise<string | null> {
  try {
    const file = externalRecordFile(stateDir);
    const st = await lstat(file);
    if (!st.isFile() || st.isSymbolicLink() || st.size > 4096) return null;
    const v = JSON.parse(await readFile(file, "utf8")) as Partial<ExternalClientRecord>;
    if (v.version !== 1 || v.source !== "user-selected" || typeof v.path !== "string") return null;
    if (!path.isAbsolute(v.path)) return null;
    return v.path;
  } catch {
    return null;
  }
}

/**
 * Persist a user-selected external binary after full validation
 * (basename, regular file, pinned `--version`). Never auto-trusts PATH/env.
 */
export async function saveExternalClientRecord(
  stateDir: string,
  rawPath: unknown,
  options: { platform?: NodeJS.Platform | string; execFn?: ExecFileFn } = {},
): Promise<{ path: string; version: string }> {
  if (typeof rawPath !== "string") throw new Error("Select an absolute tunnel client path");
  const checked = await validateExternalClient(rawPath, options);
  const record: ExternalClientRecord = {
    version: 1,
    path: checked.path,
    source: "user-selected",
    selectedAt: new Date().toISOString(),
  };
  await mkdir(path.dirname(externalRecordFile(stateDir)), { recursive: true, mode: 0o700 });
  const tmp = `${externalRecordFile(stateDir)}.tmp`;
  await writeFile(tmp, JSON.stringify(record), { flag: "w", mode: 0o600 });
  await rename(tmp, externalRecordFile(stateDir));
  return checked;
}

async function readManagedRecord(stateDir: string): Promise<ManagedClientRecord | null> {
  try {
    const st = await lstat(managedRecordFile(stateDir));
    if (!st.isFile() || st.isSymbolicLink() || st.size > 4096) return null;
    const v = JSON.parse(
      await readFile(managedRecordFile(stateDir), "utf8"),
    ) as ManagedClientRecord;
    if (v.version !== 1 || v.source !== "ackit-managed" || typeof v.path !== "string") return null;
    if (!path.isAbsolute(v.path)) return null;
    return v;
  } catch {
    return null;
  }
}

async function executableFile(candidate: string): Promise<boolean> {
  try {
    if (path.basename(candidate) === "") return false;
    await access(candidate, constants.X_OK);
    return (await stat(candidate)).isFile();
  } catch {
    return false;
  }
}

export type ExecFileFn = (
  exe: string,
  args: string[],
) => Promise<{ stdout: string; stderr: string }>;

async function defaultExecFile(
  exe: string,
  args: string[],
): Promise<{ stdout: string; stderr: string }> {
  const { execFile } = await import("node:child_process");
  return await new Promise((resolve, reject) => {
    execFile(exe, args, { windowsHide: true, timeout: 15000 }, (error, stdout, stderr) => {
      if (error) {
        reject(error);
        return;
      }
      resolve({ stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    });
  });
}

/**
 * Extract the `X.Y.Z` core from `tunnel-client --version` output (null when
 * unparseable). Accepts the official spellings with or without a leading
 * `v` and with or without `+build` metadata (e.g. the real Windows client
 * reports `0.0.22+<sha>`). A `-prerelease`/`-dirty` suffix never matches:
 * such builds must surface as unverified/incompatible, never as the pinned
 * release (fail-closed version identity).
 */
export function parseClientVersion(output: string): string | null {
  const text = String(output ?? "");
  // Prefix excludes version characters AND "." so "a1.2.3"/"10.0.22" cannot
  // yield a partial core; suffix excludes "-", "." and alphanumerics so
  // "0.0.22-rc1"/"1.2.3.4" never resolve to a release core.
  const m =
    /(?:^|[^0-9A-Za-z.])v?(\d{1,4}\.\d{1,4}\.\d{1,4})(?:\+[0-9A-Za-z.-]{1,64})?(?=$|[\s"'(),\];:}])/m.exec(
      text,
    );
  if (!m) return null;
  const version = m[1];
  return typeof version === "string" ? version : null;
}

export async function probeClientVersion(
  exe: string,
  execFn: ExecFileFn = defaultExecFile,
): Promise<string | null> {
  try {
    const { stdout, stderr } = await execFn(exe, ["--version"]);
    return parseClientVersion(`${stdout}\n${stderr}`);
  } catch {
    return null;
  }
}

function sourceOf(resolved: string, env: NodeJS.ProcessEnv): TunnelClientSource {
  const viaEnv = env["LOCAL_MCP_TUNNEL_CLIENT"];
  if (typeof viaEnv === "string" && viaEnv !== "" && path.resolve(viaEnv) === resolved) {
    return "env";
  }
  const localAppData = env["LOCALAPPDATA"];
  if (
    typeof localAppData === "string" &&
    localAppData !== "" &&
    resolved.startsWith(path.join(localAppData, "OpenAI"))
  ) {
    return "system";
  }
  return "system";
}

/**
 * Canonical resolver: ACKit-managed record first (when it still exists),
 * then the user-selected external record, otherwise the existing
 * `locateTunnelClient` order (env → provider install → home bins → PATH).
 * Never requires env vars or a source checkout.
 */
export async function resolveTunnelClient(
  env: NodeJS.ProcessEnv = process.env,
  options: { stateDir?: string; platform?: NodeJS.Platform | string } = {},
): Promise<{ path: string; source: TunnelClientSource } | null> {
  if (options.stateDir) {
    const record = await readManagedRecord(options.stateDir);
    if (record && (await executableFile(record.path))) {
      return { path: path.resolve(record.path), source: "ackit-managed" };
    }
    const managed = managedClientBinary(options.stateDir, options.platform ?? process.platform);
    if (await executableFile(managed)) {
      return { path: path.resolve(managed), source: "ackit-managed" };
    }
    const external = await readExternalClientRecord(options.stateDir);
    if (external && (await executableFile(external))) {
      return { path: path.resolve(external), source: "user-selected" };
    }
  }
  const found = await locateTunnelClient(env, options.platform ?? process.platform);
  if (!found) return null;
  return { path: found, source: sourceOf(found, env) };
}

export type ProfileExecResult = { exitCode: number; stdout: string; stderr: string };

export type ProfileExecFn = (
  exe: string,
  args: string[],
  options?: { timeoutMs?: number; env?: NodeJS.ProcessEnv },
) => Promise<ProfileExecResult>;

async function defaultProfileExec(
  exe: string,
  args: string[],
  options: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<ProfileExecResult> {
  const { execFile } = await import("node:child_process");
  // The key overlay merges over the inherited environment (execFile
  // replaces the whole environment when `env` is set; dropping SYSTEMROOT /
  // PATH would break the child on Windows). Only CONTROL_PLANE_API_KEY is
  // ever added here; nothing is removed.
  const env = options.env === undefined ? undefined : { ...process.env, ...options.env };
  return await new Promise((resolve) => {
    execFile(
      exe,
      args,
      {
        windowsHide: true,
        timeout: options.timeoutMs ?? 60000,
        maxBuffer: 1048576,
        ...(env === undefined ? {} : { env }),
      },
      (error, stdout, stderr) => {
        const out = String(stdout ?? "");
        const err = String(stderr ?? "");
        if (error && typeof (error as NodeJS.ErrnoException).code === "string") {
          const code =
            typeof (error as { code?: unknown }).code === "number"
              ? (error as { code: number }).code
              : 1;
          resolve({ exitCode: code, stdout: out.slice(0, 4096), stderr: err.slice(0, 4096) });
          return;
        }
        resolve({
          exitCode: error ? 1 : 0,
          stdout: out.slice(0, 4096),
          stderr: err.slice(0, 4096),
        });
      },
    );
  });
}

/**
 * Upstream sample used for first-use profile creation. This is the sample the
 * 8 Dec 2026 field acceptance verified (`init --sample
 * sample_mcp_stdio_local --profile local-readonly --tunnel-id ...
 * --mcp-command ...`); never silently switch samples.
 */
export const TUNNEL_PROFILE_SAMPLE = "sample_mcp_stdio_local";

const TUNNEL_PROFILE_NAME = /^[A-Za-z0-9_.-]{1,80}$/;

const MAX_UPSTREAM_PROFILE_BYTES = 65536;

/**
 * Candidate upstream profile directories (`tunnel-client profiles` home),
 * in lookup order. Honors the documented override first, then every
 * platform convention location — Roaming *and* Local AppData on Windows
 * (field setups landed in either), XDG then `~/.config` on POSIX.
 * Detection tries each in order and takes the first profile file hit;
 * an empty list means detection is skipped.
 */
export function defaultUpstreamProfileDirs(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform | string = process.platform,
): string[] {
  const override = env["TUNNEL_CLIENT_PROFILE_DIR"];
  if (typeof override === "string" && override !== "") return [override];
  const dirs: string[] = [];
  if (platform === "win32") {
    for (const base of [env["APPDATA"], env["LOCALAPPDATA"]]) {
      if (typeof base === "string" && base !== "" && !dirs.includes(base)) {
        dirs.push(path.join(base, "tunnel-client"));
      }
    }
    return dirs;
  }
  const xdg = env["XDG_CONFIG_HOME"];
  if (typeof xdg === "string" && xdg !== "") return [path.join(xdg, "tunnel-client")];
  const home = env["HOME"] ?? env["USERPROFILE"] ?? homedir();
  if (typeof home !== "string" || home === "") return [];
  return [path.join(home, ".config", "tunnel-client")];
}

/**
 * Default upstream profile directory: the first candidate. Kept for
 * callers that only need a display path.
 */
export function defaultUpstreamProfileDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform | string = process.platform,
): string | null {
  return defaultUpstreamProfileDirs(env, platform)[0] ?? null;
}

type UpstreamProfileScan =
  | { state: "absent" }
  | { state: "unreadable" }
  | { state: "valid"; tunnelId: string };

/**
 * Scan the candidate upstream profile homes for `<name>.yaml` and read
 * `control_plane.tunnel_id` with a strict, minimal YAML-subset scan.
 * Never throws, never logs file content. Distinguishes "no profile file"
 * (safe to create) from "file present but unusable" (never overwrite):
 * absence, oversize, symlink, parse failure, and invalid IDs are
 * fail-closed. Test-only `upstreamDir` replaces the platform lookup.
 */
async function scanUpstreamProfile(
  profile: string,
  options: {
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform | string;
    upstreamDir?: string;
  } = {},
): Promise<UpstreamProfileScan> {
  try {
    if (!TUNNEL_PROFILE_NAME.test(profile)) return { state: "absent" };
    const env = options.env ?? process.env;
    const platform = options.platform ?? process.platform;
    const dirs =
      options.upstreamDir !== undefined
        ? [options.upstreamDir]
        : defaultUpstreamProfileDirs(env, platform);
    for (const dir of dirs) {
      if (!dir) continue;
      const file = path.join(dir, `${profile}.yaml`);
      let st: Awaited<ReturnType<typeof lstat>> | undefined;
      try {
        st = await lstat(file);
      } catch {
        continue;
      }
      if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_UPSTREAM_PROFILE_BYTES) {
        return { state: "unreadable" };
      }
      let text: string;
      try {
        text = await readFile(file, "utf8");
      } catch {
        return { state: "unreadable" };
      }
      let inControlPlane = false;
      for (const rawLine of text.split("\n")) {
        const line = rawLine.replace(/\r$/, "");
        if (/^\S/.test(line)) {
          inControlPlane = /^control_plane\s*:\s*(#.*)?$/.test(line);
          continue;
        }
        if (!inControlPlane) continue;
        const m = /^[ \t]+tunnel_id\s*:\s*(.+?)\s*$/.exec(line);
        if (!m) continue;
        // Tolerate quoting and trailing comments; validate strictly.
        const candidate = (m[1] ?? "").split(/\s+#/)[0] ?? "";
        const unquoted = candidate.trim().replace(/^["']|["']$/g, "");
        return validTunnelId(unquoted)
          ? { state: "valid", tunnelId: unquoted }
          : { state: "unreadable" };
      }
      return { state: "unreadable" };
    }
    return { state: "absent" };
  } catch {
    return { state: "unreadable" };
  }
}

/**
 * Read the tunnel ID from an existing upstream profile file
 * (`<name>.yaml`, `control_plane.tunnel_id`). Valid `tunnel_...`
 * reference or null when absent/unusable (fail-closed, never throws,
 * never logs file content).
 */
export async function readUpstreamProfileTunnelId(
  profile: string,
  options: {
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform | string;
    upstreamDir?: string;
  } = {},
): Promise<string | null> {
  const scan = await scanUpstreamProfile(profile, options);
  return scan.state === "valid" ? scan.tunnelId : null;
}

/**
 * Ensure the upstream `tunnel-client` profile exists and validates.
 * Explicit user action only (Settings → ChatGPT → Oluştur/doğrula):
 * - `doctor --profile <name>` exit 0 → reuse, never touched.
 * - otherwise `init --sample ... --profile ... --tunnel-id ... --mcp-command ...`
 *   once, then `doctor` again to confirm.
 * Secret-free: the runtime key is never written (the profile references
 * `env:CONTROL_PLANE_API_KEY`); raw child output is never retained, logged,
 * or embedded in errors — only the redacted category + exit code.
 */
export async function ensureTunnelProfile(options: {
  clientPath: string;
  profile: string;
  tunnelId: string;
  mcpCommand: string;
  execFn?: ProfileExecFn;
  /**
   * Explicit runtime key for this verification only: travels exclusively in
   * the spawned child environment (never argv, disk, logs, or errors) and
   * lives only for the duration of these calls. Omit when the vault holds
   * no key — doctor then reports the missing key explicitly instead.
   */
  apiKey?: string;
  /** Test-only upstream profile dir override (fixture archives). */
  upstreamDir?: string;
  /** Resident environment for upstream dir lookup (defaults to process.env). */
  env?: NodeJS.ProcessEnv;
}): Promise<{ reused: boolean; detail: string }> {
  const { clientPath, profile, tunnelId, mcpCommand } = options;
  if (!TUNNEL_PROFILE_NAME.test(profile)) throw new Error("Invalid tunnel profile");
  if (!validTunnelId(tunnelId)) throw new Error("Invalid tunnel ID");
  if (typeof mcpCommand !== "string" || mcpCommand === "" || mcpCommand.length > 8192) {
    throw new Error("Invalid MCP command");
  }
  if (
    options.apiKey !== undefined &&
    (typeof options.apiKey !== "string" || !/^sk-[^\s]{17,8189}$/.test(options.apiKey))
  ) {
    throw new Error("Invalid runtime credential");
  }
  const execFn = options.execFn ?? defaultProfileExec;
  const childEnv =
    options.apiKey === undefined ? undefined : { CONTROL_PLANE_API_KEY: options.apiKey };
  const runDoctor = () =>
    execFn(
      clientPath,
      ["doctor", "--profile", profile],
      childEnv === undefined ? { timeoutMs: 30000 } : { timeoutMs: 30000, env: childEnv },
    );
  const first = await runDoctor();
  if (first.exitCode === 0) return { reused: true, detail: "profile-valid" };
  const firstHint = classifyProfileDiagnostic(`${first.stderr}\n${first.stdout}`);
  // A missing key is actionable in the panel, never a reason to rebuild:
  // without the key, doctor cannot distinguish anything else.
  if (firstHint === "runtime key required") {
    throw new Error("Runtime key required for verification; enter it in ChatGPT settings");
  }
  // An invalid doctor result alone never justifies recreating the profile.
  // Only a provably absent profile file (with no other signal) may take the
  // create path; a present-but-unusable file is reported and left untouched.
  const scan = await scanUpstreamProfile(profile, {
    env: options.env,
    upstreamDir: options.upstreamDir,
  });
  if (scan.state !== "absent") {
    throw new Error(
      `Existing upstream profile failed verification${
        firstHint === null ? "" : `: ${firstHint}`
      }; not overwritten`,
    );
  }
  if (firstHint !== null && firstHint !== "profile or tunnel ID rejected") {
    throw new Error(redactedProfileError(first));
  }
  const init = await execFn(
    clientPath,
    [
      "init",
      "--sample",
      TUNNEL_PROFILE_SAMPLE,
      "--profile",
      profile,
      "--tunnel-id",
      tunnelId,
      "--mcp-command",
      mcpCommand,
    ],
    childEnv === undefined ? { timeoutMs: 60000 } : { timeoutMs: 60000, env: childEnv },
  );
  if (init.exitCode !== 0) {
    throw new Error(redactedProfileError(init));
  }
  const second = await runDoctor();
  if (second.exitCode !== 0) {
    throw new Error(redactedProfileError(second));
  }
  return { reused: false, detail: "profile-created" };
}

function redactedProfileError(result: ProfileExecResult): string {
  const hint = classifyProfileDiagnostic(`${result.stderr}\n${result.stdout}`);
  const suffix = hint === null ? "" : `: ${hint}`;
  return `Upstream profile setup failed (exit ${result.exitCode})${suffix}`;
}

/** Redacted category for setup-command output (never returns raw text). */
export function classifyProfileDiagnostic(text: string): string | null {
  if (/\b429\b|rate.limit|too many requests/i.test(text)) return "rate-limited (429)";
  // A missing key is its own actionable category: it must surface as
  // "provide the key", never as a generic auth failure and never as a
  // reason to recreate the profile. Checked before the auth branch because
  // "missing API key" also matches the looser auth pattern below.
  if (
    /\bCONTROL_PLANE_API_KEY\b[\s\S]{0,80}\b(missing|unset|empty|not set)\b|\b(missing|required)\b[\s\S]{0,80}\b(api[\s_-]?key|credential)\b|\bapi[\s_-]?key\b[\s\S]{0,80}\b(missing|not set|unset|required)\b/i.test(
      text,
    )
  ) {
    return "runtime key required";
  }
  if (/\b401\b|unauthenticated|invalid.api.key|missing.api.key|authentication failed/i.test(text)) {
    return "authentication failed";
  }
  if (/\b403\b|forbidden|permission denied/i.test(text)) return "access denied";
  if (/tunnel[_-]?id|unknown profile|no such profile|profile not found/i.test(text)) {
    return "profile or tunnel ID rejected";
  }
  return null;
}

/** Validate a user-selected external binary before use (never silently trust). */
export async function validateExternalClient(
  raw: string,
  options: {
    platform?: NodeJS.Platform | string;
    execFn?: ExecFileFn;
  } = {},
): Promise<{ path: string; version: string }> {
  if (typeof raw !== "string" || raw === "" || raw.length > 8192) {
    throw new Error("Invalid tunnel client path");
  }
  if (!path.isAbsolute(raw)) throw new Error("Select an absolute tunnel client path");
  if (raw.includes("..")) throw new Error("Invalid tunnel client path");
  if (/^[\\/]{2}/.test(raw))
    throw new Error("Network paths are not accepted for the tunnel client");
  const platform = options.platform ?? process.platform;
  const expected = platform === "win32" ? "tunnel-client.exe" : "tunnel-client";
  if (path.basename(raw) !== expected) throw new Error("Not a supported tunnel client binary");
  let st: Awaited<ReturnType<typeof lstat>> | undefined;
  try {
    st = await lstat(raw);
  } catch {
    throw new Error("Tunnel client not found at the selected path");
  }
  if (!st.isFile() || st.isSymbolicLink())
    throw new Error("Tunnel client path is not a regular file");
  try {
    await access(raw, constants.X_OK);
  } catch {
    throw new Error("Tunnel client is not executable");
  }
  const version = await probeClientVersion(raw, options.execFn ?? defaultExecFile);
  if (version !== TUNNEL_CLIENT_VERSION_NUMBER) {
    throw new Error(
      version === null
        ? "Tunnel client version could not be verified"
        : `Unsupported tunnel client version v${version} (expected v${TUNNEL_CLIENT_VERSION_NUMBER})`,
    );
  }
  return { path: path.resolve(raw), version };
}

/** Describe client readiness for Settings → ChatGPT (status-only, no secrets). */
export async function describeTunnelClient(
  env: NodeJS.ProcessEnv = process.env,
  options: {
    stateDir?: string;
    platform?: NodeJS.Platform | string;
    arch?: string;
    execFn?: ExecFileFn;
  } = {},
): Promise<TunnelClientStatus> {
  const platform = options.platform ?? process.platform;
  const manifest = await loadTunnelClientManifest().catch(() => null);
  const resolved = await resolveTunnelClient(env, {
    stateDir: options.stateDir,
    platform,
  });
  if (!resolved) {
    return { state: "missing", path: null, source: null, version: null, detail: "missing" };
  }
  const version = await probeClientVersion(resolved.path, options.execFn ?? defaultExecFile);
  if (version === null) {
    return {
      state: "unverified",
      path: resolved.path,
      source: resolved.source,
      version: null,
      detail: "version-unverified",
    };
  }
  if (manifest && version !== TUNNEL_CLIENT_VERSION_NUMBER) {
    return {
      state: "incompatible",
      path: resolved.path,
      source: resolved.source,
      version,
      detail: `incompatible-version-v${version}`,
    };
  }
  if (version !== TUNNEL_CLIENT_VERSION_NUMBER) {
    return {
      state: "incompatible",
      path: resolved.path,
      source: resolved.source,
      version,
      detail: `incompatible-version-v${version}`,
    };
  }
  return {
    state: "ready",
    path: resolved.path,
    source: resolved.source,
    version,
    detail: "ready",
  };
}

// ---------------------------------------------------------------------------
// Minimal ZIP extraction (stored + deflated only, no new runtime dependency).
// ---------------------------------------------------------------------------

function at(buf: Buffer, off: number): number {
  const value = buf[off];
  if (value === undefined) throw new Error("Archive is truncated");
  return value;
}

function readU16(buf: Buffer, off: number): number {
  return at(buf, off) | (at(buf, off + 1) << 8);
}

function readU32(buf: Buffer, off: number): number {
  return (
    (at(buf, off) |
      (at(buf, off + 1) << 8) |
      (at(buf, off + 2) << 16) |
      (at(buf, off + 3) << 24)) >>>
    0
  );
}

function findEndOfCentralDir(buf: Buffer): number {
  const sig = 0x06054b50;
  for (let off = buf.length - 22; off >= 0; off -= 1) {
    if (readU32(buf, off) === sig) {
      const commentLen = readU16(buf, off + 20);
      if (off + 22 + commentLen === buf.length) return off;
    }
  }
  throw new Error("Archive is not a valid ZIP (end record missing)");
}

/** Extract allowlisted entries from ZIP bytes with traversal/symlink/size guards. */
export function extractZipEntries(
  bytes: Buffer,
  options: { maxEntries: number; maxEntryBytes: number; maxTotalBytes: number },
): Map<string, Buffer> {
  if (bytes.length > options.maxTotalBytes * 4) throw new Error("Archive too large");
  const eocd = findEndOfCentralDir(bytes);
  const count = readU16(bytes, eocd + 10);
  const cdSize = readU32(bytes, eocd + 12);
  const cdOff = readU32(bytes, eocd + 16);
  if (count > options.maxEntries) throw new Error("Archive has too many entries");
  if (cdOff + cdSize > bytes.length) throw new Error("Archive central directory is corrupt");
  const out = new Map<string, Buffer>();
  let off: number = cdOff;
  let total = 0;
  const seen = new Set<string>();
  for (let i = 0; i < count; i += 1) {
    if (readU32(bytes, off) !== 0x02014b50) throw new Error("Archive central directory is corrupt");
    const method = readU16(bytes, off + 10);
    const compSize = readU32(bytes, off + 20);
    const uncompSize = readU32(bytes, off + 24);
    const nameLen = readU16(bytes, off + 28);
    const extraLen = readU16(bytes, off + 30);
    const commentLen = readU16(bytes, off + 32);
    const externalAttrs = readU32(bytes, off + 38);
    const localOff = readU32(bytes, off + 42);
    const name = bytes.subarray(off + 46, off + 46 + nameLen).toString("utf8");
    off += 46 + nameLen + extraLen + commentLen;
    if (name === "" || name.endsWith("/")) continue;
    const normalized = name.replace(/\\/g, "/");
    if (
      normalized.startsWith("/") ||
      /^[A-Za-z]:/.test(normalized) ||
      normalized.split("/").includes("..") ||
      normalized.length > 256
    ) {
      throw new Error("Archive contains an unsafe path");
    }
    // Symlink entries carry the UNIX file-type bits 0120000 in the high word.
    if (((externalAttrs >>> 16) & 0o170000) === 0o120000) {
      throw new Error("Archive contains a symlink");
    }
    if (seen.has(normalized)) throw new Error("Archive has duplicate entries");
    seen.add(normalized);
    if (uncompSize > options.maxEntryBytes || compSize > options.maxEntryBytes) {
      throw new Error("Archive entry too large");
    }
    if (readU32(bytes, localOff) !== 0x04034b50) throw new Error("Archive local header is corrupt");
    const lfNameLen = readU16(bytes, localOff + 26);
    const lfExtraLen = readU16(bytes, localOff + 28);
    const dataStart = localOff + 30 + lfNameLen + lfExtraLen;
    if (dataStart + compSize > bytes.length) throw new Error("Archive entry is truncated");
    let data: Buffer;
    if (method === 0) {
      data = bytes.subarray(dataStart, dataStart + compSize);
      if (data.length !== uncompSize) throw new Error("Archive entry size mismatch");
    } else if (method === 8) {
      data = inflateRawSync(bytes.subarray(dataStart, dataStart + compSize));
      if (data.length !== uncompSize) throw new Error("Archive entry size mismatch");
    } else {
      throw new Error("Archive uses an unsupported compression method");
    }
    total += data.length;
    if (total > options.maxTotalBytes) throw new Error("Archive extracts too much data");
    out.set(normalized, Buffer.from(data));
  }
  return out;
}

export type FetchFn = (url: string) => Promise<{ bytes: Buffer; finalUrl: string }>;

function assertAllowlisted(url: string, manifest: TunnelClientManifest): void {
  if (!url.startsWith(manifest.allowlistedBaseUrl)) {
    throw new Error("Refusing to download outside the allowlisted release base URL");
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Invalid download URL");
  }
  if (parsed.protocol !== "https:") throw new Error("Tunnel client downloads require HTTPS");
}

/**
 * Release-asset CDNs redirect the allowlisted `github.com/.../download/...`
 * URL to a signed `release-assets.githubusercontent.com` URL for the same
 * asset. Accept exactly that hop (same asset file name, HTTPS, allowlisted
 * CDN host); anything else fails closed like a direct off-host fetch.
 */
export function isAllowedDownloadResult(
  entryUrl: string,
  asset: string,
  finalUrl: string,
): boolean {
  if (finalUrl === entryUrl) return true;
  let entry: URL;
  let final: URL;
  try {
    entry = new URL(entryUrl);
    final = new URL(finalUrl);
  } catch {
    return false;
  }
  if (entry.protocol !== "https:" || final.protocol !== "https:") return false;
  if (final.host !== "release-assets.githubusercontent.com") return false;
  if (entry.host !== "github.com") return false;
  return final.pathname.endsWith(`/${asset}`);
}

/** Explicit-install HTTPS fetch with manual redirect handling (no auto-follow). */
export async function fetchReleaseAsset(
  url: string,
  manifest: TunnelClientManifest,
  asset: string,
  options: { maxBytes?: number; maxRedirects?: number } = {},
): Promise<{ bytes: Buffer; finalUrl: string }> {
  assertAllowlisted(url, manifest);
  const maxBytes = options.maxBytes ?? manifest.limits.maxArchiveBytes;
  const maxRedirects = options.maxRedirects ?? 3;
  let current = url;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const response = await fetch(current, { redirect: "manual" });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new Error("Tunnel client download redirected without a location");
      const next = new URL(location, current).toString();
      if (!isAllowedDownloadResult(url, asset, next)) {
        throw new Error("Tunnel client download redirected; refusing to continue");
      }
      current = next;
      continue;
    }
    if (!response.ok) throw new Error(`Tunnel client download failed (HTTP ${response.status})`);
    const announced = response.headers.get("content-length");
    if (announced !== null && Number.parseInt(announced, 10) > maxBytes) {
      throw new Error("Downloaded archive too large");
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > maxBytes) throw new Error("Downloaded archive too large");
    return { bytes, finalUrl: current };
  }
  throw new Error("Tunnel client download redirected too many times");
}

function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function shaEquals(actualHex: string, expectedHex: string): boolean {
  const a = Buffer.from(actualHex, "utf8");
  const b = Buffer.from(expectedHex.toLowerCase(), "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Explicit user-initiated install into the ACKit-managed location.
 * Never called automatically (no postinstall/startup/network callers).
 * A present, pinned-version client is reused without any download
 * (`reused: true`); checking (`client-check`) and installing stay separate
 * user actions.
 */
export async function installTunnelClient(options: {
  stateDir: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform | string;
  arch?: string;
  fetchFn: FetchFn;
  execFn?: ExecFileFn;
  report?: (line: string) => void;
  /** Test-only manifest override (fixture archives); production omits it. */
  manifest?: TunnelClientManifest;
}): Promise<{ path: string; version: string; reused: boolean }> {
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const report = options.report ?? (() => {});
  if (platform === "darwin") {
    throw new Error(
      "On macOS install tunnel-client with Homebrew (brew install openai/tools/tunnel-client); direct ZIP install is not offered (Gatekeeper/notarization).",
    );
  }
  const manifest = options.manifest ?? (await loadTunnelClientManifest());
  const key = platformKey(platform, arch);
  const entry = manifest.platforms[key] as ManifestPlatform | undefined;
  if (!entry) throw new Error(`Tunnel client is not available for ${key}`);
  if (entry.supported !== true) {
    throw new Error(`Tunnel client direct install is not offered for ${key}`);
  }
  // No redundant download: a verified pinned-version client (managed,
  // user-selected, or system) is reused as-is.
  const existing = await resolveTunnelClient(options.env ?? process.env, {
    stateDir: options.stateDir,
    platform,
  });
  if (existing) {
    const version = await probeClientVersion(existing.path, options.execFn ?? defaultExecFile);
    if (version === TUNNEL_CLIENT_VERSION_NUMBER) {
      report(`Tunnel client already installed: v${version} (${existing.source})`);
      return { path: existing.path, version, reused: true };
    }
  }
  assertAllowlisted(entry.url, manifest);
  const targetDir = managedClientDir(options.stateDir);
  const targetBin = managedClientBinary(options.stateDir, platform, manifest);
  // Keep the working client untouched until the replacement verifies.
  const { bytes, finalUrl } = await options.fetchFn(entry.url);
  if (!isAllowedDownloadResult(entry.url, entry.asset, finalUrl)) {
    throw new Error("Tunnel client download redirected; refusing to continue");
  }
  if (bytes.length > manifest.limits.maxArchiveBytes)
    throw new Error("Downloaded archive too large");
  if (bytes.length !== entry.size) {
    throw new Error("Downloaded archive size mismatch");
  }
  if (!shaEquals(sha256Hex(bytes), entry.sha256)) {
    throw new Error("Downloaded archive hash mismatch");
  }
  const entries = extractZipEntries(bytes, {
    maxEntries: manifest.limits.maxEntries,
    maxEntryBytes: manifest.limits.maxEntryBytes,
    maxTotalBytes: manifest.limits.maxExtractedBytes,
  });
  const expected = binaryName(platform, manifest);
  const binaryKey = [...entries.keys()].find((n) => n === expected || n.endsWith(`/${expected}`));
  if (!binaryKey) throw new Error("Archive does not contain the expected tunnel client binary");
  const binary = entries.get(binaryKey);
  if (!binary || binary.length === 0 || binary.length > manifest.limits.maxEntryBytes) {
    throw new Error("Archive binary is unusable");
  }
  // Staging: fresh temp dir next to the target, then atomic rename.
  const staging = `${targetDir}.staging-${Date.now().toString(36)}`;
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true, mode: 0o700 });
  try {
    const stagedBin = path.join(staging, expected);
    await writeFile(stagedBin, binary, { flag: "wx", mode: platform === "win32" ? 0o666 : 0o755 });
    // Preserve sibling license/attribution files from the same archive.
    for (const [name, data] of entries) {
      if (name === binaryKey) continue;
      const lower = name.toLowerCase();
      if (!/(license|notice|attribution|third-party)/.test(lower)) continue;
      if (data.length > 1048576) continue;
      const base = path.basename(name);
      if (base === "" || base.length > 128) continue;
      await writeFile(path.join(staging, base), data, { flag: "wx", mode: 0o600 });
    }
    try {
      await access(stagedBin, constants.X_OK);
    } catch {
      throw new Error("Staged tunnel client is not executable");
    }
    const version = await probeClientVersion(stagedBin, options.execFn ?? defaultExecFile);
    if (version !== TUNNEL_CLIENT_VERSION_NUMBER) {
      throw new Error(
        version === null
          ? "Staged tunnel client version could not be verified"
          : `Staged tunnel client version mismatch (v${version})`,
      );
    }
    // Atomic activation: stage → target (previous version dir is the pinned
    // dir itself; keep a backup copy for rollback on this install only).
    const backup = `${targetDir}.backup-${Date.now().toString(36)}`;
    const hadPrevious = await executableFile(targetBin);
    if (hadPrevious) {
      await rm(backup, { recursive: true, force: true });
      await mkdir(path.dirname(backup), { recursive: true, mode: 0o700 });
      const { cp } = await import("node:fs/promises");
      await cp(targetDir, backup, { recursive: true });
    }
    try {
      await rm(targetDir, { recursive: true, force: true });
      await mkdir(path.dirname(targetDir), { recursive: true, mode: 0o700 });
      await rename(staging, targetDir);
    } catch (error) {
      if (hadPrevious) {
        await rm(targetDir, { recursive: true, force: true }).catch(() => {});
        await rename(backup, targetDir).catch(() => {});
      }
      throw error;
    }
    await rm(backup, { recursive: true, force: true }).catch(() => {});
    const record: ManagedClientRecord = {
      version: 1,
      pinnedVersion: TUNNEL_CLIENT_PINNED_VERSION,
      path: targetBin,
      source: "ackit-managed",
      installedAt: new Date().toISOString(),
    };
    await mkdir(path.dirname(managedRecordFile(options.stateDir)), {
      recursive: true,
      mode: 0o700,
    });
    const tmp = `${managedRecordFile(options.stateDir)}.tmp`;
    await writeFile(tmp, JSON.stringify(record), { flag: "w", mode: 0o600 });
    await rename(tmp, managedRecordFile(options.stateDir));
    report(`Tunnel client installed: ${TUNNEL_CLIENT_PINNED_VERSION}`);
    return { path: path.resolve(targetBin), version: TUNNEL_CLIENT_VERSION_NUMBER, reused: false };
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
  }
}

/** Probe helper for tests: build an in-memory ZIP with stored entries. */
export function buildTestZip(files: Record<string, Buffer>): Buffer {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt16LE(0, 14);
    local.writeUInt32LE(0, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, data);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0, 10);
    header.writeUInt16LE(0, 12);
    header.writeUInt16LE(0, 14);
    header.writeUInt32LE(0, 18);
    header.writeUInt32LE(data.length, 20);
    header.writeUInt32LE(data.length, 24);
    header.writeUInt16LE(nameBuf.length, 28);
    header.writeUInt16LE(0, 30);
    header.writeUInt16LE(0, 32);
    header.writeUInt16LE(0, 34);
    header.writeUInt16LE(0, 36);
    header.writeUInt32LE((0o100644 * 65536) >>> 0, 38);
    header.writeUInt32LE(offset, 42);
    central.push(header, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cdStart = offset;
  const cd = Buffer.concat(central);
  chunks.push(cd);
  offset += cd.length;
  const count = Object.keys(files).length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(cdStart, 16);
  end.writeUInt16LE(0, 20);
  chunks.push(end);
  void tmpdir;
  return Buffer.concat(chunks);
}
