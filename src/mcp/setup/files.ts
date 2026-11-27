import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, open, realpath, rename, unlink } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { SetupError } from "./formats.js";

const MAX_BYTES = 4 * 1024 * 1024;

export interface FileSnapshot {
  content: string | null;
  identity: string | null;
}

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

async function destination(base: string, relative: string, create: boolean): Promise<string> {
  if ((await realpath(base)) !== base) throw unsafePath();
  const segments = relative.split("/");
  if (segments.some((part) => !part || part === "." || part === ".." || /[\\:]/.test(part)))
    throw unsafePath();
  const target = path.join(base, ...segments);
  let parent = base;
  for (const part of segments.slice(0, -1)) {
    parent = path.join(parent, part);
    let info = await lstat(parent).catch((error: unknown) => {
      if (missing(error)) return null;
      throw error;
    });
    if (info === null) {
      if (!create) return target;
      await mkdir(parent, { mode: 0o700 }).catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      });
      info = await lstat(parent);
    }
    if (!info.isDirectory() || info.isSymbolicLink()) throw unsafePath();
  }
  return target;
}

function unsafePath(): SetupError {
  return new SetupError(
    "SETUP_UNSAFE_PATH",
    "The configuration path is not a regular local file inside the selected scope.",
  );
}

export async function readSetupFile(base: string, relative: string): Promise<FileSnapshot> {
  const target = await destination(base, relative, false);
  try {
    const info = await lstat(target, { bigint: true });
    if (!info.isFile() || info.nlink !== 1n || info.size > BigInt(MAX_BYTES)) throw unsafePath();
    const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const opened = await handle.stat({ bigint: true });
      if (
        !opened.isFile() ||
        opened.nlink !== 1n ||
        opened.dev !== info.dev ||
        opened.ino !== info.ino
      )
        throw unsafePath();
      const bytes = Buffer.alloc(Math.min(Number(info.size) + 1, MAX_BYTES + 1));
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
      const after = await handle.stat({ bigint: true });
      if (
        bytesRead !== Number(info.size) ||
        after.size !== info.size ||
        after.mtimeNs !== info.mtimeNs
      )
        throw changed();
      return {
        content: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
          bytes.subarray(0, bytesRead),
        ),
        identity: `${String(info.dev)}:${String(info.ino)}`,
      };
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (!missing(error)) throw error;
    return { content: null, identity: null };
  }
}

function changed() {
  return new SetupError(
    "SETUP_CHANGED",
    "The configuration changed during setup. Run a fresh preview.",
  );
}

export async function replaceSetupFile(
  base: string,
  relative: string,
  observed: FileSnapshot,
  content: string | null,
  authorize: () => Promise<void>,
): Promise<void> {
  if (content === observed.content) return;
  const target = await destination(base, relative, true);
  const staged = path.join(path.dirname(target), `.ackit-setup-${randomUUID()}.tmp`);
  let stagedOwned = false;
  try {
    if (content !== null) {
      if (Buffer.byteLength(content) > MAX_BYTES)
        throw new SetupError(
          "SETUP_TOO_LARGE",
          "The resulting configuration exceeds the setup size limit.",
        );
      const handle = await open(staged, "wx", 0o600);
      stagedOwned = true;
      try {
        await handle.writeFile(content);
        await handle.sync();
      } finally {
        await handle.close();
      }
    }
    await authorize();
    const current = await readSetupFile(base, relative);
    if (current.content !== observed.content || current.identity !== observed.identity)
      throw changed();
    if (content === null) await unlink(target);
    else if (observed.content === null) await link(staged, target);
    else await rename(staged, target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw changed();
    throw error;
  } finally {
    if (stagedOwned) await unlink(staged).catch(() => undefined);
  }
}

export async function withSetupLock<T>(
  base: string,
  relative: string,
  action: () => Promise<T>,
): Promise<T> {
  const lock = await destination(base, relative, true);
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(lock, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const stale = await readSetupFile(base, relative);
    const pid = Number(stale.content?.trim());
    if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 2_147_483_647 || !ownerExited(pid)) {
      throw new SetupError("SETUP_BUSY", "An ACKit setup already owns this configuration lock.");
    }
    await replaceSetupFile(base, relative, stale, null, async () => undefined);
    handle = await open(lock, "wx", 0o600);
  }
  const identity = await handle.stat({ bigint: true });
  try {
    await handle.writeFile(String(process.pid));
    await handle.sync();
    return await action();
  } finally {
    await handle.close();
    const current = await lstat(lock, { bigint: true }).catch(() => null);
    if (current?.dev === identity.dev && current.ino === identity.ino && current.nlink === 1n) {
      await unlink(lock);
    }
  }
}

function ownerExited(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}
