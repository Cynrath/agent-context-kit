/**
 * Bounded local diagnostics for detached residents.
 *
 * A detached resident (`launchDetached`) has no terminal, and `stdio: ignore`
 * used to discard every event the foreground mode prints (tray readiness and
 * failures, action errors, settings focus/save reports). Instead the child
 * inherits an append-only file descriptor for stdout/stderr:
 * `<stateDir>/resident.log`, owner-only, rotated at 256 KiB
 * (`resident.log` → `resident.prev.log`, one generation).
 *
 * The resident only ever writes its already-bounded, already-sanitized
 * `report()` lines here — no payloads, tokens, or raw request bodies — and
 * the file lives next to `session.json` under the owned 0700 state dir. This
 * module never throws: any failure yields `null` and the caller falls back
 * to ignored stdio.
 *
 * Phase-2 logs/audit view + clear (TASK-0132, team task-5):
 *
 * - Structured reads: `readResidentLogs` returns the bounded tail window
 *   (last 128 KiB, newest last, max 100 entries) with `level`/`source` tags.
 *   JSONL entries carry UTC ISO instants; legacy plain-text lines are shown
 *   as `info`/`resident` with the file mtime as a fallback instant. Corrupt
 *   lines (NUL bytes, overlong, unparseable audit JSON) are skipped and
 *   counted — they never throw and never reach the DOM as markup (the panel
 *   renders with `textContent` only; UTC instants render in the local
 *   timezone there).
 * - Audit filenames are canonicalized here (`audit.jsonl` + one rotation
 *   generation) so both `broker.ts` and the clear path agree on the owned
 *   set. `broker.ts` imports these constants; there is no import cycle
 *   (this module imports only node builtins).
 * - Clear: `issueLogClearChallenge` / `consumeLogClearChallenge` /
 *   `clearLogs` implement enum-only owned-source clearing with server-side
 *   path resolution, symlink/junction/hardlink/root-escape + file-identity
 *   checks, atomic in-place truncation coordinated with writers through
 *   `withLogLock` (the same lock guards retention/rotation), and minimal
 *   `logs-cleared.json` metadata only. Pending decisions, vault blobs,
 *   permissions, tasks, evidence, backups and the updater journal are never
 *   touched: only the four allowlisted log generations plus the metadata
 *   file are ever written. Challenge tokens and typed phrases are never
 *   logged. Fail-closed on any I/O or identity violation.
 */

