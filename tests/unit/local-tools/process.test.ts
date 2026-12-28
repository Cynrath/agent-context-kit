import { realpathSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ProcessManager } from "../../../packages/local-tools/src/index.js";

function scratchRoot(): string {
  // Policy roots reject home-nested paths by design (and on Windows the
  // AppData containment of tmpdir()), so tests use a runner-provided or
  // machine-local base outside the user profile. Never hard-code a drive;
  // override with ACKIT_TEST_SCRATCH on exotic hosts. The base is
  // canonicalized because LocalCore resolves roots: a symlinked base
  // (macOS /tmp) would otherwise mismatch derived absolute paths.
  const raw = (() => {
    const override = process.env["ACKIT_TEST_SCRATCH"];
    if (override) return override;
    if (process.platform === "win32") {
      const runnerTemp = process.env["RUNNER_TEMP"];
      if (runnerTemp) return runnerTemp;
      return path.join(path.parse(tmpdir()).root, "Users", "Public");
    }
    return tmpdir();
  })();
  try {
    return realpathSync(raw);
  } catch {
    return raw;
  }
}

const NODE = process.execPath;

async function untilComplete(manager: ProcessManager, pid: number, tries = 100): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    if (!manager.read(pid).running) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return !manager.read(pid).running;
}

describe("ackit local-tools process manager (isolated, exact argv)", () => {
  let dir = "";
  let manager: ProcessManager;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(scratchRoot(), "ackit-proc-"));
    manager = new ProcessManager();
  });

  afterEach(async () => {
    await manager.dispose();
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("runs exact argv and reports exit codes", async () => {
    const ok = await manager.start([NODE, "-e", "console.log('hello-ackit')"], dir, process.env, {
      timeoutMs: 10_000,
    });
    expect(ok.running).toBe(false);
    expect(ok.exitCode).toBe(0);
    expect(ok.stdout).toContain("hello-ackit");
    const failed = await manager.start([NODE, "-e", "process.exit(3)"], dir, process.env, {
      timeoutMs: 10_000,
    });
    expect(failed.exitCode).toBe(3);
    expect(new Set([ok.pid, failed.pid]).size).toBe(2);
  });

  it("rejects unknown sessions", () => {
    expect(() => manager.read(424242)).toThrow("Unknown local MCP session.");
    expect(manager.has(424242)).toBe(false);
  });

  it("interacts over stdin and reads paginated output", async () => {
    const started = await manager.start(
      [NODE, "-e", "process.stdin.on('data',d=>{process.stdout.write('echo:'+d);process.exit(0)})"],
      dir,
      process.env,
      { timeoutMs: 2000 },
    );
    expect(started.running).toBe(true);
    const sent = await manager.interact(started.pid, "ping");
    expect(sent.sent).toBe(true);
    expect(await untilComplete(manager, started.pid)).toBe(true);
    const out = manager.read(started.pid, 0, 10);
    expect(out.complete).toBe(true);
    expect(out.lines.join("\n")).toContain("echo:ping");
    expect(out.totalLines).toBeGreaterThanOrEqual(1);
  });

  it("terminates a long runner and disposes owned sessions", async () => {
    const started = await manager.start(
      [NODE, "-e", "setInterval(()=>{},1000)"],
      dir,
      process.env,
      { timeoutMs: 500 },
    );
    expect(started.running).toBe(true);
    const ended = await manager.terminate(started.pid);
    expect(ended.terminated).toBe(true);
    expect(await untilComplete(manager, started.pid)).toBe(true);
    // Second manager knows nothing about the first manager's pid.
    const stranger = new ProcessManager();
    try {
      expect(stranger.has(started.pid)).toBe(false);
      expect(() => stranger.read(started.pid)).toThrow("Unknown local MCP session.");
    } finally {
      await stranger.dispose();
    }
    await manager.dispose();
    expect(manager.list()).toEqual([]);
  });

  it("returns at the wait ceiling with the process still running", async () => {
    const started = await manager.start(
      [NODE, "-e", "setInterval(()=>{},1000)"],
      dir,
      process.env,
      { timeoutMs: 0 },
    );
    expect(started.running).toBe(true);
    expect(started.waitMs).toBe(0);
    await manager.terminate(started.pid);
  });

  it("withholds sensitive output and ends the session fail-closed", async () => {
    const secret = "sk-proj-abcdefghijklmnopqrstuvwx";
    const started = await manager.start(
      [NODE, "-e", `console.log('${secret}')`],
      dir,
      process.env,
      { timeoutMs: 10_000 },
    );
    expect(started.stdout).not.toContain("sk-proj");
    expect(await untilComplete(manager, started.pid)).toBe(true);
  });

  it("supports concurrent sessions with distinct identities", async () => {
    const results = await Promise.all(
      ["alpha", "beta", "gamma"].map((word) =>
        manager.start([NODE, "-e", `console.log('${word}')`], dir, process.env, {
          timeoutMs: 10_000,
        }),
      ),
    );
    expect(new Set(results.map((r) => r.pid)).size).toBe(3);
    for (const [i, word] of ["alpha", "beta", "gamma"].entries()) {
      expect(results[i]?.stdout).toContain(word);
    }
    expect(manager.list()).toHaveLength(3);
  });
});
