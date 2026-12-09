/**
 * Canonical session grant store (TASK-0149).
 *
 * Single authoritative grant state for the live managed-tunnel connection.
 * Lives inside the owned approval dir (`ACKIT_LOCAL_APPROVAL_DIR`), so it
 * is automatically bound to the connection that owns the dir and vanishes
 * when the resident closes/disconnects that dir. Env-copy mutations (per
 * `LocalCore` copies in `managed-documents`/`managed-fileops`) never create
 * authority: every operation re-reads this store and fail-closes when it is
 * missing, corrupt or revoked.
 *
 * Categories (canonical):
 * - `read`: READ FILE / LIST DIRECTORY aliases (single/batch/structured/
 *   document/list all map here).
 * - `file-write`: WRITE FILE (text create/edit, incl. write_file/edit_block).
 * - `doc-write`: DOCUMENT WRITE (gated xlsx/docx/pdf/pptx create/edit).
 * - `search`: SEARCH (bounded literal search).
 *
 * A `read` grant never authorizes write/search/command. Move/delete,
 * command execution, vault/config, protected paths stay outside every
 * grant and keep their deny/once-only path.
 *
 * Only a verified local user decision (broker/nonce-checked popup choice
 * or an explicit panel/tunnel opt-in) may create entries. MCP arguments,
 * file content and outer data never create entries. Redacted audit only.
 */

import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { denied, type Env, equal, invalid, isObject, MAX_AUTO_READ_GRANT_MS } from "./core.js";

export type GrantCategory = "read" | "file-write" | "doc-write" | "search";
export type GrantKind = "session" | "timed";

export const GRANT_CATEGORIES: readonly GrantCategory[] = [
  "read",
  "file-write",
  "doc-write",
  "search",
] as const;

const CATEGORY_SET = new Set<string>(GRANT_CATEGORIES);
const KIND_SET = new Set(["session", "timed"]);
export const SESSION_GRANTS_FILE = "session-grants.json";
const SESSION_GRANTS_LOCK = "session-grants.lock";
const MAX_GRANTS = 32;
const STORE_LIMIT = 16 * 1024;

export type SessionGrantRecord = {
  id: string;
  root: string;
  category: GrantCategory;
  kind: GrantKind;
  grantedAt: number;
  /** Timed grants only; absent for session grants. */
  expiresAt?: number;
};

export type SessionGrantStore = {
  version: 1;
  grants: SessionGrantRecord[];
};

function grantId(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{32}$/.test(value)) return invalid();
  return value;
}

function grantRoot(value: unknown): string {
  if (typeof value !== "string" || value.length < 1 || value.length > 512 || value.includes("\0")) {
    return invalid();
  }
  if (!path.isAbsolute(value)) return invalid();
  return value;
}

function grantCategory(value: unknown): GrantCategory {
  if (typeof value !== "string" || !CATEGORY_SET.has(value)) return invalid();
  return value as GrantCategory;
}

function grantKind(value: unknown): GrantKind {
  if (typeof value !== "string" || !KIND_SET.has(value)) return invalid();
  return value as GrantKind;
}

function epochMs(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return invalid();
  return value;
}

function normalizeRecord(value: unknown): SessionGrantRecord {
  if (!isObject(value)) return invalid();
  const keys = Object.keys(value);
  const allowed = new Set(["id", "root", "category", "kind", "grantedAt", "expiresAt"]);
  if (keys.some((k) => !allowed.has(k)) || !keys.includes("id")) return invalid();
  const record: SessionGrantRecord = {
    id: grantId(value["id"]),
    root: grantRoot(value["root"]),
    category: grantCategory(value["category"]),
    kind: grantKind(value["kind"]),
    grantedAt: epochMs(value["grantedAt"]),
  };
  if (value["expiresAt"] !== undefined) {
    record.expiresAt = epochMs(value["expiresAt"]);
  }
  if (record.kind === "timed") {
    if (record.expiresAt === undefined || !(record.expiresAt > record.grantedAt)) return invalid();
    if (record.expiresAt - record.grantedAt > MAX_AUTO_READ_GRANT_MS) return invalid();
  } else if (record.expiresAt !== undefined) {
    return invalid();
  }
  return record;
}

