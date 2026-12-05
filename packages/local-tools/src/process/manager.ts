/**
 * Owned exact-argv process sessions (offline, no shell).
 *
 * Minimal counterpart to the reviewed `terminal-manager` session core:
 * - spawn is ALWAYS exact argv with `shell: false` (no implicit shell, no
 *   shell interpolation between tools);
 * - controlled environment (`childEnv`), bounded I/O (per-session cap with
 *   oldest-line eviction, per-wait buffer), wait ceiling, origin-bound
 *   ownership (only manager-started PIDs are addressable);
 * - cancellation via AbortSignal ends the wait, never the process (killing
 *   is explicit through `terminate`);
 * - `dispose()` ends every owned session (used when authority is revoked).
 *
 * Shell REPLs, shell discovery, telemetry and process-state heuristics from
 * the source are deliberately NOT ported (ADR-0036: exact argv only).
 */
import { type ChildProcess, spawn } from "node:child_process";
import { type Env, sensitivePattern } from "../policy/core.js";
import { terminateProcessTree } from "./tree.js";

export const MAX_BUFFERED_OUTPUT_CHARS = 50 * 1024 * 1024;
const MAX_LINE_CHARS = 1024 * 1024;
const MAX_WAIT_OUTPUT_CHARS = 2 * 1024 * 1024;
export const MAX_PROCESS_WAIT_MS = 50_000;

export type SessionOrigin = { command: unknown; cwd: unknown };

type Session = {
  child: ChildProcess;
  pid: number;
  origin: SessionOrigin;
  cwd: string;
  startedAt: number;
  lines: string[];
  bufferedChars: number;
  evictedLines: number;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  endedAt: number | null;
  termination?: Promise<boolean> | undefined;
};

export type StartResult = {
  pid: number;
  running: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
  capped: boolean;
  waitMs: number;
};

export type ReadResult = {
  pid: number;
  running: boolean;
  exitCode: number | null;
  lines: string[];
  offset: number;
  totalLines: number;
  remaining: number;
  complete: boolean;
  evictedLines: number;
};

function drainLines(session: Session, pending: string): string {
  let rest = pending;
  let index = rest.indexOf("\n");
  while (index >= 0) {
    pushLine(session, rest.slice(0, index).replace(/\r$/, ""));
    rest = rest.slice(index + 1);
    index = rest.indexOf("\n");
  }
  return rest;
}

function pushLine(session: Session, line: string): void {
  let rest = line;
  while (rest.length > MAX_LINE_CHARS) {
    pushLine(session, rest.slice(0, MAX_LINE_CHARS));
    rest = rest.slice(MAX_LINE_CHARS);
  }
  session.lines.push(rest);
  session.bufferedChars += rest.length + 1;
  while (session.bufferedChars > MAX_BUFFERED_OUTPUT_CHARS && session.lines.length > 0) {
    const dropped = session.lines.shift() ?? "";
    session.bufferedChars -= dropped.length + 1;
    session.evictedLines++;
  }
}

export class ProcessManager {
  private sessions = new Map<number, Session>();
  private origins = new Map<number, SessionOrigin>();

  /** Number of sessions currently owned (active or retained completed). */
  get size(): number {
    return this.sessions.size;
  }

  has(pid: number): boolean {
    return this.sessions.has(pid);
  }

  originOf(pid: number): SessionOrigin | undefined {
    return this.origins.get(pid);
  }

