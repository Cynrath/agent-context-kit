/**
 * Process-tree termination (offline, no telemetry).
 *
 * Ported from reviewed `chatgpt-local-mcp` `mcp/src/utils/process-tree.ts`
 * (MIT, Eduard Ruzga and Desktop Commander Contributors).
 * Deliberate differences: the no-op telemetry logger is replaced by an
 * optional `onError` hook (default silent); prose reworded to ACKit.
 * Semantics preserved: taskkill /T /F on Windows (via SystemRoot, not PATH),
 * SIGTERM grace then SIGKILL on POSIX, never rejects.
 */
import { type ChildProcess, spawn } from "node:child_process";
import path from "node:path";

const TERMINATE_GRACE_MS = 1000;
const EXIT_WAIT_MS = 2000;
const COMMAND_TIMEOUT_MS = 10_000;
const POLL_MS = 50;

const isWindows = (): boolean => process.platform === "win32";
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (hasExited(child)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const onExit = (): void => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      child.off("exit", onExit);
      resolve(false);
    }, timeoutMs);
    child.once("exit", onExit);
  });
}

function runCommand(file: string, args: string[]): Promise<string> {
  const command = [file, ...args].join(" ");
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`${command} did not finish within ${COMMAND_TIMEOUT_MS}ms`));
    }, COMMAND_TIMEOUT_MS);
    child.stdout?.on("data", (data: unknown) => {
      stdout += String(data);
    });
    child.stderr?.on("data", (data: unknown) => {
      stderr += String(data);
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(new Error(`${command}: ${(error as Error).message}`));
    });
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve(stdout);
      } else {
        const how = signal ? `was killed by ${signal}` : `exited with code ${code}`;
        reject(new Error(`${command} ${how}${stderr.trim() ? `: ${stderr.trim()}` : ""}`));
      }
    });
  });
}

async function snapshotChildren(): Promise<Map<number, number[]>> {
  const output = await runCommand("ps", ["-A", "-o", "pid=,ppid="]);
  const children = new Map<number, number[]>();
  for (const line of output.split("\n")) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (!Number.isInteger(pid) || !Number.isInteger(ppid)) continue;
    const siblings = children.get(ppid as number);
    if (siblings) {
      siblings.push(pid as number);
    } else {
      children.set(ppid as number, [pid as number]);
    }
  }
  return children;
}

function withDescendants(roots: Iterable<number>, children: Map<number, number[]>): Set<number> {
  const found = new Set(roots);
  for (const pid of found) {
    for (const child of children.get(pid) ?? []) found.add(child);
  }
  return found;
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function signalAll(pids: Iterable<number>, signal: NodeJS.Signals): string[] {
  const failures: string[] = [];
  for (const pid of pids) {
    try {
      process.kill(pid, signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
        failures.push(`${signal} to PID ${pid}: ${(error as Error).message}`);
      }
    }
  }
  return failures;
}

async function waitUntilGone(pids: Iterable<number>, timeoutMs: number): Promise<boolean> {
  const list = [...pids];
  const deadline = Date.now() + timeoutMs;
  while (list.some(isRunning)) {
    if (Date.now() >= deadline) return false;
    await sleep(POLL_MS);
  }
  return true;
}

async function endPosixTree(root: number): Promise<void> {
  const tree = withDescendants([root], await snapshotChildren());
  const failures = signalAll(tree, "SIGTERM");
  if (!(await waitUntilGone(tree, TERMINATE_GRACE_MS))) {
    const current = withDescendants(tree, await snapshotChildren());
    failures.push(...signalAll([...current].filter(isRunning), "SIGKILL"));
  }
  if (failures.length > 0) {
    throw new Error(failures.join("; "));
  }
}

/**
 * Ends `pid` alone: SIGTERM, then SIGKILL after the grace period.
 * Resolves once it is gone; throws ESRCH/EPERM or that it still runs.
 */
export async function terminatePid(pid: number): Promise<void> {
  process.kill(pid, "SIGTERM");
  if (await waitUntilGone([pid], TERMINATE_GRACE_MS)) return;
  try {
    process.kill(pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return;
    throw error;
  }
  if (!(await waitUntilGone([pid], EXIT_WAIT_MS))) {
    throw new Error(`PID ${pid} still runs ${EXIT_WAIT_MS}ms after being killed`);
  }
}

function taskkillPath(): string {
  return path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "taskkill.exe");
}

/**
 * Ends `child` and every process it started. Resolves once they are gone:
 * true, or false when some could not be ended (why goes to `onError`, and a
 * still-running root is then killed on its own). Never rejects.
 */
export async function terminateProcessTree(
  child: ChildProcess,
  onError?: (message: string) => void,
): Promise<boolean> {
  const pid = child.pid;
  if (pid === undefined || hasExited(child)) return true;
  let failure: string | undefined;
  try {
    if (isWindows()) {
      await runCommand(taskkillPath(), ["/PID", String(pid), "/T", "/F"]);
    } else {
      await endPosixTree(pid);
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    if (!hasExited(child)) child.kill("SIGKILL");
  }
  if (!(await waitForExit(child, EXIT_WAIT_MS))) {
    failure = [failure, `PID ${pid} still runs ${EXIT_WAIT_MS}ms after being killed`]
      .filter(Boolean)
      .join("; ");
  }
  if (failure) {
    onError?.(`Could not end every process of PID ${pid}: ${failure}`);
    return false;
  }
  return true;
}