function normalizeStore(value: unknown): SessionGrantStore {
  if (!isObject(value)) return invalid();
  if (value["version"] !== 1) return invalid();
  if (!Array.isArray(value["grants"]) || value["grants"].length > MAX_GRANTS) return invalid();
  const grants = (value["grants"] as unknown[]).map(normalizeRecord);
  if (new Set(grants.map((g) => g.id)).size !== grants.length) return invalid();
  return { version: 1, grants };
}

function approvalDirOf(env: Env): string | null {
  const direct = env["ACKIT_LOCAL_APPROVAL_DIR"];
  const legacy = env["LOCAL_MCP_APPROVAL_DIR"];
  const raw = (typeof direct === "string" && direct !== "" ? direct : legacy) ?? "";
  if (typeof raw !== "string" || raw === "" || !path.isAbsolute(raw)) return null;
  return raw;
}

export function sessionGrantDir(env: Env): string | null {
  return approvalDirOf(env);
}

function storePath(dir: string): string {
  return path.join(dir, SESSION_GRANTS_FILE);
}

function lockPath(dir: string): string {
  return path.join(dir, SESSION_GRANTS_LOCK);
}

async function withStoreLock<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 }).catch(() => {});
  const lock = lockPath(dir);
  const owner = `${process.pid}:${randomBytes(8).toString("hex")}`;
  let handle: fs.FileHandle | null = null;
  let owned = false;
  const liveOwner = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code !== "ESRCH";
    }
  };
  try {
    handle = await fs.open(lock, "wx", 0o600).catch(() => null);
    if (handle) {
      await handle.writeFile(owner, "utf8");
      owned = true;
    } else {
      const raw = await fs.readFile(lock, "utf8").catch(() => null);
      if (raw === null) denied();
      const pid = Number.parseInt(String(raw).split(":")[0]?.trim() ?? "", 10);
      if (!Number.isSafeInteger(pid) || pid <= 0) denied();
      if (liveOwner(pid)) denied();
      const again = await fs.readFile(lock, "utf8").catch(() => null);
      if (again !== raw) denied();
      await fs.unlink(lock).catch(() => undefined);
      handle = await fs.open(lock, "wx", 0o600).catch(() => null);
      if (!handle) denied();
      await (handle as fs.FileHandle).writeFile(owner, "utf8");
      owned = true;
    }
    if (!handle) denied();
    return (await fn()) as T;
  } finally {
    if (owned && handle) {
      await handle.close().catch(() => undefined);
      const current = await fs.readFile(lock, "utf8").catch(() => null);
      if (current === owner) await fs.unlink(lock).catch(() => undefined);
    } else {
      await handle?.close().catch(() => undefined);
    }
  }
}

async function readStoreFile(dir: string): Promise<SessionGrantStore> {
  const file = storePath(dir);
  let st: Awaited<ReturnType<typeof fs.lstat>> | null = null;
  try {
    st = await fs.lstat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { version: 1, grants: [] };
    }
    throw error;
  }
  if (!st || !st.isFile() || st.isSymbolicLink() || st.nlink !== 1 || st.size > STORE_LIMIT) {
    denied();
  }
  try {
    const raw = await fs.readFile(file, "utf8");
    if (raw.includes("\0")) denied();
    const value: unknown = JSON.parse(raw);
    return normalizeStore(value);
  } catch (error) {
    if (error instanceof Error && "code" in error) throw error;
    // Corrupt JSON or shape: fail closed, never treat as empty.
    denied();
  }
  throw new Error("unreachable");
}

/** Load the authoritative store. Missing file reads as empty; corrupt or
 * unsafe files fail closed (throw), never as empty. */
export async function loadSessionGrants(env: Env): Promise<SessionGrantStore> {
  const dir = approvalDirOf(env);
  if (dir === null) return { version: 1, grants: [] };
  try {
    const st = await fs.lstat(dir);
    if (!st.isDirectory() || st.isSymbolicLink()) denied();
  } catch {
    // No live session dir: no grant.
    return { version: 1, grants: [] };
  }
  return readStoreFile(dir);
}

