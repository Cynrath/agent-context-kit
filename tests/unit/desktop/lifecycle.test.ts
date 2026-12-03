import { readFileSync } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { requestApproval } from "../../../packages/desktop/src/broker.js";
import { runDesktopCli } from "../../../packages/desktop/src/cli.js";
import {
  countPending,
  desktopPaths,
  launch,
  launchDetached,
  prepare,
  rollbackLocal,
  status,
  updateLocal,
} from "../../../packages/desktop/src/lifecycle.js";
import { currentNativeDigest } from "../../../packages/desktop/src/native-build.js";

// Fixture client name must match the platform's expected binary name
// (`tunnel-client` vs `tunnel-client.exe`); otherwise locateTunnelClient
// honestly reports it absent on non-Windows hosts.
function fixtureTunnelClient(dir: string): string {
  return path.join(dir, process.platform === "win32" ? "tunnel-client.exe" : "tunnel-client");
}

// Unix locateTunnelClient probes X_OK: the fixture must be executable.
// Windows ignores the bit; chmod is a no-op there but keeps the test
// host-independent (CI ubuntu/macos failed with "Official tunnel-client
// not found" because the fixture was a non-executable text file).
async function writeExecutableFixture(exe: string): Promise<void> {
  await writeFile(exe, "fixture");
  await chmod(exe, 0o755).catch(() => {});
}