import { randomBytes } from "node:crypto";
import type { Stats } from "node:fs";
import { closeSync, mkdirSync, openSync, renameSync, rmSync, statSync } from "node:fs";
import {
  lstat,
  mkdir,
  open as openFile,
  readFile,
  realpath,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

export const RESIDENT_LOG_MAX_BYTES = 262144;
export const RESIDENT_LOG_NAME = "resident.log";
export const RESIDENT_LOG_PREV_NAME = "resident.prev.log";

/** Canonical audit generations (owned by the broker directory). */
export const AUDIT_LOG_NAME = "audit.jsonl";
export const AUDIT_LOG_PREV_NAME = "audit.jsonl.1";
/** Minimal clear metadata (UTC instant + scope + result only). */
export const LOGS_CLEARED_NAME = "logs-cleared.json";
/** Mutation locks: same lock guards rotation and clear per directory. */
export const LOGS_LOCK_NAME = "logs.lock";
export const AUDIT_LOCK_NAME = "audit.lock";

/** Bounded tail window per read: never the full file per poll. */
export const RESIDENT_LOG_TAIL_BYTES = 131072;
/** Page size: at most 100 entries per read. */
export const LOG_READ_LIMIT = 100;
/** Overlong lines are treated as corrupt and skipped (bounded DOM). */
export const LOG_READ_LINE_MAX = 4000;
/** Single-use clear challenges live for two minutes. */
export const LOG_CLEAR_CHALLENGE_TTL_MS = 120000;
/** Lock steal horizon for dead owners. */
export const LOG_LOCK_TTL_MS = 30000;

/** Enum-only clearable sources. `all` needs extra confirmation. */
export const LOG_CLEAR_SOURCES = ["resident", "audit", "all"] as const;
export type LogClearSource = (typeof LOG_CLEAR_SOURCES)[number];

/**
 * Typed confirmation phrases for `audit`/`all` clears, mirroring
 * `catalog.json` `KAYITLARI TEMİZLE` (TR/EN/DE). Unicode-normalized exact
 * match; any catalog phrase is accepted regardless of UI language would
 * weaken wrong-language rejection, so the server binds the exact expected
 * phrase at challenge issuance (see `issueLogClearChallenge`).
 */
export const LOG_CLEAR_PHRASES = [
  "KAYITLARI TEMİZLE",
  "CLEAR RECORDS",
  "PROTOKOLLE LÖSCHEN",
] as const;

export type LogLevel = "debug" | "info" | "warn" | "error";

const LOG_LEVELS: ReadonlySet<string> = new Set(["debug", "info", "warn", "error"]);
const LOG_SOURCES: ReadonlySet<string> = new Set([
  "resident",
  "desktop",
  "updater",
  "tunnel",
  "native",
  "mcp",
  "broker",
]);

export type LogEntry = {
  /** UTC ISO instant as stored; the panel renders it in the local timezone. */
  utc: string;
  /** Legacy lines without an event timestamp use the file time for ordering only. */
  timeEstimated?: boolean;
  level: LogLevel;
  source: string;
  event: string;
  message: string;
  /** Audit-only outcome tag (requested/decided/...). */
  outcome?: string;
};

export type LogFilter = {
  limit?: number;
  level?: string;
  source?: string;
  event?: string;
  outcome?: string;
  text?: string;
  from?: string;
  to?: string;
};

export type LogReadResult = {
  entries: LogEntry[];
  /** Corrupt lines skipped inside the bounded window. */
  corrupt: number;
  /** True when history continues beyond the bounded window/limit. */
  truncated: boolean;
};

export type LogClearResult = {
  utc: string;
  source: LogClearSource;
  cleared: string[];
  result: "cleared";
};

export class LogFault extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function fail(code: string, message: string): never {
  throw new LogFault(code, message);
}

export type ResidentLog = { fd: number; path: string };

export function residentLogPath(stateDir: string): string {
  return path.join(stateDir, RESIDENT_LOG_NAME);
}

/** Best-effort open (rotate when over bound). Never throws; null on any failure. */
export function openResidentLog(stateDir: string): ResidentLog | null {
  try {
    mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    const file = path.join(stateDir, RESIDENT_LOG_NAME);
    let size = -1;
    try {
      size = statSync(file).size;
    } catch {
      size = -1;
    }
    if (size > RESIDENT_LOG_MAX_BYTES) {
      const prev = path.join(stateDir, RESIDENT_LOG_PREV_NAME);
      try {
        rmSync(prev, { force: true });
      } catch {
        // Best-effort rotation; the append below still bounds growth per run.
      }
      try {
        renameSync(file, prev);
      } catch {
        // Keep appending rather than losing diagnostics entirely.
      }
    }
    const fd = openSync(file, "a", 0o600);
    return { fd, path: file };
  } catch {
    return null;
  }
}

/** Close the parent's copy after spawn; the child keeps its own. Never throws. */
export function closeResidentLog(log: ResidentLog | null): void {
  if (!log) return;
  try {
    closeSync(log.fd);
  } catch {
    // Best-effort cleanup.
  }
}

/** True for enum log levels; anything else is rejected by filters, never thrown. */
function normalizeLevel(value: unknown): LogLevel | null {
  return typeof value === "string" && LOG_LEVELS.has(value) ? (value as LogLevel) : null;
}

function normalizeSource(value: unknown): string | null {
  return typeof value === "string" && LOG_SOURCES.has(value) ? value : null;
}

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  if (value.includes("\0")) return "";
  return value.slice(0, max);
}

function validUtc(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 64) return null;
  const time = Date.parse(value);
  return Number.isSafeInteger(time) ? value : null;
}