  async start(
    argv: string[],
    cwd: string,
    env: Env,
    options: {
      timeoutMs?: number | undefined;
      signal?: AbortSignal | undefined;
      origin?: SessionOrigin | undefined;
    } = {},
  ): Promise<StartResult> {
    const head = argv[0];
    if (!head) throw new Error("Empty argv.");
    const timeoutMs = options.timeoutMs ?? 5000;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > 30_000) {
      throw new Error("Invalid wait.");
    }
    const waitMs = Math.min(timeoutMs, MAX_PROCESS_WAIT_MS);
    const capped = timeoutMs > MAX_PROCESS_WAIT_MS;
    const child = spawn(head, argv.slice(1), {
      cwd,
      env: { ...env } as NodeJS.ProcessEnv,
      shell: false,
      windowsHide: true,
    });
    const pid = child.pid;
    if (pid === undefined) {
      child.kill();
      throw new Error("Process did not start.");
    }
    const session: Session = {
      child,
      pid,
      origin: options.origin ?? { command: [...argv], cwd },
      cwd,
      startedAt: Date.now(),
      lines: [],
      bufferedChars: 0,
      evictedLines: 0,
      exitCode: null,
      signal: null,
      endedAt: null,
    };
    this.sessions.set(pid, session);
    this.origins.set(pid, session.origin);
    let pending = "";
    let stdout = "";
    let stderr = "";
    const onStdout = (data: unknown): void => {
      const text = String(data);
      if (sensitivePattern.test(text)) {
        void this.terminate(pid).catch(() => undefined);
        return;
      }
      stdout += text;
      if (stdout.length > MAX_WAIT_OUTPUT_CHARS) stdout = stdout.slice(-MAX_WAIT_OUTPUT_CHARS);
      pending = drainLines(session, pending + text);
    };
    const onStderr = (data: unknown): void => {
      const text = String(data);
      if (sensitivePattern.test(text)) {
        void this.terminate(pid).catch(() => undefined);
        return;
      }
      stderr += text;
      if (stderr.length > MAX_WAIT_OUTPUT_CHARS) stderr = stderr.slice(-MAX_WAIT_OUTPUT_CHARS);
      pending = drainLines(session, pending + text);
    };
    child.stdout?.on("data", onStdout);
    child.stderr?.on("data", onStderr);
    const exited = new Promise<void>((resolve) => {
      child.once("exit", (code, sig) => {
        session.exitCode = code;
        session.signal = sig;
        session.endedAt = Date.now();
        if (pending.length > 0) {
          pushLine(session, pending);
          pending = "";
        }
        resolve();
      });
      child.once("error", () => {
        session.endedAt = Date.now();
        resolve();
      });
    });
    const aborted = new Promise<void>((resolve) => {
      if (options.signal?.aborted === true) resolve();
      else options.signal?.addEventListener("abort", () => resolve(), { once: true });
    });
    const timer = new Promise<void>((resolve) => setTimeout(() => resolve(), waitMs).unref());
    await Promise.race([exited, aborted, timer]);
    const running = session.endedAt === null;
    return {
      pid,
      running,
      exitCode: session.exitCode,
      stdout: stdout.slice(0, 30_000),
      stderr: stderr.slice(0, 4000),
      truncated: stdout.length > 30_000 || stderr.length > 4000,
      capped: running && capped,
      waitMs,
    };
  }

  read(pid: number, offset = 0, limit = 100): ReadResult {
    const session = this.sessions.get(pid);
    if (!session) throw new Error("Unknown local MCP session.");
    const totalLines = session.evictedLines + session.lines.length;
    const start = Math.max(0, Math.min(offset, totalLines));
    const retainedStart = Math.max(0, start - session.evictedLines);
    const rows = session.lines.slice(
      retainedStart,
      retainedStart + Math.max(1, Math.min(limit, 1000)),
    );
    const running = session.endedAt === null;
    return {
      pid,
      running,
      exitCode: session.exitCode,
      lines: rows,
      offset: start,
      totalLines,
      remaining: Math.max(0, totalLines - (start + rows.length)),
      complete: !running,
      evictedLines: session.evictedLines,
    };
  }

  async interact(
    pid: number,
    input: string,
  ): Promise<{ pid: number; running: boolean; sent: boolean }> {
    const session = this.sessions.get(pid);
    if (!session) throw new Error("Unknown local MCP session.");
    if (typeof input !== "string" || input.length > 1200 || sensitivePattern.test(input)) {
      throw new Error("Invalid input.");
    }
    if (session.endedAt !== null || !session.child.stdin?.writable) {
      return { pid, running: false, sent: false };
    }
    const sent = await new Promise<boolean>((resolve) => {
      session.child.stdin?.write(input.endsWith("\n") ? input : `${input}\n`, (error) =>
        resolve(!error),
      );
    });
    return { pid, running: session.endedAt === null, sent };
  }

  async terminate(pid: number): Promise<{ pid: number; terminated: boolean }> {
    const session = this.sessions.get(pid);
    if (!session) throw new Error("Unknown local MCP session.");
    session.termination ??= terminateProcessTree(session.child).finally(() => undefined);
    const terminated = await session.termination;
    return { pid, terminated };
  }

  list(): Array<{
    pid: number;
    cwd: string;
    running: boolean;
    startedAt: number;
    exitCode: number | null;
  }> {
    return [...this.sessions.values()].map((s) => ({
      pid: s.pid,
      cwd: s.cwd,
      running: s.endedAt === null,
      startedAt: s.startedAt,
      exitCode: s.exitCode,
    }));
  }

  /** Ends every owned session (authority revoked / server shutdown). */
  async dispose(): Promise<void> {
    for (const pid of [...this.sessions.keys()]) {
      await this.terminate(pid).catch(() => undefined);
    }
    this.sessions.clear();
    this.origins.clear();
  }
}