/** Direct dir load for the resident (which owns the session dir handle). */
export async function loadSessionGrantsDir(dir: string): Promise<SessionGrantStore> {
  if (typeof dir !== "string" || !path.isAbsolute(dir)) return { version: 1, grants: [] };
  try {
    const st = await fs.lstat(dir);
    if (!st.isDirectory() || st.isSymbolicLink()) return { version: 1, grants: [] };
  } catch {
    return { version: 1, grants: [] };
  }
  return readStoreFile(dir);
}

async function writeStoreFile(dir: string, store: SessionGrantStore): Promise<void> {
  const normalized = normalizeStore(store);
  const data = `${JSON.stringify(normalized)}\n`;
  if (Buffer.byteLength(data) > STORE_LIMIT) invalid();
  const file = storePath(dir);
  const tmp = `${file}.tmp-${randomBytes(6).toString("hex")}`;
  let owned = false;
  try {
    const h = await fs.open(tmp, "wx", 0o600);
    owned = true;
    try {
      await h.writeFile(data, "utf8");
      await h.sync();
    } finally {
      await h.close();
    }
    await fs.rename(tmp, file);
    owned = false;
  } finally {
    if (owned) await fs.unlink(tmp).catch(() => undefined);
  }
}

/** Canonical action → grant category. Unknown/unsafe actions map to null
 * (deny/once-only, never grant-covered). */
export function categoryForAction(action: string): GrantCategory | null {
  switch (action) {
    case "READ FILE":
    case "LIST DIRECTORY":
      return "read";
    case "WRITE FILE":
      return "file-write";
    case "DOCUMENT WRITE":
      return "doc-write";
    case "SEARCH":
      return "search";
    default:
      return null;
  }
}

/** Whether an action may offer session/timed grants at all. Move/delete,
 * command, session and control actions stay deny/once-only. */
export function grantEligibleAction(action: string): boolean {
  return (
    action === "READ FILE" ||
    action === "LIST DIRECTORY" ||
    action === "WRITE FILE" ||
    action === "DOCUMENT WRITE" ||
    action === "SEARCH"
  );
}

function sameRoot(a: string, b: string): boolean {
  const win = process.platform === "win32";
  if (win) return a.toLowerCase() === b.toLowerCase();
  return a === b;
}

export function findActiveGrant(
  store: SessionGrantStore,
  root: string,
  category: GrantCategory,
  now: number = Date.now(),
): SessionGrantRecord | undefined {
  for (const g of store.grants) {
    if (g.category !== category || !sameRoot(g.root, root)) continue;
    if (g.kind === "session") return g;
    if (g.expiresAt !== undefined && g.expiresAt > now) return g;
  }
  return undefined;
}

/** Create or replace the live grant for `root + category`. Only call after
 * a verified user decision (or an explicit panel/tunnel opt-in). MCP
 * arguments must never reach this function. */
export async function addSessionGrant(
  env: Env,
  root: string,
  category: GrantCategory,
  kind: GrantKind,
  expiresAt?: number,
): Promise<SessionGrantRecord> {
  const dir = approvalDirOf(env);
  if (dir === null) denied();
  const cleanRoot = grantRoot(root);
  if (!CATEGORY_SET.has(category)) invalid();
  if (!KIND_SET.has(kind)) invalid();
  const now = Date.now();
  let record: SessionGrantRecord;
  if (kind === "session") {
    if (expiresAt !== undefined) invalid();
    record = {
      id: randomBytes(16).toString("hex"),
      root: cleanRoot,
      category,
      kind,
      grantedAt: now,
    };
  } else {
    if (
      expiresAt === undefined ||
      !Number.isSafeInteger(expiresAt) ||
      !(expiresAt > now) ||
      !(expiresAt <= now + MAX_AUTO_READ_GRANT_MS)
    ) {
      invalid();
    }
    record = {
      id: randomBytes(16).toString("hex"),
      root: cleanRoot,
      category,
      kind,
      grantedAt: now,
      expiresAt: expiresAt as number,
    };
  }
  await withStoreLock(dir as string, async () => {
    const store = await readStoreFile(dir as string);
    const kept = store.grants.filter(
      (g) => !(sameRoot(g.root, cleanRoot) && g.category === category),
    );
    if (kept.length >= MAX_GRANTS) invalid();
    await writeStoreFile(dir as string, { version: 1, grants: [...kept, record] });
  });
  return record;
}

