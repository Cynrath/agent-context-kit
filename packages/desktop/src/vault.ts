/**
 * ACKit Desktop sealed vault (Windows DPAPI, CurrentUser).
 *
 * Ported from the reviewed `chatgpt-local-mcp` `control/policy.mjs` vault.
 * Deliberate differences (ADR-0036, TASK-0141):
 * - the OS primitive is invoked through an owned PowerShell one-liner
 *   (`ProtectedData`, exact argv, no shell) instead of the retired compiled
 *   C# helper: same CurrentUser boundary, no toolchain, no prepared exe;
 * - the vault stores named ACKit sealed blobs (persisted permissions,
 *   settings), never provider keys: there is no provider-key concept in the
 *   offline ACKit profile, so the source's `sk-...` key-shape validation is
 *   replaced by a strict sealed-name allowlist;
 * - state lives under the ACKit namespace (`<stateBase>/ackit-desktop/`),
 *   never the standalone installation's paths; migration reads no live
 *   secrets (tests use isolated fixtures);
 * - non-Windows platforms throw instead of substituting plaintext.
 */

import { spawn } from "node:child_process";
import path from "node:path";
import {
  atomicWrite,
  boundedBytes,
  noLinks,
  stateBase,
  statMaybe,
} from "@cynrath/ackit-local-tools";

const MAGIC = Buffer.from("ACKDT-DPAPI-1\n", "ascii");
const MAX_SEALED = 16384;
const NAME = /^[a-z][a-z0-9-]{1,40}$/;

// File framing: MAGIC + u32be(DPAPI blob length) + DPAPI blob. The exact
// length binding detects appended/truncated bytes that DPAPI itself tolerates
// (the unprotect primitive ignores trailing input), so corruption fails closed
// here instead of decrypting silently.

function vaultFile(stateDir: string | undefined, env: NodeJS.ProcessEnv, name: string): string {
  if (!NAME.test(name)) throw new Error("Invalid sealed name");
  const base = stateDir ?? path.join(stateBase(env), "ackit-desktop");
  return path.join(base, `${name}.dpapi`);
}

/**
 * Owned PowerShell resolver (Windows only, exact path, no PATH lookup, no
 * shell). Same resolution precedent as the settings-form focus probe in
 * `./settings-ui.js`: `%SystemRoot%\System32\WindowsPowerShell\v1.0`.
 */
function ownedPowerShell(env: NodeJS.ProcessEnv = process.env): string {
  const root = env["SystemRoot"] ?? env["SYSTEMROOT"] ?? "C:\\Windows";
  return path.win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

/**
 * Restricted child environment: the same allowlist the native helper used.
 * No caller secrets, tokens, or repo paths leak into the DPAPI child.
 */
function restrictedEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(([k]) =>
      /^(SYSTEMROOT|WINDIR|PATH|PATHEXT|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|SYSTEMDRIVE|HOMEDRIVE|HOMEPATH|COMSPEC)$/i.test(
        k,
      ),
    ),
  );
}

// Fixed DPAPI scripts (no interpolation: secret bytes travel via stdin, never
// the command line, and the command line itself is an exact argv array with
// `shell: false`). `ReadToEnd` consumes the piped base64 payload;
// `ProtectedData` is the OS CurrentUser store — the same boundary the
// compiled helper used, with no C# toolchain or prepared executable.
const DPAPI_PROTECT_SCRIPT = [
  "$ErrorActionPreference='Stop'",
  "Add-Type -AssemblyName System.Security",
  "$raw=[Console]::In.ReadToEnd()",
  "$bytes=[Convert]::FromBase64String($raw.Trim())",
  "if($bytes.Length -lt 1){exit 3}",
  "$out=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)",
  "[Console]::Out.Write([Convert]::ToBase64String($out))",
].join(";");

const DPAPI_UNPROTECT_SCRIPT = [
  "$ErrorActionPreference='Stop'",
  "Add-Type -AssemblyName System.Security",
  "$raw=[Console]::In.ReadToEnd()",
  "$bytes=[Convert]::FromBase64String($raw.Trim())",
  "if($bytes.Length -lt 1){exit 3}",
  "$out=[Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)",
  "[Console]::Out.Write([Convert]::ToBase64String($out))",
].join(";");

function dpapi(mode: "protect" | "unprotect", data: Buffer): Promise<Buffer> {
  if (process.platform !== "win32" || data.length < 1 || data.length > MAX_SEALED) {
    throw new Error("Windows DPAPI unavailable");
  }
  return new Promise((resolve, reject) => {
    const child = spawn(
      ownedPowerShell(),
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        mode === "protect" ? DPAPI_PROTECT_SCRIPT : DPAPI_UNPROTECT_SCRIPT,
      ],
      { env: restrictedEnv(), windowsHide: true, shell: false, stdio: ["pipe", "pipe", "ignore"] },
    );
    let out = "";
    let settled = false;
    const finish = (err: Error | null, value?: Buffer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(value as Buffer);
    };
    const fail = () => finish(new Error("DPAPI operation failed"));
    const timer = setTimeout(() => {
      child.kill();
      fail();
    }, 10000);
    child.stdout.setEncoding("ascii");
    child.stdout.on("data", (x: string) => {
      out += x;
      if (out.length > 22000) {
        child.kill();
        fail();
      }
    });
    child.stdin.on("error", fail);
    child.on("error", fail);
    child.on("close", (code) => {
      try {
        const value = out.trim();
        if (code !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error();
        const bytes = Buffer.from(value, "base64");
        if (bytes.length < 1 || bytes.length > MAX_SEALED || bytes.toString("base64") !== value) {
          throw new Error();
        }
        finish(null, bytes);
      } catch {
        fail();
      }
    });
    child.stdin.end(data.toString("base64"), "ascii");
  });
}

