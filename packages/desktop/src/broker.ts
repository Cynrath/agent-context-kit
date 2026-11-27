/**
 * ACKit Desktop approval broker (local-only, fail-closed).
 *
 * Real broker lifecycle for the managed MCP profile: disposable private
 * directories, single-use nonce-bound approval requests with expiry,
 * cancellation, crash/stale recovery, bounded audit, and owned cleanup.
 * The native approval producer (`./native-approval.js`) consumes `pending()`
 * and resolves through `decide()`; the managed MCP consumer
 * (`src/mcp/managed*.ts`) requests through `requestApproval()` and enforces
 * the same policy before acting. A test-only decision writer is not a usable
 * producer: only `decide()` against a live, unexpired, nonce-matching request
 * authorizes, and everything else fails closed.
 *
 * No network, no hosted transport, no live-state access. All state stays
 * under an ACKit-private directory (0700, symlink-checked).
 */

import { randomBytes } from "node:crypto";
import type { Stats } from "node:fs";
import { lstat, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ApprovalChoice } from "./native-approval.js";

export type DesktopPlatform = "win32" | "darwin" | "linux";

export type BrokerSession = {
  approvalDir: string;
  active: boolean;
  platform: DesktopPlatform;
};

export function describeBroker(session: BrokerSession): string {
  return `ackit-desktop broker (${session.platform}, ${session.active ? "active" : "inactive"}): ${session.approvalDir}`;
}

export function brokerSkippedReason(platform: string, visible: boolean): string {
  if (visible) return "";
  return `native ${platform} UI verification skipped (no visible session); broker contract holds headless`;
}

export type Clock = () => number;

const ID = /^[a-f0-9]{48}$/;
const ALLOWED_CHOICES = new Set(["deny", "once", "ask", "always", "block"]);
const MAX_REQUEST_BYTES = 262144;
const MAX_APPROVAL_MS = 600000;
const ACTIVE_FRESH_MS = 30000;
const AUDIT_MAX_BYTES = 524288;
const AUDIT_LINE_MAX = 4000;

export type ApprovalRequest = {
  id: string;
  action: string;
  target: string;
  preview: string;
  displayAction?: string;
  choices: ApprovalChoice[];
  expires: number;
  nonce: string;
  root?: string;
  opHash?: string;
  createdAt: number;
};

export type BrokerHandle = {
  dir: string;
  owner: string;
  now: Clock;
  closed: boolean;
};

export class BrokerError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function fail(code: string, message: string): never {
  throw new BrokerError(code, message);
}

function reqPath(dir: string, id: string): string {
  return path.join(dir, `req-${id}.json`);
}

function decPath(dir: string, id: string): string {
  return path.join(dir, `dec-${id}.json`);
}

function lockPath(dir: string): string {
  return path.join(dir, "broker.lock");
}

function activePath(dir: string): string {
  return path.join(dir, "active");
}

function auditPath(dir: string): string {
  return path.join(dir, "audit.jsonl");
}