/**
 * Parse one resident log line. Structured JSONL yields tagged entries;
 * legacy plain-text lines (detached stdio reports) yield `info`/`resident`
 * entries with the file mtime as the fallback instant. Never throws:
 * callers count genuinely corrupt lines (NUL/overlong) before calling.
 */
export function parseResidentLine(line: string, fallbackUtc: string): LogEntry | null {
  if (line.length === 0 || line.length > LOG_READ_LINE_MAX || line.includes("\0")) return null;
  const trimmed = line.trim();
  if (trimmed === "") return null;
  if (trimmed.startsWith("{")) {
    try {
      const v = JSON.parse(trimmed) as Record<string, unknown>;
      if (v === null || typeof v !== "object" || Array.isArray(v)) return null;
      return {
        utc: validUtc(v["utc"]) ?? fallbackUtc,
        ...(validUtc(v["utc"]) === null ? { timeEstimated: true } : {}),
        level: normalizeLevel(v["level"]) ?? "info",
        source: normalizeSource(v["source"]) ?? "resident",
        event: cleanText(v["event"], 160) || "resident.report",
        message: cleanText(v["message"], 2000),
      };
    } catch {
      // Fall through to legacy plain-text handling below.
    }
  }
  return {
    utc: fallbackUtc,
    timeEstimated: true,
    level: "info",
    source: "resident",
    event: "resident.report",
    message: trimmed.slice(0, 2000),
  };
}

function filterLimit(value: unknown): number {
  if (value === undefined || value === null) return LOG_READ_LIMIT;
  if (typeof value !== "number" || !Number.isSafeInteger(value))
    fail("LOG_INVALID_LIMIT", "Invalid log limit");
  return Math.min(Math.max(value as number, 1), LOG_READ_LIMIT);
}

function matchEntry(
  entry: LogEntry,
  filter: Required<Pick<LogFilter, "level" | "source" | "event" | "outcome" | "text">> & {
    from: number | null;
    to: number | null;
  },
): boolean {
  if (filter.level !== "" && entry.level !== filter.level) return false;
  if (filter.source !== "" && entry.source !== filter.source) return false;
  if (filter.event !== "" && !entry.event.toLowerCase().includes(filter.event)) return false;
  if (filter.outcome !== "" && (entry.outcome ?? "") !== filter.outcome) return false;
  if (filter.text !== "") {
    const hay = `${entry.event} ${entry.message} ${entry.outcome ?? ""}`.toLowerCase();
    if (!hay.includes(filter.text)) return false;
  }
  if (filter.from !== null || filter.to !== null) {
    const time = Date.parse(entry.utc);
    if (!Number.isSafeInteger(time)) return false;
    if (filter.from !== null && time < filter.from) return false;
    if (filter.to !== null && time > filter.to) return false;
  }
  return true;
}

function normalizeFilter(filter: LogFilter): {
  limit: number;
  level: string;
  source: string;
  event: string;
  outcome: string;
  text: string;
  from: number | null;
  to: number | null;
} {
  const limit = filterLimit(filter.limit);
  const level =
    typeof filter.level === "string" ? filter.level.trim().toLowerCase().slice(0, 16) : "";
  const source =
    typeof filter.source === "string" ? filter.source.trim().toLowerCase().slice(0, 32) : "";
  if (level !== "" && !LOG_LEVELS.has(level)) fail("LOG_INVALID_LEVEL", "Invalid log level");
  const event =
    typeof filter.event === "string" ? filter.event.trim().toLowerCase().slice(0, 160) : "";
  const outcome =
    typeof filter.outcome === "string" ? filter.outcome.trim().toLowerCase().slice(0, 64) : "";
  const text =
    typeof filter.text === "string" ? filter.text.trim().toLowerCase().slice(0, 500) : "";
  let from: number | null = null;
  let to: number | null = null;
  if (filter.from !== undefined && filter.from !== null && filter.from !== "") {
    if (typeof filter.from !== "string") fail("LOG_INVALID_DATE", "Invalid log date range");
    const time = Date.parse(filter.from);
    if (!Number.isSafeInteger(time)) fail("LOG_INVALID_DATE", "Invalid log date range");
    from = time;
  }
  if (filter.to !== undefined && filter.to !== null && filter.to !== "") {
    if (typeof filter.to !== "string") fail("LOG_INVALID_DATE", "Invalid log date range");
    const time = Date.parse(filter.to);
    if (!Number.isSafeInteger(time)) fail("LOG_INVALID_DATE", "Invalid log date range");
    to = time;
  }
  if (from !== null && to !== null && from > to) fail("LOG_INVALID_DATE", "Invalid log date range");
  return { limit, level, source, event, outcome, text, from, to };
}

