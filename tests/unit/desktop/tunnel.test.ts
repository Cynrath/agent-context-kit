import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  classifyTunnelDiagnostic,
  connectTunnel,
  locateTunnelClient,
  validTunnelCredential,
} from "../../../packages/desktop/src/tunnel.js";

class FakeTunnelChild extends EventEmitter {
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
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

describe("ackit desktop secure tunnel adapter (explicit opt-in)", () => {
  let dir = "";
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ackit-tunnel-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  // Fixture client name must match the platform's expected binary name
  // (`tunnel-client` vs `tunnel-client.exe`); the locate tests below pass an
  // explicit platform instead.
  const clientExe = (): string =>
    path.join(dir, process.platform === "win32" ? "tunnel-client.exe" : "tunnel-client");

  it("resolves nothing without executing when the client is absent", async () => {
    const emptyEnv = { PATH: dir, HOME: dir, USERPROFILE: dir, SYSTEMROOT: "C:\\Windows" };
    expect(await locateTunnelClient(emptyEnv, "win32")).toBeNull();
  });

  it("resolves the client from an explicit env override with basename guard", async () => {
    const { writeFile, chmod } = await import("node:fs/promises");
    const exe = path.join(dir, "tunnel-client.exe");
    await writeFile(exe, "fixture");
    try {
      await chmod(exe, 0o755);
    } catch {
      // Windows ACLs ignore POSIX modes; X_OK check still applies below.
    }
    const homeEnv = { HOME: dir, USERPROFILE: dir };
    const found = await locateTunnelClient({ ...homeEnv, LOCAL_MCP_TUNNEL_CLIENT: exe }, "win32");
    expect(found).toBe(path.resolve(exe));
    expect(
      await locateTunnelClient(
        { ...homeEnv, LOCAL_MCP_TUNNEL_CLIENT: path.join(dir, "other.exe") },
        "win32",
      ),
    ).toBeNull();
  });

  it("rejects invalid profiles and missing clients without spawning", async () => {
    let spawned = 0;
    const spawnFn = (() => {
      spawned += 1;
      return new FakeTunnelChild();
    }) as never;
    await expect(
      connectTunnel({
        cwd: dir,
        profile: "no spaces!",
        mcpCommand: { node: process.execPath, entry: path.join(dir, "mcp.js") },
        spawnFn,
      }),
    ).rejects.toThrow("Invalid tunnel profile");
    await expect(
      connectTunnel({
        cwd: dir,
        mcpCommand: { node: process.execPath, entry: path.join(dir, "mcp.js") },
        env: { PATH: dir, HOME: dir, USERPROFILE: dir },
        spawnFn,
      }),
    ).rejects.toThrow("Official tunnel-client not found");
    expect(spawned).toBe(0);
  });

  it("spawns the exact reference argv and answers running, then stops owned-only", async () => {
    const { writeFile, chmod } = await import("node:fs/promises");
    const exe = clientExe();
    await writeFile(exe, "fixture");
    try {
      await chmod(exe, 0o755);
    } catch {
      // Windows ACLs ignore POSIX modes.
    }
    const seen: { exe: string; args: string[]; options: Record<string, unknown> }[] = [];
    const child = new FakeTunnelChild();
    const reports: string[] = [];
    const handle = await connectTunnel({
      cwd: dir,
      profile: "local-readonly",
      mcpCommand: { node: "C:\\Node\\node.exe", entry: "C:\\app\\mcp\\stdio.js" },
      root: "C:\\work\\proj",
      approvalDir: path.join(dir, "approval"),
      localStateDir: path.join(dir, "policy"),
      enableWrite: true,
      enableSearch: false,
      env: { LOCAL_MCP_TUNNEL_CLIENT: exe, PATH: "C:\\Windows\\System32", SECRET_KEEP: "x" },
      spawnFn: ((runExe: string, args: string[], options: Record<string, unknown>) => {
        seen.push({ exe: runExe, args, options });
        return child;
      }) as never,
      report: (m) => void reports.push(m),
    });
    expect(await handle.whenReady).toBe("running");
    expect(handle.state()).toBe("running");
    expect(seen).toHaveLength(1);
    expect(seen[0]?.exe).toBe(path.resolve(exe));
    expect(seen[0]?.args).toEqual([
      "run",
      "--profile",
      "local-readonly",
      '--mcp.command="C:/Node/node.exe" "C:/app/mcp/stdio.js"',
      "--mcp.stdio-failure-policy=exit",
    ]);
    const childEnv = ((seen[0] as (typeof seen)[number]).options as { env: NodeJS.ProcessEnv }).env;
    expect(childEnv["LOCAL_MCP_ROOT"]).toBe("C:\\work\\proj");
    expect(childEnv["ACKIT_ROOT"]).toBe("C:\\work\\proj");
    expect(childEnv["ACKIT_LOCAL_ROOT"]).toBe("C:\\work\\proj");
    expect(childEnv["ACKIT_LOCAL_APPROVAL_DIR"]).toBe(path.join(dir, "approval"));
    expect(childEnv["ACKIT_LOCAL_STATE_DIR"]).toBe(path.join(dir, "policy"));
    expect(childEnv["ACKIT_LOCAL_ENABLE_MANAGED"]).toBe("1");
    expect(childEnv["ACKIT_LOCAL_MANAGED"]).toBe("1");
    expect(childEnv["ACKIT_LOCAL_TUNNEL_SESSION"]).toBe("1");
    expect(childEnv["ACKIT_LOCAL_ENABLE_WRITE"]).toBe("1");
    expect(childEnv["ACKIT_LOCAL_ENABLE_SEARCH"]).toBeUndefined();
    expect(childEnv["ACKIT_LOCAL_AUTO_READ_UNTIL"]).toBeUndefined();
    expect(childEnv["SECRET_KEEP"]).toBeUndefined();
    expect(childEnv["CONTROL_PLANE_API_KEY"]).toBeUndefined();
    expect(reports).toEqual(["Tunnel started"]);
    await handle.stop();
    expect(handle.state()).toBe("stopped");
    expect(child.killed).toEqual(["SIGTERM"]);
  });

  it("passes an explicit key only to the child env and never to reports", async () => {
    const { writeFile, chmod } = await import("node:fs/promises");
    const exe = clientExe();
    await writeFile(exe, "fixture");
    try {
      await chmod(exe, 0o755);
    } catch {
      // Windows ACLs ignore POSIX modes.
    }
    const seen: { args: string[]; keyAtSpawn: unknown }[] = [];
    const reports: string[] = [];
    const handle = await connectTunnel({
      cwd: dir,
      mcpCommand: { node: process.execPath, entry: path.join(dir, "mcp.js") },
      apiKey: "user-supplied-key",
      env: { LOCAL_MCP_TUNNEL_CLIENT: exe },
      spawnFn: ((runExe: string, args: string[], options: { env: NodeJS.ProcessEnv }) => {
        void runExe;
        seen.push({ args, keyAtSpawn: options.env["CONTROL_PLANE_API_KEY"] });
        return new FakeTunnelChild();
      }) as never,
      report: (m) => void reports.push(m),
    });
    expect(await handle.whenReady).toBe("running");
    expect(seen).toHaveLength(1);
    expect(seen[0]?.args).toContain("local-readonly");
    expect(seen[0]?.keyAtSpawn).toBe("user-supplied-key");
    expect(reports.join("\n")).not.toMatch(/user-supplied-key/);
    await handle.stop();
    expect(handle.state()).toBe("stopped");
  });

  it("never retains tunnel output and reports exits with fixed strings", async () => {
    const { writeFile, chmod } = await import("node:fs/promises");
    const exe = clientExe();
    await writeFile(exe, "fixture");
    try {
      await chmod(exe, 0o755);
    } catch {
      // Windows ACLs ignore POSIX modes.
    }
    const child = new FakeTunnelChild();
    const reports: string[] = [];
    const handle = await connectTunnel({
      cwd: dir,
      mcpCommand: { node: process.execPath, entry: path.join(dir, "mcp.js") },
      env: { LOCAL_MCP_TUNNEL_CLIENT: exe },
      spawnFn: (() => child) as never,
      report: (m) => void reports.push(m),
    });
    expect(await handle.whenReady).toBe("running");
    child.stdout.emit("data", "sk-live-SECRET-MARKER payload bytes");
    child.stderr.emit("data", "CONTROL_PLANE_API_KEY=hunter2");
    child.emit("exit", 3, null);
    await new Promise((r) => setTimeout(r, 50));
    expect(handle.state()).toBe("failed");
    expect(reports.join("\n")).not.toMatch(/SECRET-MARKER|hunter2/);
    expect(reports.join("\n")).toMatch(/Tunnel stopped \(3\)/);
  });

  it("passes an explicit session read grant only to the child env", async () => {
    const { writeFile, chmod } = await import("node:fs/promises");
    const exe = clientExe();
    await writeFile(exe, "fixture");
    try {
      await chmod(exe, 0o755);
    } catch {
      // Windows ACLs ignore POSIX modes.
    }
    const seen: { options: { env: NodeJS.ProcessEnv } }[] = [];
    const child = new FakeTunnelChild();
    const handle = await connectTunnel({
      cwd: dir,
      profile: "local-readonly",
      mcpCommand: { node: process.execPath, entry: path.join(dir, "mcp.js") },
      root: path.join(dir, "proj"),
      approvalDir: path.join(dir, "approval"),
      localStateDir: path.join(dir, "policy"),
      readGrantSession: true,
      env: { LOCAL_MCP_TUNNEL_CLIENT: exe },
      spawnFn: ((runExe: string, args: string[], options: { env: NodeJS.ProcessEnv }) => {
        void runExe;
        void args;
        seen.push({ options });
        return child;
      }) as never,
      report: () => {},
    });
    expect(await handle.whenReady).toBe("running");
    expect(seen).toHaveLength(1);
    expect(seen[0]?.options.env["ACKIT_LOCAL_AUTO_READ_SESSION"]).toBe("1");
    expect(seen[0]?.options.env["ACKIT_LOCAL_AUTO_READ_UNTIL"]).toBeUndefined();
    await handle.stop();
    // Without the explicit opt-in the flag is absent (MCP cannot self-grant).
    const seen2: { options: { env: NodeJS.ProcessEnv } }[] = [];
    const child2 = new FakeTunnelChild();
    const handle2 = await connectTunnel({
      cwd: dir,
      profile: "local-readonly",
      mcpCommand: { node: process.execPath, entry: path.join(dir, "mcp.js") },
      root: path.join(dir, "proj"),
      approvalDir: path.join(dir, "approval"),
      localStateDir: path.join(dir, "policy"),
      env: { LOCAL_MCP_TUNNEL_CLIENT: exe },
      spawnFn: ((runExe: string, args: string[], options: { env: NodeJS.ProcessEnv }) => {
        void runExe;
        void args;
        seen2.push({ options });
        return child2;
      }) as never,
      report: () => {},
    });
    expect(await handle2.whenReady).toBe("running");
    expect(seen2[0]?.options.env["ACKIT_LOCAL_AUTO_READ_SESSION"]).toBeUndefined();
    await handle2.stop();
  });

  it("bounds explicit timed read grants to the shared 24-hour maximum", async () => {
    const { writeFile, chmod } = await import("node:fs/promises");
    const exe = clientExe();
    await writeFile(exe, "fixture");
    try {
      await chmod(exe, 0o755);
    } catch {
      // Windows ACLs ignore POSIX modes.
    }
    const seen: { options: { env: NodeJS.ProcessEnv } }[] = [];
    const child = new FakeTunnelChild();
    const hour = Date.now() + 60 * 60_000;
    const handle = await connectTunnel({
      cwd: dir,
      profile: "local-readonly",
      mcpCommand: { node: process.execPath, entry: path.join(dir, "mcp.js") },
      root: path.join(dir, "proj"),
      approvalDir: path.join(dir, "approval"),
      localStateDir: path.join(dir, "policy"),
      readGrantUntil: hour,
      env: { LOCAL_MCP_TUNNEL_CLIENT: exe },
      spawnFn: ((runExe: string, args: string[], options: { env: NodeJS.ProcessEnv }) => {
        void runExe;
        void args;
        seen.push({ options });
        return child;
      }) as never,
      report: () => {},
    });
    expect(await handle.whenReady).toBe("running");
    expect(seen[0]?.options.env["ACKIT_LOCAL_AUTO_READ_UNTIL"]).toBe(String(hour));
    await handle.stop();
    // Beyond 24 hours the flag is dropped fail-closed (never propagated).
    const seen2: { options: { env: NodeJS.ProcessEnv } }[] = [];
    const child2 = new FakeTunnelChild();
    const handle2 = await connectTunnel({
      cwd: dir,
      profile: "local-readonly",
      mcpCommand: { node: process.execPath, entry: path.join(dir, "mcp.js") },
      root: path.join(dir, "proj"),
      approvalDir: path.join(dir, "approval"),
      localStateDir: path.join(dir, "policy"),
      readGrantUntil: Date.now() + 25 * 60 * 60_000,
      env: { LOCAL_MCP_TUNNEL_CLIENT: exe },
      spawnFn: ((runExe: string, args: string[], options: { env: NodeJS.ProcessEnv }) => {
        void runExe;
        void args;
        seen2.push({ options });
        return child2;
      }) as never,
      report: () => {},
    });
    expect(await handle2.whenReady).toBe("running");
    expect(seen2[0]?.options.env["ACKIT_LOCAL_AUTO_READ_UNTIL"]).toBeUndefined();
    await handle2.stop();
  });

  it("validates credential shape and classifies only redacted diagnostics", () => {
    expect(validTunnelCredential("")).toBe(false);
    expect(validTunnelCredential("not a credential")).toBe(false);
    expect(validTunnelCredential(["sk", "x".repeat(20)].join("-"))).toBe(true);
    expect(classifyTunnelDiagnostic("HTTP 429 sensitive response")).toBe("rate-limited (429)");
    expect(classifyTunnelDiagnostic("HTTP 401 private content")).toBe("authentication failed");
    expect(classifyTunnelDiagnostic("arbitrary private output")).toBeNull();
  });

  it("rejects quoted executable paths instead of building shell text", async () => {
    const { writeFile, chmod } = await import("node:fs/promises");
    const exe = clientExe();
    await writeFile(exe, "fixture");
    try {
      await chmod(exe, 0o755);
    } catch {
      // Windows ACLs ignore POSIX modes.
    }
    const seen: unknown[] = [];
    await expect(
      connectTunnel({
        cwd: dir,
        mcpCommand: { node: 'C:\\we"ird\\node.exe', entry: path.join(dir, "mcp.js") },
        env: { LOCAL_MCP_TUNNEL_CLIENT: exe },
        spawnFn: ((...a: unknown[]) => {
          seen.push(a);
          return new FakeTunnelChild();
        }) as never,
      }),
    ).rejects.toThrow("Unsupported executable path");
    expect(seen).toEqual([]);
  });
});