async function assertOwnedFile(file: string, maxBytes: number): Promise<boolean> {
  let st: Stats | null = null;
  try {
    st = await lstat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
  if (!st.isFile() || st.isSymbolicLink() || st.size > maxBytes) {
    fail("BROKER_UNSAFE_FILE", `Unsafe broker file: ${path.basename(file)}`);
  }
  return true;
}

async function writeOwned(file: string, data: string, overwrite: "wx" | "replace"): Promise<void> {
  if (overwrite === "wx") {
    await writeFile(file, data, { flag: "wx", mode: 0o600 });
    return;
  }
  const tmp = `${file}.tmp-${randomBytes(6).toString("hex")}`;
  try {
    await writeFile(tmp, data, { flag: "wx", mode: 0o600 });
    await rename(tmp, file);
  } finally {
    await unlink(tmp).catch(() => {});
  }
}

async function audit(
  handle: BrokerHandle,
  outcome: string,
  fields: Record<string, string>,
): Promise<void> {
  if (handle.closed) return;
  const line = `${JSON.stringify({
    utc: new Date(handle.now()).toISOString(),
    outcome,
    ...fields,
  }).slice(0, AUDIT_LINE_MAX)}\n`;
  const file = auditPath(handle.dir);
  try {
    let st: Stats | null = null;
    try {
      st = await lstat(file);
    } catch {
      st = null;
    }
    if (st && (!st.isFile() || st.isSymbolicLink())) return;
    if (st && st.size > AUDIT_MAX_BYTES) {
      await rename(file, `${file}.1`).catch(() => {});
    }
    await writeFile(file, line, { flag: "a", mode: 0o600 });
  } catch {
    // Audit is best-effort; authorization decisions never depend on it.
  }
}

function checkChoices(choices: ApprovalChoice[]): void {
  if (
    !Array.isArray(choices) ||
    choices.length < 1 ||
    !choices.includes("deny") ||
    new Set(choices).size !== choices.length ||
    choices.some((c) => !ALLOWED_CHOICES.has(c))
  ) {
    fail("BROKER_INVALID_CHOICES", "Approval choices must be unique and include deny");
  }
}

function newId(): string {
  return randomBytes(24).toString("hex");
}

async function readJson<T>(file: string, maxBytes: number): Promise<T | null> {
  if (!(await assertOwnedFile(file, maxBytes))) return null;
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    fail("BROKER_CORRUPT_FILE", `Unreadable broker file: ${path.basename(file)}`);
  }
}

function validRequest(value: unknown): value is ApprovalRequest {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v["id"] === "string" &&
    ID.test(v["id"] as string) &&
    typeof v["action"] === "string" &&
    (v["action"] as string).length <= 120 &&
    typeof v["target"] === "string" &&
    (v["target"] as string).length <= 600 &&
    typeof v["preview"] === "string" &&
    (v["preview"] as string).length <= 262144 &&
    Array.isArray(v["choices"]) &&
    typeof v["expires"] === "number" &&
    typeof v["nonce"] === "string" &&
    ID.test(v["nonce"] as string)
  );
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

/** Open (or take over, after stale recovery) the broker for a private directory. */
export async function openBroker(
  options: { dir: string; now?: Clock; takeOverStale?: boolean } = { dir: "" },
): Promise<BrokerHandle> {
  const { dir } = options;
  const now = options.now ?? Date.now;
  if (!dir || !path.isAbsolute(dir))
    fail("BROKER_INVALID_DIR", "Broker directory must be absolute");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") {
    const { chmod } = await import("node:fs/promises");
    await chmod(dir, 0o700);
  }
  const lock = lockPath(dir);
  const owner = randomBytes(24).toString("hex");
  const value = JSON.stringify({ pid: process.pid, owner });
  try {
    await writeFile(lock, value, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const current = await readJson<{ pid: number; owner: string }>(lock, 2048);
    if (
      current &&
      Number.isSafeInteger(current.pid) &&
      current.pid > 0 &&
      typeof current.owner === "string" &&
      ID.test(current.owner) &&
      livePid(current.pid)
    ) {
      fail("BROKER_LOCKED", "Broker directory is owned by a live broker");
    }
    if (options.takeOverStale === false) fail("BROKER_LOCKED", "Broker directory is locked");
    const again = await readJson<{ pid: number; owner: string }>(lock, 2048);
    if (
      again &&
      (again.pid !== current?.pid || again.owner !== current?.owner) &&
      Number.isSafeInteger(again.pid) &&
      livePid(again.pid)
    ) {
      fail("BROKER_LOCKED", "Broker lock changed during recovery");
    }
    await unlink(lock).catch(() => {});
    await writeFile(lock, value, { flag: "wx", mode: 0o600 });
  }
  const handle: BrokerHandle = { dir, owner, now, closed: false };
  await sweepExpired(handle);
  await writeOwned(
    activePath(dir),
    JSON.stringify({ owner, at: new Date(now()).toISOString() }),
    "replace",
  );
  await audit(handle, "opened", { dir: path.basename(dir) });
  return handle;
}