/**
 * Bounded tail read of the resident log (newest last, max 100 entries).
 * Reads at most the last 128 KiB of each owned generation (current +
 * previous rotation) — never the full file per poll — with open/stat
 * identity checks (regular file, no symlink, single link). Corrupt lines are
 * skipped and counted. Fail-closed: unsafe files and I/O errors throw
 * `LogFault` so the panel shows an error, never a false empty.
 */
export async function readResidentLogs(
  stateDir: string,
  filter: LogFilter = {},
): Promise<LogReadResult> {
  const parsed = normalizeFilter(filter);
  // Previous rotation first (older), then current: newest matches stay last.
  const generations = [path.join(stateDir, RESIDENT_LOG_PREV_NAME), residentLogPath(stateDir)];
  const out: LogEntry[] = [];
  let corrupt = 0;
  let truncated = false;
  for (const file of generations) {
    let st: Stats | null = null;
    try {
      st = await lstat(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1) {
      fail("LOG_UNSAFE_FILE", "Unsafe resident log file");
    }
    const handle = await openFile(file, "r");
    try {
      const actual = await handle.stat();
      if (
        !actual.isFile() ||
        actual.nlink !== 1 ||
        actual.dev !== st.dev ||
        actual.ino !== st.ino
      ) {
        fail("LOG_UNSAFE_FILE", "Resident log identity changed during read");
      }
      const size = actual.size;
      const mtimeUtc = actual.mtime.toISOString();
      const offset = Math.max(0, size - RESIDENT_LOG_TAIL_BYTES);
      const data = Buffer.alloc(size - offset);
      if (data.length > 0) await handle.read(data, 0, data.length, offset);
      let text: string;
      try {
        text = data.toString("utf8");
      } catch {
        fail("LOG_READ_FAILED", "Resident log is not readable");
      }
      const lines = (text as string).split(/\r?\n/);
      // Drop the first (partial) line when starting mid-file.
      if (offset > 0) {
        lines.shift();
        truncated = true;
      }
      for (const line of lines as string[]) {
        if (line.length === 0) continue;
        if (line.length > LOG_READ_LINE_MAX || line.includes("\0")) {
          corrupt++;
          continue;
        }
        const entry = parseResidentLine(line, mtimeUtc);
        if (!entry) {
          corrupt++;
          continue;
        }
        if (!matchEntry(entry, parsed)) continue;
        out.push(entry);
      }
    } finally {
      await handle.close();
    }
  }
  // Generations were read oldest-relevant first (prev, then current); the
  // slice keeps the newest matches last.
  if (out.length > parsed.limit) truncated = true;
  return { entries: out.slice(-parsed.limit), corrupt, truncated };
}

/**
 * Structured append for new diagnostics (UTC ISO stored). Best-effort
 * rotation under the same lock as clear; appends themselves are O_APPEND
 * and never block. Throws `LogFault` on I/O or identity violations
 * (fail-closed); rotation failures degrade to unbounded append, never loss.
 */
export async function appendResidentLog(
  stateDir: string,
  entry: { level?: unknown; source?: unknown; event?: unknown; message?: unknown; utc?: unknown },
): Promise<void> {
  if (!path.isAbsolute(stateDir)) fail("LOG_INVALID_DIR", "Log directory must be absolute");
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  const file = residentLogPath(stateDir);
  try {
    const st = await lstat(file).catch(() => null);
    if (st && (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1)) {
      fail("LOG_UNSAFE_FILE", "Unsafe resident log file");
    }
    if (st && st.size > RESIDENT_LOG_MAX_BYTES) {
      await withLogLock(stateDir, async () => {
        const current = await lstat(file).catch(() => null);
        if (!current || current.size <= RESIDENT_LOG_MAX_BYTES) return;
        const prev = path.join(stateDir, RESIDENT_LOG_PREV_NAME);
        await unlink(prev).catch(() => {});
        await rename(file, prev);
      }).catch(() => {
        // Best-effort rotation; the append below still lands.
      });
    }
    const line = `${JSON.stringify({
      utc: validUtc(entry.utc) ?? new Date().toISOString(),
      level: normalizeLevel(entry.level) ?? "info",
      source: normalizeSource(entry.source) ?? "resident",
      event: cleanText(entry.event, 160) || "resident.report",
      message: cleanText(entry.message, 2000),
    }).slice(0, LOG_READ_LINE_MAX)}\n`;
    await writeFile(file, line, { flag: "a", mode: 0o600 });
  } catch (error) {
    if (error instanceof LogFault) throw error;
    fail("LOG_WRITE_FAILED", "Resident log write failed");
  }
}

/**
 * Mutual-exclusion helper for log mutation (rotation vs clear). Creates an
 * owner-tagged lock file with `wx`; a live owner within the TTL reports
 * BUSY (fail-closed for clear, skip for best-effort rotation), a stale or
 * unreadable lock is replaced once. Only the owner removes its own lock.
 */
export async function withLogLock<T>(
  dir: string,
  fn: () => Promise<T>,
  opts: { lockName?: string; ttlMs?: number } = {},
): Promise<T> {
  const lockName = opts.lockName ?? LOGS_LOCK_NAME;
  const ttlMs = opts.ttlMs ?? LOG_LOCK_TTL_MS;
  if (!path.isAbsolute(dir)) fail("LOG_INVALID_DIR", "Log directory must be absolute");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const lock = path.join(dir, lockName);
  const owner = randomBytes(12).toString("hex");
  const payload = JSON.stringify({ pid: process.pid, owner, at: Date.now() });
  let owned = false;
  try {
    await writeFile(lock, payload, { flag: "wx", mode: 0o600 });
    owned = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    let live = false;
    try {
      const raw = await readFile(lock, "utf8");
      const v = JSON.parse(raw) as { pid?: unknown; at?: unknown };
      const at = typeof v.at === "number" ? v.at : 0;
      const pid = typeof v.pid === "number" ? v.pid : -1;
      if (Date.now() - at < ttlMs && Number.isSafeInteger(pid) && pid > 0) {
        try {
          process.kill(pid, 0);
          live = true;
        } catch (killError) {
          live = (killError as NodeJS.ErrnoException).code !== "ESRCH";
        }
      }
    } catch (readError) {
      if (readError instanceof LogFault && readError.code === "LOG_BUSY") throw readError;
      live = false;
    }
    if (live) fail("LOG_BUSY", "Another log operation is in progress");
    await unlink(lock).catch(() => {});
    await writeFile(lock, payload, { flag: "wx", mode: 0o600 });
    owned = true;
  }
  try {
    return await fn();
  } finally {
    if (owned) {
      const current = await readFile(lock, "utf8").catch(() => null);
      if (current === payload) await unlink(lock).catch(() => {});
    }
  }
}

/** Unicode-normalized exact phrase check (typed confirmation). */
export function normalizeClearPhrase(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    return value.normalize("NFC");
  } catch {
    return value;
  }
}