/** Seal bytes with DPAPI and store them under an ACKit-private path. */
export async function saveSealed(
  name: string,
  plain: Uint8Array,
  env: NodeJS.ProcessEnv = process.env,
  stateDir?: string,
): Promise<boolean> {
  if (process.platform !== "win32") throw new Error("Encrypted storage unavailable");
  if (plain.length < 1 || plain.length > MAX_SEALED) throw new Error("Invalid sealed payload");
  const file = vaultFile(stateDir, env, name);
  const base = path.dirname(file);
  await noLinks(base);
  await noLinks(file);
  const { mkdir } = await import("node:fs/promises");
  await mkdir(base, { recursive: true, mode: 0o700 });
  await noLinks(base);
  const bytes = Buffer.from(plain);
  try {
    const blob = await dpapi("protect", bytes);
    if (blob.length < 1 || blob.length > MAX_SEALED)
      throw new Error("Encrypted credential too large");
    const framed = Buffer.alloc(MAGIC.length + 4 + blob.length);
    MAGIC.copy(framed, 0);
    framed.writeUInt32BE(blob.length, MAGIC.length);
    blob.copy(framed, MAGIC.length + 4);
    if (framed.length > MAX_SEALED) throw new Error("Encrypted credential too large");
    await atomicWrite(file, framed);
  } finally {
    bytes.fill(0);
  }
  return true;
}

/** Load and unseal a previously stored blob; null when absent. */
export async function loadSealed(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
  stateDir?: string,
): Promise<Buffer | null> {
  if (process.platform !== "win32") return null;
  const file = vaultFile(stateDir, env, name);
  await noLinks(path.dirname(file));
  await noLinks(file);
  if (!(await statMaybe(file))) return null;
  const framed = await boundedBytes(file, MAX_SEALED);
  if (
    framed.length <= MAGIC.length + 4 ||
    !framed.subarray(0, MAGIC.length).equals(MAGIC) ||
    framed.length !== MAGIC.length + 4 + framed.readUInt32BE(MAGIC.length)
  ) {
    throw new Error("Invalid encrypted vault");
  }
  const blob = framed.subarray(MAGIC.length + 4);
  if (blob.length < 1 || blob.length > MAX_SEALED) throw new Error("Invalid encrypted vault");
  const decoded = await dpapi("unprotect", Buffer.from(blob));
  try {
    return Buffer.from(decoded);
  } finally {
    decoded.fill(0);
  }
}

/** Delete a sealed blob; true when a vault file existed. */
export async function deleteSealed(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
  stateDir?: string,
): Promise<boolean> {
  if (process.platform !== "win32") throw new Error("Encrypted storage unavailable");
  const file = vaultFile(stateDir, env, name);
  await noLinks(path.dirname(file));
  await noLinks(file);
  const st = await statMaybe(file);
  if (!st) return false;
  if (!st.isFile() || st.nlink !== 1) throw new Error("Unsafe encrypted vault");
  const { unlink } = await import("node:fs/promises");
  await unlink(file);
  return true;
}

/** True when a well-formed sealed blob exists (no decryption). */
export async function hasSealed(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
  stateDir?: string,
): Promise<boolean> {
  if (process.platform !== "win32") return false;
  const file = vaultFile(stateDir, env, name);
  await noLinks(path.dirname(file));
  await noLinks(file);
  const st = await statMaybe(file);
  return !!st && st.isFile() && st.nlink === 1 && st.size <= MAX_SEALED;
}

/**
 * Phase-2 guarded credential delete: owned vault file identity without
 * decryption (no secret material touched, never logged).
 *
 * Returns `null` when no vault file exists; otherwise a `size:mtimeMs:ino`
 * binding string. Rejects unsafe links/hardlinks like the other vault APIs.
 * Used to bind a delete challenge to the exact file observed at issuance so
 * a stale (externally deleted/recreated) vault rejects at confirm time.
 */
export async function sealedIdentity(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
  stateDir?: string,
): Promise<string | null> {
  const file = vaultFile(stateDir, env, name);
  await noLinks(path.dirname(file));
  await noLinks(file);
  const st = await statMaybe(file);
  if (!st) return null;
  if (!st.isFile() || st.nlink !== 1) throw new Error("Unsafe encrypted vault");
  const ino = (st as unknown as { ino?: unknown }).ino;
  const inoNum = typeof ino === "number" && Number.isSafeInteger(ino) ? ino : 0;
  return `${st.size}:${Math.round(st.mtimeMs)}:${inoNum}`;
}