/** Refresh the liveness marker (heartbeat for managed-profile gating). */
export async function touchActive(handle: BrokerHandle): Promise<void> {
  if (handle.closed) fail("BROKER_CLOSED", "Broker is closed");
  const current = await readJson<{ pid: number; owner: string }>(lockPath(handle.dir), 2048);
  if (!current || current.owner !== handle.owner)
    fail("BROKER_SUPERSEDED", "Broker ownership changed");
  await writeOwned(
    activePath(handle.dir),
    JSON.stringify({ owner: handle.owner, at: new Date(handle.now()).toISOString() }),
    "replace",
  );
}

/** True when the directory holds a fresh liveness marker. */
export async function isBrokerAvailable(dir: string, now: Clock = Date.now): Promise<boolean> {
  try {
    if (!(await assertOwnedFile(activePath(dir), 2048))) return false;
    const st = await lstat(activePath(dir));
    return now() - st.mtimeMs >= -2000 && now() - st.mtimeMs <= ACTIVE_FRESH_MS;
  } catch {
    return false;
  }
}

/** Snapshot handle state as the legacy session shape. */
export async function brokerSession(handle: BrokerHandle): Promise<BrokerSession> {
  const active = !handle.closed && (await isBrokerAvailable(handle.dir, handle.now));
  const platform =
    process.platform === "win32" ? "win32" : process.platform === "darwin" ? "darwin" : "linux";
  return { approvalDir: handle.dir, active, platform };
}

export type NewApproval = {
  action: string;
  target: string;
  preview?: string;
  displayAction?: string;
  choices: ApprovalChoice[];
  expires: number;
  root?: string;
  opHash?: string;
};

function checkHandle(handle: BrokerHandle): void {
  if (handle.closed) fail("BROKER_CLOSED", "Broker is closed");
}