export function isLogClearPhrase(value: unknown): boolean {
  const normalized = normalizeClearPhrase(value);
  return normalized !== null && (LOG_CLEAR_PHRASES as readonly string[]).includes(normalized);
}

type ClearChallenge = {
  token: string;
  stateDir: string;
  source: LogClearSource;
  expectedPhrase: string | null;
  pid: number;
  expiresAt: number;
};

const clearChallenges = new Map<string, ClearChallenge>();

function pruneChallenges(now: number): void {
  for (const [token, challenge] of clearChallenges) {
    if (challenge.expiresAt <= now) clearChallenges.delete(token);
  }
  while (clearChallenges.size > 32) {
    const first = clearChallenges.keys().next().value;
    if (first === undefined) break;
    clearChallenges.delete(first);
  }
}

function checkClearSource(value: unknown): LogClearSource {
  if (value === "resident" || value === "audit" || value === "all") return value;
  fail("LOG_INVALID_SOURCE", "Unknown log source");
}

/**
 * Issue a single-use short-lived clear challenge bound to the resolved state
 * directory, the exact source scope, and the issuing process. For `audit`
 * and `all` the caller passes the exact localized phrase shown in the
 * modal (from the catalog); the phrase itself is stored, never logged, and
 * must be repeated exactly at consume time — a phrase from another language
 * rejects as a mismatch.
 */