describe("ackit desktop lifecycle (isolated state, owned processes only)", () => {
  let dir = "";
  let stateDir = "";

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ackit-life-"));
    stateDir = path.join(dir, "state");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("prepares the digest-pinned helper and reports staleness honestly", async () => {
    const paths = desktopPaths(stateDir);
    const first = await prepare(paths);
    expect(first.digest).toBe(currentNativeDigest());
    expect(first.rebuilt).toBe(true);
    const second = await prepare(paths);
    expect(second.rebuilt).toBe(false);
    const s = await status(paths);
    expect(s.prepared).toBe(true);
    expect(s.stale).toBe("");
    expect(s.running).toBe(false);
    expect(await countPending(paths.brokerDir)).toBe(0);
  });

  it("launches and stops the resident producer without touching live state", async () => {
    const paths = desktopPaths(stateDir);
    const ctrl = await launch({ stateDir, noTray: true });
    try {
      expect(await countPending(paths.brokerDir)).toBe(0);
      const s = await status(paths);
      expect(s.running).toBe(true);
      expect(s.ready).toBe(true);
      const trayState = await ctrl.status();
      expect(trayState.running).toBe(true);
      // Headless producer idles: no requests, no child processes spawned.
      await ctrl.action("stop");
      expect(ctrl.running).toBe(false);
      const stopped = await status(paths);
      expect(stopped.running).toBe(false);
      expect(stopped.ready).toBe(false);
      await ctrl.action("start");
      expect(ctrl.running).toBe(true);
      const resumed = await status(paths);
      expect(resumed.running).toBe(true);
      expect(resumed.ready).toBe(true);
    } finally {
      await ctrl.stop();
    }
    const after = await status(paths);
    expect(after.running).toBe(false);
    expect(after.session).toBeNull();
  });

  it("fails a second resident on the same state directory", async () => {
    const first = await launch({ stateDir, noTray: true });
    try {
      await expect(launch({ stateDir, noTray: true })).rejects.toThrow(/already running/);
    } finally {
      await first.stop();
    }
  });

  it("offers restart on a fresh running resident via the real controller status", async () => {
    const ctrl = await launch({ stateDir, noTray: true });
    try {
      // Regression: `canRestart` was false until the first stop/start cycle,
      // wrongly disabling the tray Restart item on every fresh launch.
      const trayState = await ctrl.status();
      expect(trayState.running).toBe(true);
      expect(trayState.canRestart).toBe(true);
    } finally {
      await ctrl.stop();
    }
  });

  it("exposes tray UI state distinctly from broker readiness", async () => {
    const ctrl = await launch({ stateDir, noTray: true });
    try {
      const trayState = await ctrl.status();
      expect(trayState.ui.tray).toBe("disabled");
      const s = await status(desktopPaths(stateDir));
      expect(s.ui.tray).toBe("disabled");
      expect(s.running).toBe(true);
      expect(s.ready).toBe(true);
    } finally {
      await ctrl.stop();
    }
  });

  it("fails closed on stop: heartbeat cleared, legacy halted, in-flight denied", async () => {
    const ctrl = await launch({ stateDir, noTray: true });
    try {
      expect(ctrl.running).toBe(true);
      const activeFile = path.join(ctrl.brokerDir, "active");
      const before = (await lstat(activeFile)).mtimeMs;
      // In-flight broker approval must be denied/cancelled by the stop.
      const filed = await requestApproval(ctrl.handle, {
        action: "READ FILE",
        target: "fixture",
        choices: ["deny", "once"],
        expires: Date.now() + 60000,
      });
      expect(await countPending(ctrl.brokerDir)).toBe(1);
      await ctrl.action("stop");
      expect(ctrl.running).toBe(false);
      const trayState = await ctrl.status();
      expect(trayState.running).toBe(false);
      await expect(filed.result).resolves.toBe("deny");
      expect(await countPending(ctrl.brokerDir)).toBe(0);
      // A new legacy file request after the stop must not be serviced:
      // the legacy loop is halted, so no decision file appears.
      const id = "d".repeat(48);
      await writeFile(
        path.join(ctrl.brokerDir, `${id}.request.json`),
        JSON.stringify({
          id,
          kind: "operation",
          action: "READ FILE",
          target: "x",
          preview: "p",
          choices: ["deny", "once"],
          expires: Date.now() + 60000,
        }),
      );
      await new Promise((r) => setTimeout(r, 900));
      const names = await readdir(ctrl.brokerDir);
      expect(names.includes(`${id}.decision.json`)).toBe(false);
      // The heartbeat interval is cleared: the liveness marker stops
      // advancing past one interval.
      await new Promise((r) => setTimeout(r, 6000));
      const after = (await lstat(activeFile)).mtimeMs;
      expect(after).toBe(before);
      // Resume works after a fail-closed stop.
      await ctrl.action("start");
      expect(ctrl.running).toBe(true);
    } finally {
      await ctrl.stop();
    }
  }, 30000);

  it("renews consent on restart: in-flight approvals are denied, resident keeps running", async () => {
    const ctrl = await launch({ stateDir, noTray: true });
    try {
      const filed = await requestApproval(ctrl.handle, {
        action: "READ FILE",
        target: "fixture",
        choices: ["deny", "once"],
        expires: Date.now() + 60000,
      });
      expect(await countPending(ctrl.brokerDir)).toBe(1);
      await ctrl.action("restart");
      expect(ctrl.running).toBe(true);
      // No stale consent survives the restart.
      expect(await countPending(ctrl.brokerDir)).toBe(0);
      await expect(filed.result).resolves.toBe("deny");
      const trayState = await ctrl.status();
      expect(trayState.running).toBe(true);
    } finally {
      await ctrl.stop();
    }
  }, 30000);

  it("keeps pending approvals visible to the producer loop", async () => {
    const ctrl = await launch({ stateDir, noTray: true });
    try {
      const { id } = await requestApproval(ctrl.handle, {
        action: "READ FILE",
        target: "fixture",
        choices: ["deny", "once"],
        expires: Date.now() + 60000,
      });
      expect(await countPending(ctrl.brokerDir)).toBe(1);
      const trayState = await ctrl.status();
      expect(trayState.pending).toBe(1);
      const { cancel } = await import("../../../packages/desktop/src/broker.js");
      expect(await cancel(ctrl.handle, id)).toBe(true);
      expect(await countPending(ctrl.brokerDir)).toBe(0);
    } finally {
      await ctrl.stop();
    }
  });

  it("swaps and rolls back the preparation stamp transactionally", async () => {
    const paths = desktopPaths(stateDir);
    await prepare(paths);
    const idle = await updateLocal(paths);
    expect(idle.updated).toBe(false);
    const { readFile, writeFile } = await import("node:fs/promises");
    const stampFile = path.join(stateDir, "native.json");
    const real = JSON.parse(await readFile(stampFile, "utf8")) as { digest: string };
    await writeFile(stampFile, JSON.stringify({ ...real, digest: "0".repeat(24) }));
    const stale = await status(paths);
    expect(stale.stale).not.toBe("");
    // Direct stamp restore + update records the transaction without network.
    await writeFile(stampFile, JSON.stringify(real));
    await expect(rollbackLocal(paths)).rejects.toThrow(/No previous preparation/);
  });

  it("runs status and help offline with isolated state", async () => {
    const lines: string[] = [];
    const out = (line: string) => void lines.push(line);
    expect(await runDesktopCli(["help"], { stateDir, out })).toBe(0);
    expect(lines.join("\n")).toContain("ackit-desktop");
    lines.length = 0;
    expect(await runDesktopCli(["status"], { stateDir, out })).toBe(0);
    expect(lines.join("\n")).toContain("prepared: no");
    lines.length = 0;
    expect(await runDesktopCli(["nope"], { stateDir, out })).toBe(2);
  });

  it("restarts a detached resident from idle and from running with a new pid", async () => {
    const lines: string[] = [];
    const out = (line: string) => void lines.push(line);
    expect(await runDesktopCli(["restart", "--no-tray"], { stateDir, out })).toBe(0);
    let s = await status(desktopPaths(stateDir));
    expect(s.running).toBe(true);
    expect(s.ready).toBe(true);
    const first = s.session?.pid;
    expect(first).toBeGreaterThan(0);
    lines.length = 0;
    expect(await runDesktopCli(["restart", "--no-tray"], { stateDir, out })).toBe(0);
    s = await status(desktopPaths(stateDir));
    expect(s.running).toBe(true);
    expect(s.session?.pid).not.toBe(first);
    expect(await runDesktopCli(["stop"], { stateDir, out })).toBe(0);
    const after = await status(desktopPaths(stateDir));
    expect(after.running).toBe(false);
    expect(after.session).toBeNull();
  }, 90000);

  it("rejects a detached launch when the state directory is already owned", async () => {
    const first = await launch({ stateDir, noTray: true });
    try {
      await expect(launchDetached({ stateDir, timeoutMs: 1000, pollMs: 100 })).rejects.toThrow(
        /already running/,
      );
    } finally {
      await first.stop();
    }
  });

  it("spawns detached residents with exact argv, no shell and owned env", async () => {
    const spaced = path.join(dir, "state with space");
    const seen: {
      exe?: string;
      args?: string[];
      options?: Record<string, unknown>;
    } = {};
    await expect(
      launchDetached({
        stateDir: spaced,
        noTray: true,
        timeoutMs: 1200,
        pollMs: 200,
        cliEntry: "C:\\cli entry\\cli.js",
        spawnFn: (exe, args, options) => {
          seen.exe = exe;
          seen.args = args;
          seen.options = options as unknown as Record<string, unknown>;
          return {} as unknown as import("node:child_process").ChildProcess;
        },
      }),
    ).rejects.toThrow(/did not become ready/);
    expect(seen.exe).toBe(process.execPath);
    expect(seen.args).toEqual(["C:\\cli entry\\cli.js", "launch", "--no-tray"]);
    expect(seen.options).toMatchObject({ detached: true, windowsHide: true });
    // Detached diagnostics go to a bounded owner-only log, never ignored.
    expect(seen.options?.["stdio"]).toEqual(["ignore", expect.any(Number), expect.any(Number)]);
    expect(seen.options).not.toHaveProperty("shell");
    const childEnv = (seen.options as { env?: NodeJS.ProcessEnv } | undefined)?.env;
    expect(childEnv?.["ACKIT_DESKTOP_STATE_DIR"]).toBe(spaced);
    const { existsSync } = await import("node:fs");
    expect(existsSync(path.join(spaced, "resident.log"))).toBe(true);
  });

  it("rotates the resident log when it exceeds the bound", async () => {
    const { statSync } = await import("node:fs");
    const big = "x".repeat(300000);
    await mkdir(stateDir, { recursive: true });
    await writeFile(path.join(stateDir, "resident.log"), big);
    await expect(
      launchDetached({
        stateDir,
        noTray: true,
        timeoutMs: 1200,
        pollMs: 200,
        spawnFn: () => ({}) as unknown as import("node:child_process").ChildProcess,
      }),
    ).rejects.toThrow(/did not become ready/);
    expect(statSync(path.join(stateDir, "resident.prev.log")).size).toBe(300000);
    expect(statSync(path.join(stateDir, "resident.log")).size).toBeLessThan(262144);
  });

  it("falls back to ignored stdio when the resident log cannot be opened", async () => {
    const blocker = path.join(dir, "blocker");
    await writeFile(blocker, "not a directory");
    const seen: { options?: Record<string, unknown> } = {};
    await expect(
      launchDetached({
        stateDir: path.join(blocker, "state"),
        noTray: true,
        timeoutMs: 1200,
        pollMs: 200,
        spawnFn: (_exe, _args, options) => {
          seen.options = options as unknown as Record<string, unknown>;
          return {} as unknown as import("node:child_process").ChildProcess;
        },
      }),
    ).rejects.toThrow(/did not become ready/);
    expect(seen.options?.["stdio"]).toBe("ignore");
  });

  it("builds a verified settings snapshot for open/permissions/audit/approvals", async () => {
    const { settingsSnapshot } = await import("../../../packages/desktop/src/settings-ui.js");
    const paths = desktopPaths(stateDir);
    const snap = await settingsSnapshot(paths, process.env, {
      initialTab: "settings",
      pending: async () => [],
    });
    expect(snap.stateDir).toBe(paths.stateDir);
    expect(snap.brokerDir).toBe(paths.brokerDir);
    expect(snap.product).toBe("ACKit Desktop");
    expect(snap.ui.brand).toBe("ACKit");
    expect(snap.rules).toEqual(expect.any(Array));
    expect(snap.audit).toEqual(expect.any(Array));
    expect(snap.initialTab).toBe("settings");
  });

  it("routes every tray management action to the native settings form", async () => {
    const seen: string[] = [];
    const ctrl = await launch({
      stateDir,
      noTray: true,
      launchSettings: ((opts: { tab: string }) => {
        seen.push(opts.tab);
        return { opened: true };
      }) as never,
    });
    try {
      await ctrl.action("open");
      await ctrl.action("permissions");
      await ctrl.action("audit");
      await ctrl.action("approvals");
      expect(seen).toEqual(["settings", "permissions", "audit", "approvals"]);
      const tray = await ctrl.status();
      expect(tray.trayMessage?.text).toBeDefined();
    } finally {
      await ctrl.stop();
    }
  });

  it("closes the owned settings form when the resident stops", async () => {
    const { EventEmitter } = await import("node:events");
    const { launchSettingsForm } = await import("../../../packages/desktop/src/settings-ui.js");
    type LaunchSettingsOptions = Parameters<typeof launchSettingsForm>[0];
    class FakeFormChild extends EventEmitter {
      exitCode: number | null = null;
      signalCode: null = null;
      stdinWritten = "";
      stdinWrittenAll: string[] = [];
      killed = false;
      stdin = {
        end: (data?: string) => {
          this.stdinWritten = data ?? "";
          this.stdinWrittenAll.push(data ?? "");
        },
        write: (data: string) => {
          this.stdinWrittenAll.push(data);
          return true;
        },
      };
      stdout = Object.assign(new EventEmitter(), { setEncoding: () => {} });
      kill(): boolean {
        this.killed = true;
        return true;
      }
    }
    const fake = new FakeFormChild();
    const ctrl = await launch({
      stateDir,
      noTray: true,
      launchSettings: ((opts: LaunchSettingsOptions) =>
        launchSettingsForm({
          ...opts,
          platform: "win32",
          exe: "settings-test-fixture.exe",
          isGuiExecutable: () => true,
          spawnFn: (() => fake) as never,
        })) as never,
    });
    try {
      await ctrl.action("open");
      for (let i = 0; i < 40 && fake.stdinWrittenAll.length === 0; i++) {
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(fake.stdinWrittenAll.join("").length).toBeGreaterThan(0);
      await ctrl.stop();
      expect(fake.killed).toBe(true);
    } finally {
      await ctrl.stop();
    }
  });

  it("never spawns a console PowerShell dialog from the resident", async () => {
    const src = readFileSync(path.resolve("packages/desktop/src/lifecycle.ts"), "utf8");
    expect(src).not.toContain("MessageBox");
    expect(src).not.toContain("spawnSync(");
  });

  it("cleans owned stale sessions without touching live processes", async () => {
    const { spawnSync } = await import("node:child_process");
    const { writeFile } = await import("node:fs/promises");
    const paths = desktopPaths(stateDir);
    await mkdir(path.dirname(paths.sessionFile), { recursive: true });
    const dead = spawnSync(process.execPath, ["-e", ""], { encoding: "utf8" });
    expect(dead.status).toBe(0);
    const lines: string[] = [];
    const out = (line: string) => void lines.push(line);
    // Give the OS a beat so the reaped pid reads as dead.
    await new Promise((r) => setTimeout(r, 250));
    await writeFile(
      paths.sessionFile,
      JSON.stringify({
        version: 1,
        pid: dead.pid,
        brokerDir: paths.brokerDir,
        startedAt: new Date().toISOString(),
      }),
    );
    const { runDesktopCli } = await import("../../../packages/desktop/src/cli.js");
    expect(await runDesktopCli(["stop"], { stateDir, out })).toBe(0);
    expect(lines.join("\n")).toMatch(/not running|stopped/i);
    const { lstat } = await import("node:fs/promises");
    await expect(lstat(paths.sessionFile)).rejects.toThrow();
  });

  it("owns one tunnel child with explicit connect, persisted state, and clean disconnect", async () => {
    const { EventEmitter } = await import("node:events");
    class FakeTunnelChild extends EventEmitter {
      exitCode: number | null = null;
      signalCode: null = null;
      killed: string[] = [];
      stdout = Object.assign(new EventEmitter(), { resume: () => {} });
      stderr = Object.assign(new EventEmitter(), { resume: () => {} });
      kill(signal?: NodeJS.Signals): boolean {
        this.killed.push(signal ?? "SIGTERM");
        this.exitCode = 1;
        this.emit("exit", 1, null);
        return true;
      }
    }
    const exe = fixtureTunnelClient(dir);
    await writeExecutableFixture(exe);
    const fakeEnv = {
      ...process.env,
      LOCAL_MCP_TUNNEL_CLIENT: exe,
      PATH: dir,
      HOME: dir,
      USERPROFILE: dir,
    };
    const ctrl = await launch({
      stateDir,
      env: fakeEnv,
      noTray: true,
      mcpEntry: path.join(dir, "mcp-stdio.js"),
    });
    try {
      expect((await ctrl.status()).ui.transport).toBe("stopped");
      const fake = new FakeTunnelChild();
      const spawnFn = (() => fake) as never;
      await ctrl.tunnelConnect({ cwd: dir, spawnFn });
      expect((await ctrl.status()).ui.transport).toBe("running");
      const { readFile } = await import("node:fs/promises");
      // Publication is async but ordered; poll briefly for the landed write.
      let published = { transport: "" };
      for (let i = 0; i < 40; i++) {
        try {
          published = JSON.parse(
            await readFile(path.join(stateDir, "transport-ui.json"), "utf8"),
          ) as { transport: string };
        } catch {
          // Not written yet; keep polling within the bound.
        }
        if (published.transport === "running") break;
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(published.transport).toBe("running");
      await expect(ctrl.tunnelConnect({ cwd: dir, spawnFn })).rejects.toThrow("already connected");
      await ctrl.tunnelDisconnect();
      expect((await ctrl.status()).ui.transport).toBe("stopped");
      expect(fake.killed).toEqual(["SIGTERM"]);
      await ctrl.stop();
      expect(fake.killed).toEqual(["SIGTERM"]);
    } finally {
      await ctrl.stop();
    }
  });

  it("resolves the MCP entry from the installed layout or reports it missing", async () => {
    const { existsSync } = await import("node:fs");
    const { defaultMcpEntry } = await import("../../../packages/desktop/src/lifecycle.js");
    const built = path.resolve("dist", "mcp", "stdio.js");
    if (existsSync(built)) {
      expect(defaultMcpEntry()).toBe(built);
    } else {
      expect(defaultMcpEntry()).toBeUndefined();
    }
  });

  it("quitting the resident never orphans the owned tunnel child", async () => {
    const { EventEmitter } = await import("node:events");
    class FakeTunnelChild extends EventEmitter {
      exitCode: number | null = null;
      signalCode: null = null;
      killed: string[] = [];
      stdout = Object.assign(new EventEmitter(), { resume: () => {} });
      stderr = Object.assign(new EventEmitter(), { resume: () => {} });
      kill(signal?: NodeJS.Signals): boolean {
        this.killed.push(signal ?? "SIGTERM");
        this.exitCode = 1;
        this.emit("exit", 1, null);
        return true;
      }
    }
    const exe = fixtureTunnelClient(dir);
    await writeExecutableFixture(exe);
    const fakeEnv = {
      ...process.env,
      LOCAL_MCP_TUNNEL_CLIENT: exe,
      PATH: dir,
      HOME: dir,
      USERPROFILE: dir,
    };
    const ctrl = await launch({
      stateDir,
      env: fakeEnv,
      noTray: true,
      mcpEntry: path.join(dir, "mcp-stdio.js"),
    });
    const fake = new FakeTunnelChild();
    await ctrl.tunnelConnect({ cwd: dir, spawnFn: (() => fake) as never });
    expect((await ctrl.status()).ui.transport).toBe("running");
    await ctrl.stop();
    expect(fake.killed).toEqual(["SIGTERM"]);
    expect((await status(desktopPaths(stateDir), fakeEnv)).ui.transport).toBe("stopped");
  });

  it("reports transport stopped for corrupt files and dead owner pids", async () => {
    const { spawnSync } = await import("node:child_process");
    const ctrl = await launch({ stateDir, env: process.env, noTray: true });
    try {
      const paths = desktopPaths(stateDir);
      const live = await status(paths, process.env);
      expect(live.session?.live).toBe(true);
      await writeFile(path.join(stateDir, "transport-ui.json"), "{corrupt");
      expect((await status(paths, process.env)).ui.transport).toBe("stopped");
      const dead = spawnSync(process.execPath, ["-e", ""], { encoding: "utf8" });
      expect(dead.status).toBe(0);
      await new Promise((r) => setTimeout(r, 250));
      await writeFile(
        path.join(stateDir, "transport-ui.json"),
        JSON.stringify({ transport: "running", pid: dead.pid }),
      );
      // A `running` claim whose owner pid is dead is reported stopped, never
      // as a live connection.
      expect((await status(paths, process.env)).ui.transport).toBe("stopped");
    } finally {
      await ctrl.stop();
    }
  });

  it("releases ownership on unexpected tunnel death so reconnect works", async () => {
    const { EventEmitter } = await import("node:events");
    class FakeTunnelChild extends EventEmitter {
      exitCode: number | null = null;
      signalCode: null = null;
      killed: string[] = [];
      stdout = Object.assign(new EventEmitter(), { resume: () => {} });
      stderr = Object.assign(new EventEmitter(), { resume: () => {} });
      kill(signal?: NodeJS.Signals): boolean {
        this.killed.push(signal ?? "SIGTERM");
        this.exitCode = 1;
        this.emit("exit", 1, null);
        return true;
      }
    }
    const exe = fixtureTunnelClient(dir);
    await writeExecutableFixture(exe);
    const fakeEnv = {
      ...process.env,
      LOCAL_MCP_TUNNEL_CLIENT: exe,
      PATH: dir,
      HOME: dir,
      USERPROFILE: dir,
    };
    const ctrl = await launch({
      stateDir,
      env: fakeEnv,
      noTray: true,
      mcpEntry: path.join(dir, "mcp-stdio.js"),
    });
    try {
      const first = new FakeTunnelChild();
      await ctrl.tunnelConnect({ cwd: dir, spawnFn: (() => first) as never });
      expect((await ctrl.status()).ui.transport).toBe("running");
      first.emit("exit", 3, null);
      await new Promise((r) => setTimeout(r, 50));
      expect((await ctrl.status()).ui.transport).toBe("failed");
      const second = new FakeTunnelChild();
      await ctrl.tunnelConnect({ cwd: dir, spawnFn: (() => second) as never });
      expect((await ctrl.status()).ui.transport).toBe("running");
      await ctrl.tunnelDisconnect();
      expect((await ctrl.status()).ui.transport).toBe("stopped");
    } finally {
      await ctrl.stop();
    }
  });

  it("propagates explicit read-grant durations and clears them on disconnect", async () => {
    const { EventEmitter } = await import("node:events");
    const { realpathSync } = await import("node:fs");
    class FakeTunnelChild extends EventEmitter {
      exitCode: number | null = null;
      signalCode: null = null;
      killed: string[] = [];
      stdout = Object.assign(new EventEmitter(), { resume: () => {} });
      stderr = Object.assign(new EventEmitter(), { resume: () => {} });
      kill(signal?: NodeJS.Signals): boolean {
        this.killed.push(signal ?? "SIGTERM");
        this.exitCode = 1;
        this.emit("exit", 1, null);
        return true;
      }
    }
    // Policy roots reject home-nested paths (and tmpdir() sits under AppData
    // on Windows), so the tunnel root lives on a machine-local scratch base
    // outside the user profile — same pattern as the tunnel-profile suite.
    const scratchBase = (() => {
      const override = process.env["ACKIT_TEST_SCRATCH"];
      if (override) return override;
      if (process.platform === "win32") {
        const runnerTemp = process.env["RUNNER_TEMP"];
        if (runnerTemp) return runnerTemp;
        return path.join(path.parse(tmpdir()).root, "Users", "Public");
      }
      return tmpdir();
    })();
    const exe = fixtureTunnelClient(dir);
    await writeExecutableFixture(exe);
    const wsRoot = realpathSync(await mkdtemp(path.join(scratchBase, "ackit-grant-ws-")));
    const fakeAppData = await mkdtemp(path.join(scratchBase, "ackit-grant-appdata-"));
    const fakeEnv = {
      ...process.env,
      LOCAL_MCP_TUNNEL_CLIENT: exe,
      PATH: dir,
      HOME: dir,
      USERPROFILE: dir,
      APPDATA: fakeAppData,
      LOCALAPPDATA: fakeAppData,
    };
    const seenEnvs: Array<NodeJS.ProcessEnv | undefined> = [];
    const { saveAccess } = await import("@cynrath/ackit-local-tools");
    await saveAccess(fakeEnv, {
      version: 1,
      unknown: "ask",
      workspaces: [wsRoot],
      external_approval: true,
    });
    const apiKey = "sk-test-fixture-key-12345";
    const realConnect = (spawn: never, extra: Record<string, unknown>) =>
      ctrl.tunnelConnect({ root: wsRoot, cwd: wsRoot, apiKey, spawnFn: spawn, ...extra });
    const ctrl = await launch({
      stateDir,
      env: fakeEnv,
      noTray: true,
      mcpEntry: path.join(dir, "mcp-stdio.js"),
    });
    try {
      // Unknown durations fail closed before any child spawns.
      await expect(
        realConnect((() => new FakeTunnelChild()) as never, { readGrant: "9h" }),
      ).rejects.toThrow(/Invalid read grant/);
      expect(seenEnvs).toHaveLength(0);
      // Session grant: flag in snapshot + child env, no timestamp.
      const sessionSpawn = ((
        _exe: string,
        _args: string[],
        options: { env?: NodeJS.ProcessEnv },
      ) => {
        seenEnvs.push(options.env);
        return new FakeTunnelChild();
      }) as never;
      await realConnect(sessionSpawn, { readGrant: "session" });
      const sessionUi = (await ctrl.status()).ui as {
        readGrantSession: boolean;
        readGrantUntil: number | null;
      };
      expect(sessionUi.readGrantSession).toBe(true);
      expect(sessionUi.readGrantUntil).toBeNull();
      expect(seenEnvs.at(-1)?.["ACKIT_LOCAL_AUTO_READ_SESSION"]).toBe("1");
      expect(seenEnvs.at(-1)?.["ACKIT_LOCAL_AUTO_READ_UNTIL"]).toBeUndefined();
      await ctrl.tunnelDisconnect();
      // Timed grant: bounded timestamp in snapshot + child env.
      const before = Date.now();
      const timedSpawn = ((_exe: string, _args: string[], options: { env?: NodeJS.ProcessEnv }) => {
        seenEnvs.push(options.env);
        return new FakeTunnelChild();
      }) as never;
      await realConnect(timedSpawn, { readGrant: "1h" });
      const timedUi = (await ctrl.status()).ui as {
        readGrantSession: boolean;
        readGrantUntil: number | null;
      };
      expect(timedUi.readGrantSession).toBe(false);
      expect(typeof timedUi.readGrantUntil).toBe("number");
      expect(timedUi.readGrantUntil as number).toBeGreaterThan(before + 59 * 60_000);
      expect(timedUi.readGrantUntil as number).toBeLessThanOrEqual(Date.now() + 60 * 60_000);
      expect(seenEnvs.at(-1)?.["ACKIT_LOCAL_AUTO_READ_UNTIL"]).toBe(String(timedUi.readGrantUntil));
      expect(seenEnvs.at(-1)?.["ACKIT_LOCAL_AUTO_READ_SESSION"]).toBeUndefined();
      await ctrl.tunnelDisconnect();
      // Disconnect clears both grants from the snapshot.
      const clearedUi = (await ctrl.status()).ui as {
        readGrantSession: boolean;
        readGrantUntil: number | null;
      };
      expect(clearedUi.readGrantSession).toBe(false);
      expect(clearedUi.readGrantUntil).toBeNull();
      // Legacy boolean still maps to the 30-minute grant.
      await realConnect(timedSpawn, {
        autoApproveRead: true,
      });
      const legacyUi = (await ctrl.status()).ui as { readGrantUntil: number | null };
      expect(typeof legacyUi.readGrantUntil).toBe("number");
      expect(legacyUi.readGrantUntil as number).toBeGreaterThan(before + 29 * 60_000);
      await ctrl.tunnelDisconnect();
    } finally {
      await ctrl.stop();
      await rm(wsRoot, { recursive: true, force: true }).catch(() => {});
      await rm(fakeAppData, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("applies recorded persistent read grants on connect and revokes them", async () => {
    const { EventEmitter } = await import("node:events");
    const { realpathSync } = await import("node:fs");
    const { readFile } = await import("node:fs/promises");
    class FakeTunnelChild extends EventEmitter {
      exitCode: number | null = null;
      signalCode: null = null;
      killed: string[] = [];
      stdout = Object.assign(new EventEmitter(), { resume: () => {} });
      stderr = Object.assign(new EventEmitter(), { resume: () => {} });
      kill(signal?: NodeJS.Signals): boolean {
        this.killed.push(signal ?? "SIGTERM");
        this.exitCode = 1;
        this.emit("exit", 1, null);
        return true;
      }
    }
    const scratchBase = (() => {
      const override = process.env["ACKIT_TEST_SCRATCH"];
      if (override) return override;
      if (process.platform === "win32") {
        const runnerTemp = process.env["RUNNER_TEMP"];
        if (runnerTemp) return runnerTemp;
        return path.join(path.parse(tmpdir()).root, "Users", "Public");
      }
      return tmpdir();
    })();
    const exe = fixtureTunnelClient(dir);
    await writeExecutableFixture(exe);
    const wsRoot = realpathSync(await mkdtemp(path.join(scratchBase, "ackit-revoke-ws-")));
    const fakeAppData = await mkdtemp(path.join(scratchBase, "ackit-revoke-appdata-"));
    const fakeEnv = {
      ...process.env,
      LOCAL_MCP_TUNNEL_CLIENT: exe,
      PATH: dir,
      HOME: dir,
      USERPROFILE: dir,
      APPDATA: fakeAppData,
      LOCALAPPDATA: fakeAppData,
    };
    const seenEnvs: Array<NodeJS.ProcessEnv | undefined> = [];
    const { addPersistentReadGrant, loadReadConsents, saveAccess, stateBase } = await import(
      "@cynrath/ackit-local-tools"
    );
    await saveAccess(fakeEnv, {
      version: 1,
      unknown: "ask",
      workspaces: [wsRoot],
      external_approval: true,
    });
    const apiKey = "sk-test-fixture-key-12345";
    const spawnWithEnv = ((_exe: string, _args: string[], options: { env?: NodeJS.ProcessEnv }) => {
      seenEnvs.push(options.env);
      return new FakeTunnelChild();
    }) as never;
    const ctrl = await launch({
      stateDir,
      env: fakeEnv,
      noTray: true,
      mcpEntry: path.join(dir, "mcp-stdio.js"),
    });
    try {
      const connectOff = () =>
        ctrl.tunnelConnect({
          root: wsRoot,
          cwd: wsRoot,
          apiKey,
          spawnFn: spawnWithEnv,
          readGrant: "off",
        } as never);
      const grantOf = async () =>
        (await ctrl.status()).ui as { readGrantSession: boolean; readGrantUntil: number | null };
      // No record yet: explicit "off" stays off.
      await connectOff();
      expect((await grantOf()).readGrantSession).toBe(false);
      await ctrl.tunnelDisconnect();
      // Recorded persistent grant: connect applies a session-class grant
      // without a new popup, and the child env carries it.
      const pref = await addPersistentReadGrant(fakeEnv, wsRoot);
      expect(pref.id).toBeDefined();
      await connectOff();
      expect((await grantOf()).readGrantSession).toBe(true);
      expect(seenEnvs.at(-1)?.["ACKIT_LOCAL_AUTO_READ_SESSION"]).toBe("1");
      const auditPath = path.join(stateBase(fakeEnv), "audit.jsonl");
      const auditText = await readFile(auditPath, "utf8");
      expect(auditText).toContain("explicit persistent read grant applied");
      // Single revoke clears the live grant immediately; the record persists
      // so the next connect re-applies.
      const revoked = await ctrl.revokeReadGrants("live");
      expect(revoked).toMatchObject({ live: true, persistent: 0 });
      expect((await grantOf()).readGrantSession).toBe(false);
      expect((await loadReadConsents(fakeEnv)).persistent).toHaveLength(1);
      await ctrl.tunnelDisconnect();
      await connectOff();
      expect((await grantOf()).readGrantSession).toBe(true);
      await ctrl.tunnelDisconnect();
      // Multi revoke clears live and every stored persistent preference.
      const revokedAll = await ctrl.revokeReadGrants("all");
      expect(revokedAll).toMatchObject({ live: false, persistent: 1 });
      expect((await loadReadConsents(fakeEnv)).persistent).toHaveLength(0);
      await connectOff();
      expect((await grantOf()).readGrantSession).toBe(false);
      await ctrl.tunnelDisconnect();
      // Per-item removal revokes immediately when it covers the live root.
      const pref2 = await addPersistentReadGrant(fakeEnv, wsRoot);
      await connectOff();
      expect((await grantOf()).readGrantSession).toBe(true);
      const removed = await ctrl.removeReadConsent("persistent", pref2.id);
      expect(removed).toMatchObject({ removed: true, liveCleared: true });
      expect((await grantOf()).readGrantSession).toBe(false);
      await expect(ctrl.removeReadConsent("persistent", pref2.id)).resolves.toMatchObject({
        removed: false,
      });
      await expect(ctrl.removeReadConsent("persistent", "0".repeat(32))).resolves.toMatchObject({
        removed: false,
      });
      await expect(ctrl.removeReadConsent("block", "not-an-id")).rejects.toThrow();
      await ctrl.tunnelDisconnect();
    } finally {
      await ctrl.stop();
      await rm(wsRoot, { recursive: true, force: true }).catch(() => {});
      await rm(fakeAppData, { recursive: true, force: true }).catch(() => {});
    }
  });
});