/** Direct-dir variant for the resident seeder/revoker. */
export async function addSessionGrantDir(
  dir: string,
  root: string,
  category: GrantCategory,
  kind: GrantKind,
  expiresAt?: number,
): Promise<SessionGrantRecord> {
  if (typeof dir !== "string" || !path.isAbsolute(dir)) invalid();
  const cleanRoot = grantRoot(root);
  const now = Date.now();
  let record: SessionGrantRecord;
  if (kind === "session") {
    if (expiresAt !== undefined) invalid();
    record = {
      id: randomBytes(16).toString("hex"),
      root: cleanRoot,
      category,
      kind,
      grantedAt: now,
    };
  } else {
    if (
      expiresAt === undefined ||
      !Number.isSafeInteger(expiresAt) ||
      !(expiresAt > now) ||
      !(expiresAt <= now + MAX_AUTO_READ_GRANT_MS)
    ) {
      invalid();
    }
    record = {
      id: randomBytes(16).toString("hex"),
      root: cleanRoot,
      category,
      kind,
      grantedAt: now,
      expiresAt: expiresAt as number,
    };
  }
  await withStoreLock(dir, async () => {
    const store = await readStoreFile(dir);
    const kept = store.grants.filter(
      (g) => !(sameRoot(g.root, cleanRoot) && g.category === category),
    );
    if (kept.length >= MAX_GRANTS) invalid();
    await writeStoreFile(dir, { version: 1, grants: [...kept, record] });
  });
  return record;
}

/** Remove grants. `root/category` narrow the scope; omitted means all in
 * the live session dir. Returns the removed count. */
export async function clearSessionGrants(
  env: Env,
  opts: { root?: string; category?: GrantCategory } = {},
): Promise<number> {
  const dir = approvalDirOf(env);
  if (dir === null) return 0;
  if (opts.root !== undefined) grantRoot(opts.root);
  if (opts.category !== undefined && !CATEGORY_SET.has(opts.category)) invalid();
  return withStoreLock(dir, async () => {
    const store = await readStoreFile(dir);
    const kept = store.grants.filter((g) => {
      if (opts.root !== undefined && !sameRoot(g.root, opts.root as string)) return true;
      if (opts.category !== undefined && g.category !== opts.category) return true;
      return false;
    });
    const removed = store.grants.length - kept.length;
    if (removed > 0) await writeStoreFile(dir, { version: 1, grants: kept });
    return removed;
  });
}

/** Direct-dir revoke for the resident (immediate for MCP child too). */
export async function clearSessionGrantsDir(
  dir: string,
  opts: { root?: string; category?: GrantCategory } = {},
): Promise<number> {
  if (typeof dir !== "string" || !path.isAbsolute(dir)) return 0;
  try {
    const st = await fs.lstat(dir);
    if (!st.isDirectory() || st.isSymbolicLink()) return 0;
  } catch {
    return 0;
  }
  if (opts.root !== undefined) grantRoot(opts.root);
  if (opts.category !== undefined && !CATEGORY_SET.has(opts.category)) invalid();
  return withStoreLock(dir, async () => {
    let store: SessionGrantStore;
    try {
      store = await readStoreFile(dir);
    } catch {
      // Missing store reads as empty; corrupt fails closed upstream.
      // Here a missing file means nothing to revoke.
      try {
        await fs.lstat(storePath(dir));
      } catch {
        return 0;
      }
      throw new Error("POLICY_DENIED");
    }
    const kept = store.grants.filter((g) => {
      if (opts.root !== undefined && !sameRoot(g.root, opts.root as string)) return true;
      if (opts.category !== undefined && g.category !== opts.category) return true;
      return false;
    });
    const removed = store.grants.length - kept.length;
    if (removed > 0) await writeStoreFile(dir, { version: 1, grants: kept });
    return removed;
  });
}

export function isGrantCategory(value: unknown): value is GrantCategory {
  return typeof value === "string" && CATEGORY_SET.has(value);
}

export { equal };