export function issueLogClearChallenge(
  stateDir: string,
  source: LogClearSource,
  opts: { expectedPhrase?: unknown; pid?: number; now?: number } = {},
): { challenge: string; expiresAt: number } {
  const resolved = checkClearSource(source);
  if (!path.isAbsolute(stateDir)) fail("LOG_INVALID_DIR", "Log directory must be absolute");
  const expected = resolved === "resident" ? null : normalizeClearPhrase(opts.expectedPhrase);
  if (resolved !== "resident" && !isLogClearPhrase(expected)) {
    fail("LOG_PHRASE_REQUIRED", "Typed confirmation is required to clear audit history");
  }
  if (resolved === "resident" && expected !== null) {
    fail("LOG_INVALID_PHRASE", "No typed confirmation is needed for this source");
  }
  const now = typeof opts.now === "number" ? opts.now : Date.now();
  pruneChallenges(now);
  const token = randomBytes(32).toString("hex");
  clearChallenges.set(token, {
    token,
    stateDir: path.resolve(stateDir),
    source: resolved,
    expectedPhrase: expected,
    pid: typeof opts.pid === "number" ? opts.pid : process.pid,
    expiresAt: now + LOG_CLEAR_CHALLENGE_TTL_MS,
  });
  return { challenge: token, expiresAt: now + LOG_CLEAR_CHALLENGE_TTL_MS };
}

/**
 * Consume a clear challenge (strictly single-use: every attempt invalidates
 * the token, so wrong/expired/replayed attempts all fail closed and can
 * never be retried — the panel re-issues transparently). Verifies expiry,
 * process + directory + scope binding, and the typed phrase for `audit`
 * / `all`. Never logs the token or the phrase.
 */
export function consumeLogClearChallenge(
  stateDir: string,
  source: LogClearSource,
  token: unknown,
  phrase: unknown,
  opts: { pid?: number; now?: number } = {},
): void {
  const resolved = checkClearSource(source);
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) {
    fail("LOG_INVALID_CHALLENGE", "Invalid or replayed clear challenge");
  }
  const challenge = clearChallenges.get(token);
  // Strict single-use: any presented token is invalidated up front.
  if (token !== "") clearChallenges.delete(token);
  if (!challenge) fail("LOG_INVALID_CHALLENGE", "Invalid or replayed clear challenge");
  const now = typeof opts.now === "number" ? opts.now : Date.now();
  const pid = typeof opts.pid === "number" ? opts.pid : process.pid;
  const candidate = challenge as ClearChallenge;
  if (now > candidate.expiresAt) fail("LOG_CHALLENGE_EXPIRED", "Clear challenge expired");
  if (candidate.pid !== pid)
    fail("LOG_CHALLENGE_MISMATCH", "Clear challenge is bound to another process");
  if (path.resolve(stateDir) !== candidate.stateDir) {
    fail("LOG_CHALLENGE_MISMATCH", "Clear challenge is bound to another state directory");
  }
  if (candidate.source !== resolved) {
    fail("LOG_CHALLENGE_MISMATCH", "Clear challenge scope mismatch");
  }
  if (resolved !== "resident") {
    const typed = normalizeClearPhrase(phrase);
    if (typed === null || typed !== candidate.expectedPhrase) {
      fail("LOG_PHRASE_MISMATCH", "Typed confirmation does not match");
    }
  }
}

