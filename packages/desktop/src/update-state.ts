/**
 * ACKit Desktop local update lock, settings and result state.
 *
 * Ports the owned-state mechanics of the reviewed `chatgpt-local-mcp`
 * `control/update-lock.mjs` + `control/update-state.mjs` (MIT, Eduard Ruzga
 * and Desktop Commander Contributors) for explicit user-initiated operations.
 * The retired C# local-prepare flow used this lock; the remaining users are
 * the product updater's quiescence gate and the opt-in auto-update
 * preference. Deliberate differences (ADR-0036):
 * - no git, no fetch, no network, no remote origin pinning;
 * - ownership env is `ACKIT_DESKTOP_UPDATE_OWNER`; state lives under the
 *   ACKit namespace.
 */

import { randomBytes } from "node:crypto";
import { lstat, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

const OWNER = /^[a-f0-9]{48}$/;

function lockPath(dir: string): string {
  return path.join(dir, "update-lock.json");
}

type LockValue = { pid: number; owner: string };

async function readLockFile(file: string): Promise<LockValue | null> {
  try {
    const st = await lstat(file);
    if (!st.isFile() || st.isSymbolicLink() || st.size > 2048) {
      throw new Error("Unsafe update lock");
    }
    const v = JSON.parse(await readFile(file, "utf8")) as Partial<LockValue>;
    if (
      !Number.isSafeInteger(v.pid) ||
      (v.pid as number) < 1 ||
      typeof v.owner !== "string" ||
      !OWNER.test(v.owner)
    ) {
      throw new Error("Invalid update lock");
    }
    return v as LockValue;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function livePid(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    return true;
  }
}

/** Acquire the update lock; throws while a live updater owns it. */
export async function acquireUpdateLock(
  dir: string,
): Promise<{ owner: string; release: () => Promise<void> }> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const owner = randomBytes(24).toString("hex");
  const value = JSON.stringify({ pid: process.pid, owner });
  try {
    await writeFile(lockPath(dir), value, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const current = await readLockFile(lockPath(dir));
    if (current && livePid(current.pid)) {
      throw new Error("Local update in progress; finish it before preparing again");
    }
    const again = await readLockFile(lockPath(dir));
    if (
      again &&
      (again.pid !== current?.pid || again.owner !== current?.owner) &&
      livePid(again.pid)
    ) {
      throw new Error("Local update in progress; finish it before preparing again");
    }
    await unlink(lockPath(dir)).catch(() => {});
    await writeFile(lockPath(dir), value, { flag: "wx", mode: 0o600 });
  }
  return {
    owner,
    async release() {
      const current = await readLockFile(lockPath(dir));
      if (current?.pid === process.pid && current.owner === owner) {
        for (let attempt = 0; attempt < 10; attempt++) {
          try {
            await unlink(lockPath(dir));
            return;
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
            if (
              !["EPERM", "EACCES", "EBUSY"].includes((error as NodeJS.ErrnoException).code ?? "") ||
              attempt === 9
            ) {
              throw error;
            }
            await new Promise((r) => setTimeout(r, 50 * (attempt + 1)));
          }
        }
      }
    },
  };
}

/** Throw while another owner holds the update lock. */
export async function assertUpdateAllowed(
  dir: string,
  owner: string | undefined = process.env["ACKIT_DESKTOP_UPDATE_OWNER"],
): Promise<void> {
  const lock = await readLockFile(lockPath(dir));
  if (lock && lock.owner !== owner) {
    throw new Error("Local update in progress; wait for the updater to exit, then retry");
  }
}

/** Remove a stale update lock (dead owner pid). False when no lock exists. */
export async function recoverUpdateLock(dir: string): Promise<boolean> {
  const lock = await readLockFile(lockPath(dir));
  if (!lock) return false;
  try {
    process.kill(lock.pid, 0);
    throw new Error("Updater is still running");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
  const again = await readLockFile(lockPath(dir));
  if (!again || again.pid !== lock.pid || again.owner !== lock.owner)
    throw new Error("Update lock changed");
  await unlink(lockPath(dir));
  return true;
}

function stateFile(dir: string, name: string): string {
  return path.join(dir, name);
}

async function readState<T>(dir: string, name: string): Promise<T | null> {
  try {
    const file = stateFile(dir, name);
    const st = await lstat(file);
    if (!st.isFile() || st.isSymbolicLink() || st.size > 8192) return null;
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return null;
  }
}

async function writeState(dir: string, name: string, value: unknown): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = stateFile(dir, name);
  const tmp = `${file}.tmp-${randomBytes(6).toString("hex")}`;
  try {
    await writeFile(tmp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
    await rename(tmp, file);
  } finally {
    await unlink(tmp).catch(() => {});
  }
}

/** Opt-in idle auto-prepare setting (explicit user choice, local only). */
export async function autoUpdateEnabled(dir: string): Promise<boolean> {
  return (await readState<{ enabled?: boolean }>(dir, "update-settings.json"))?.enabled === true;
}

export async function setAutoUpdate(dir: string, enabled: boolean): Promise<void> {
  if (typeof enabled !== "boolean") throw new Error("Invalid update setting");
  await writeState(dir, "update-settings.json", { enabled });
}

export type UpdateResultState =
  | "checking"
  | "updating"
  | "current"
  | "success"
  | "rolled-back"
  | "failed"
  | "deferred";

export async function readUpdateResult(
  dir: string,
): Promise<{ state: UpdateResultState; at: string; digest: string | null } | null> {
  const value = await readState<{ state: unknown; at: unknown; digest: unknown }>(
    dir,
    "update-result.json",
  );
  if (
    !value ||
    !["checking", "updating", "current", "success", "rolled-back", "failed", "deferred"].includes(
      value.state as string,
    )
  ) {
    return null;
  }
  return {
    state: value.state as UpdateResultState,
    at: String(value.at ?? "").slice(0, 40),
    digest:
      typeof value.digest === "string" && /^[a-f0-9]{24}$/.test(value.digest)
        ? value.digest.slice(0, 8)
        : null,
  };
}

export async function recordUpdate(
  dir: string,
  state: UpdateResultState,
  digest = "",
): Promise<void> {
  await writeState(dir, "update-result.json", { state, at: new Date().toISOString(), digest });
}