/** File a new approval request; resolves to the decided choice or fail-closed deny. */
export async function requestApproval(
  handle: BrokerHandle,
  item: NewApproval,
): Promise<{ id: string; result: Promise<ApprovalChoice> }> {
  checkHandle(handle);
  if (typeof item.action !== "string" || item.action.length < 1 || item.action.length > 120) {
    fail("BROKER_INVALID_ACTION", "Invalid approval action");
  }
  if (typeof item.target !== "string" || item.target.length > 600) {
    fail("BROKER_INVALID_TARGET", "Invalid approval target");
  }
  checkChoices(item.choices);
  const now = handle.now();
  if (
    !Number.isSafeInteger(item.expires) ||
    item.expires <= now ||
    item.expires - now > MAX_APPROVAL_MS
  ) {
    fail("BROKER_INVALID_EXPIRY", "Approval expiry must be in the future and within bounds");
  }
  const request: ApprovalRequest = {
    id: newId(),
    action: item.action,
    target: item.target,
    preview: String(item.preview ?? "").slice(0, 262144),
    ...(item.displayAction === undefined ? {} : { displayAction: item.displayAction }),
    choices: [...item.choices],
    expires: item.expires,
    nonce: newId(),
    ...(item.root === undefined ? {} : { root: item.root }),
    ...(item.opHash === undefined ? {} : { opHash: item.opHash }),
    createdAt: now,
  };
  await writeOwned(reqPath(handle.dir, request.id), JSON.stringify(request), "wx");
  await audit(handle, "requested", { action: request.action, id: request.id });
  const result = (async (): Promise<ApprovalChoice> => {
    for (;;) {
      const dec = await readJson<{ nonce: string; choice: ApprovalChoice }>(
        decPath(handle.dir, request.id),
        2048,
      );
      if (
        dec &&
        dec.nonce === request.nonce &&
        (request.choices as string[]).includes(dec.choice)
      ) {
        await unlink(reqPath(handle.dir, request.id)).catch(() => {});
        return dec.choice;
      }
      // A vanished request without a decision was cancelled or swept: fail closed.
      if (!(await assertOwnedFile(reqPath(handle.dir, request.id), MAX_REQUEST_BYTES))) {
        return "deny";
      }
      if (handle.now() >= request.expires || handle.closed) {
        await sweepOne(handle, request.id);
        return "deny";
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  })();
  return { id: request.id, result };
}

/** Authorize a pending request (producer side: nonce comes from the request file). */
export async function decide(
  handle: BrokerHandle,
  id: string,
  nonce: string,
  choice: ApprovalChoice,
): Promise<ApprovalChoice> {
  checkHandle(handle);
  if (!ID.test(id) || !ID.test(nonce)) fail("BROKER_INVALID_ID", "Invalid approval identity");
  const req = await readJson<ApprovalRequest>(reqPath(handle.dir, id), MAX_REQUEST_BYTES);
  if (!req || !validRequest(req)) fail("BROKER_UNKNOWN_REQUEST", "Unknown approval request");
  if ((req as ApprovalRequest).id !== id)
    fail("BROKER_UNKNOWN_REQUEST", "Unknown approval request");
  const request = req as ApprovalRequest;
  if (request.nonce !== nonce) fail("BROKER_NONCE_MISMATCH", "Approval nonce mismatch");
  if (!(request.choices as string[]).includes(choice))
    fail("BROKER_INVALID_CHOICE", "Choice not offered");
  if (handle.now() >= request.expires) {
    await sweepOne(handle, id);
    fail("BROKER_EXPIRED", "Approval expired");
  }
  try {
    await writeOwned(decPath(handle.dir, id), JSON.stringify({ nonce, choice }), "wx");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      fail("BROKER_ALREADY_DECIDED", "Approval already resolved");
    }
    throw error;
  }
  await audit(handle, "decided", { action: request.action, id, choice });
  return choice;
}

/** Read a pending request including its nonce (producer side only). */
export async function readRequest(
  handle: BrokerHandle,
  id: string,
): Promise<ApprovalRequest | null> {
  checkHandle(handle);
  if (!ID.test(id)) return null;
  const req = await readJson<ApprovalRequest>(reqPath(handle.dir, id), MAX_REQUEST_BYTES);
  if (!req || !validRequest(req) || (req as ApprovalRequest).id !== id) return null;
  if (handle.now() >= (req as ApprovalRequest).expires) return null;
  return req as ApprovalRequest;
}

/** Unexpired, undecided requests for the native producer loop (no nonces). */
export async function pending(handle: BrokerHandle): Promise<Omit<ApprovalRequest, "nonce">[]> {
  checkHandle(handle);
  const { readdir } = await import("node:fs/promises");
  let names: string[];
  try {
    names = await readdir(handle.dir);
  } catch {
    return [];
  }
  const out: Omit<ApprovalRequest, "nonce">[] = [];
  for (const name of names) {
    const m = /^req-([a-f0-9]{48})\.json$/.exec(name);
    if (!m?.[1]) continue;
    const req = await readJson<ApprovalRequest>(reqPath(handle.dir, m[1]), MAX_REQUEST_BYTES);
    if (!req || !validRequest(req) || req.id !== m[1]) continue;
    if (handle.now() >= req.expires) continue;
    if (await assertOwnedFile(decPath(handle.dir, req.id), 2048)) continue;
    const { nonce: _nonce, ...rest } = req;
    void _nonce;
    out.push(rest);
  }
  return out;
}

/** Cancel a request (removes request + decision, records audit). */
export async function cancel(handle: BrokerHandle, id: string): Promise<boolean> {
  checkHandle(handle);
  if (!ID.test(id)) return false;
  const swept = await sweepOne(handle, id);
  if (swept) await audit(handle, "canceled", { id });
  return swept;
}

async function sweepOne(handle: BrokerHandle, id: string): Promise<boolean> {
  let swept = false;
  for (const file of [reqPath(handle.dir, id), decPath(handle.dir, id)]) {
    try {
      const st = await lstat(file);
      if (!st.isFile() || st.isSymbolicLink()) continue;
      await unlink(file);
      swept = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return swept;
}

/** Remove expired requests and orphaned decisions (owned directory only). */
export async function sweepExpired(handle: BrokerHandle): Promise<number> {
  const { readdir } = await import("node:fs/promises");
  let names: string[];
  try {
    names = await readdir(handle.dir);
  } catch {
    return 0;
  }
  let count = 0;
  const live = new Set<string>();
  for (const name of names) {
    const m = /^(req|dec)-([a-f0-9]{48})\.json$/.exec(name);
    if (!m?.[2]) continue;
    if (m[1] === "req") live.add(m[2]);
  }
  for (const name of names) {
    const m = /^(req|dec)-([a-f0-9]{48})\.json$/.exec(name);
    if (!m?.[1] || !m[2]) continue;
    const file = path.join(handle.dir, name);
    try {
      if (m[1] === "req") {
        const req = await readJson<ApprovalRequest>(file, MAX_REQUEST_BYTES);
        if (!req || !validRequest(req) || handle.now() >= (req as ApprovalRequest).expires) {
          await unlink(file);
          count++;
        }
      } else if (!live.has(m[2])) {
        const st = await lstat(file);
        if (st.isFile() && !st.isSymbolicLink()) {
          await unlink(file);
          count++;
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return count;
}

/** Read the bounded audit tail of a broker directory without opening it. */
export async function readAuditFile(dir: string, limit = 100): Promise<string[]> {
  const file = auditPath(dir);
  if (!(await assertOwnedFile(file, AUDIT_MAX_BYTES + 8192))) return [];
  const { open } = await import("node:fs/promises");
  const fd = await open(file, "r");
  try {
    const st = await fd.stat();
    if (!st.isFile() || st.nlink !== 1) return [];
    const offset = Math.max(0, st.size - 131072);
    const data = Buffer.alloc(st.size - offset);
    await fd.read(data, 0, data.length, offset);
    const lines = data.toString("utf8").split(/\r?\n/);
    if (offset > 0) lines.shift();
    return lines.filter((l) => l.length > 0 && l.length <= AUDIT_LINE_MAX).slice(-limit);
  } finally {
    await fd.close();
  }
}

/** Read the bounded audit tail (newest last). */
export async function readAudit(handle: BrokerHandle, limit = 100): Promise<string[]> {
  return readAuditFile(handle.dir, limit);
}

/** Close the broker: fail pending work closed, remove marker, release lock, keep audit. */
export async function closeBroker(handle: BrokerHandle): Promise<void> {
  if (handle.closed) return;
  const current = await readJson<{ pid: number; owner: string }>(lockPath(handle.dir), 2048).catch(
    () => null,
  );
  if (current && current.owner === handle.owner) {
    await audit(handle, "closed", {});
    await unlink(activePath(handle.dir)).catch(() => {});
    const { readdir } = await import("node:fs/promises");
    try {
      const names = await readdir(handle.dir);
      for (const name of names) {
        if (!/^(req|dec)-[a-f0-9]{48}\.json$/.test(name)) continue;
        const file = path.join(handle.dir, name);
        try {
          const st = await lstat(file);
          if (st.isFile() && !st.isSymbolicLink()) await unlink(file);
        } catch {
          // Owned sweep is best-effort on close.
        }
      }
    } catch {
      // Owned sweep is best-effort on close.
    }
    await unlink(lockPath(handle.dir)).catch(() => {});
  }
  handle.closed = true;
}