/** Allowlisted clearable basenames — nothing else is ever touched. */
const CLEARABLE = new Set([
  RESIDENT_LOG_NAME,
  RESIDENT_LOG_PREV_NAME,
  AUDIT_LOG_NAME,
  AUDIT_LOG_PREV_NAME,
]);

async function resolveOwnedFile(dir: string, name: string): Promise<string | null> {
  if (!CLEARABLE.has(name)) fail("LOG_INVALID_SOURCE", "Unknown log source");
  if (!path.isAbsolute(dir)) fail("LOG_INVALID_DIR", "Log directory must be absolute");
  const realDir = await realpath(dir).catch(() => null);
  if (!realDir) return null;
  const file = path.join(realDir, name);
  let st: Stats | null = null;
  try {
    st = await lstat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  // Symlink/junction: lstat never follows; anything but a single-link
  // regular file fails closed (hardlinks share nlink > 1).
  if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1) {
    fail("LOG_UNSAFE_FILE", `Refusing to clear unsafe log file: ${name}`);
  }
  // Root-escape: the resolved parent must be exactly the resolved dir and
  // the resolved file must stay inside it.
  const realParent = await realpath(path.dirname(file)).catch(() => null);
  const realFile = await realpath(file).catch(() => null);
  if (!realParent || !realFile)
    fail("LOG_UNSAFE_FILE", `Refusing to clear unsafe log file: ${name}`);
  const sameDir =
    process.platform === "win32"
      ? (realParent as string).toLowerCase() === realDir.toLowerCase()
      : realParent === realDir;
  const inside =
    process.platform === "win32"
      ? (realFile as string).toLowerCase().startsWith(realDir.toLowerCase() + path.sep) ||
        (realFile as string).toLowerCase() === path.join(realDir, name).toLowerCase()
      : (realFile as string) === path.join(realDir, name);
  if (!sameDir || !inside) {
    fail("LOG_UNSAFE_FILE", `Refusing to clear unsafe log file: ${name}`);
  }
  return file;
}

/**
 * Clear owned log history for one enum source. Resolves every path on the
 * server, enforces file identity (regular file, no symlink, single link,
 * inside the owned directory), truncates current generations in place under
 * the mutation lock (never delete+recreate: a detached child may hold the
 * fd open with O_APPEND), removes previous generations, and records minimal
 * `logs-cleared.json` metadata only. Protected state — pending approvals,
 * vault blobs, permissions, tasks, evidence, backups, the updater journal —
 * lives outside the four allowlisted basenames and is never touched.
 */
export async function clearLogs(opts: {
  stateDir: string;
  brokerDir: string;
  source: LogClearSource;
}): Promise<LogClearResult> {
  const source = checkClearSource(opts.source);
  if (!path.isAbsolute(opts.stateDir) || !path.isAbsolute(opts.brokerDir)) {
    fail("LOG_INVALID_DIR", "Log directory must be absolute");
  }
  const targets: Array<{ dir: string; name: string; lock: string; current: boolean }> =
    source === "resident"
      ? [
          { dir: opts.stateDir, name: RESIDENT_LOG_NAME, lock: LOGS_LOCK_NAME, current: true },
          {
            dir: opts.stateDir,
            name: RESIDENT_LOG_PREV_NAME,
            lock: LOGS_LOCK_NAME,
            current: false,
          },
        ]
      : source === "audit"
        ? [
            { dir: opts.brokerDir, name: AUDIT_LOG_NAME, lock: AUDIT_LOCK_NAME, current: true },
            {
              dir: opts.brokerDir,
              name: AUDIT_LOG_PREV_NAME,
              lock: AUDIT_LOCK_NAME,
              current: false,
            },
          ]
        : [
            { dir: opts.stateDir, name: RESIDENT_LOG_NAME, lock: LOGS_LOCK_NAME, current: true },
            {
              dir: opts.stateDir,
              name: RESIDENT_LOG_PREV_NAME,
              lock: LOGS_LOCK_NAME,
              current: false,
            },
            { dir: opts.brokerDir, name: AUDIT_LOG_NAME, lock: AUDIT_LOCK_NAME, current: true },
            {
              dir: opts.brokerDir,
              name: AUDIT_LOG_PREV_NAME,
              lock: AUDIT_LOCK_NAME,
              current: false,
            },
          ];
  const cleared: string[] = [];
  // Ordered lock acquisition (state dir first) keeps `all` atomic per dir.
  const run = async (): Promise<void> => {
    for (const target of targets) {
      const file = await resolveOwnedFile(target.dir, target.name);
      if (!file) continue;
      if (target.current) {
        // In-place truncate: writers holding an O_APPEND fd keep working and
        // new data lands after the truncation point. Re-verify identity
        // around the truncate so a swapped file fails closed.
        const before = await lstat(file);
        const handle = await openFile(file, "r+").catch(() => null);
        if (!handle) fail("LOG_CLEAR_FAILED", `Unable to clear log file: ${target.name}`);
        try {
          const fstat = await (handle as NonNullable<typeof handle>).stat();
          if (
            !fstat.isFile() ||
            fstat.nlink !== 1 ||
            fstat.dev !== before.dev ||
            fstat.ino !== before.ino
          ) {
            fail("LOG_UNSAFE_FILE", `Refusing to clear unsafe log file: ${target.name}`);
          }
          await (handle as NonNullable<typeof handle>).truncate(0);
        } finally {
          await (handle as NonNullable<typeof handle>).close().catch(() => {});
        }
        cleared.push(target.name);
      } else {
        await unlink(file).catch((error: unknown) => {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        });
        cleared.push(target.name);
      }
    }
  };
  if (source !== "all") {
    const dir = source === "resident" ? opts.stateDir : opts.brokerDir;
    await withLogLock(dir, run, {
      lockName: source === "resident" ? LOGS_LOCK_NAME : AUDIT_LOCK_NAME,
    });
  } else {
    await withLogLock(opts.stateDir, async () => {
      await withLogLock(opts.brokerDir, run, { lockName: AUDIT_LOCK_NAME });
    });
  }
  const result: LogClearResult = {
    utc: new Date().toISOString(),
    source,
    cleared,
    result: "cleared",
  };
  // Minimal metadata only: instant + scope + result. Never tokens/phrases.
  try {
    const metaFile = path.join(
      await realpath(opts.stateDir).catch(() => opts.stateDir),
      LOGS_CLEARED_NAME,
    );
    const tmp = `${metaFile}.tmp-${randomBytes(6).toString("hex")}`;
    await writeFile(tmp, JSON.stringify(result), { flag: "wx", mode: 0o600 });
    await rename(tmp, metaFile);
  } catch {
    // Metadata is informational; the clear itself already succeeded.
  }
  return result;
}

/**
 * Last clear metadata (best-effort, fail-closed to null). Never throws and
 * never includes challenge material — only the minimal stored record.
 */
export async function readLastCleared(
  stateDir: string,
): Promise<{ utc: string; source: string; result: string } | null> {
  try {
    if (!path.isAbsolute(stateDir)) return null;
    const file = path.join(stateDir, LOGS_CLEARED_NAME);
    const st = await lstat(file);
    if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1 || st.size > 1024) return null;
    const v = JSON.parse(await readFile(file, "utf8")) as {
      utc?: unknown;
      source?: unknown;
      result?: unknown;
    };
    if (typeof v.utc !== "string" || !Number.isSafeInteger(Date.parse(v.utc))) return null;
    if (v.source !== "resident" && v.source !== "audit" && v.source !== "all") return null;
    return { utc: v.utc, source: v.source, result: typeof v.result === "string" ? v.result : "" };
  } catch {
    return null;
  }
}
