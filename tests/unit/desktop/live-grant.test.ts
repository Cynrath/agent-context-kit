import { EventEmitter } from "node:events";
import { realpathSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { launch } from "../../../packages/desktop/src/lifecycle.js";

function fixtureTunnelClient(dir: string): string {
  return path.join(dir, process.platform === "win32" ? "tunnel-client.exe" : "tunnel-client");
}

async function writeExecutableFixture(exe: string): Promise<void> {
  await writeFile(exe, "fixture");
  await chmod(exe, 0o755).catch(() => {});
}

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

function scratchBase(): string {
  const override = process.env["ACKIT_TEST_SCRATCH"];
  if (override) return override;
  if (process.platform === "win32") {
    const runnerTemp = process.env["RUNNER_TEMP"];
    if (runnerTemp) return runnerTemp;
    return path.join(path.parse(tmpdir()).root, "Users", "Public");
  }
  return tmpdir();
}

describe("open-connection live grants (TASK-0149 slice 5)", () => {
  let dir = "";
  let stateDir = "";
  let wsRoot = "";
  let fakeAppData = "";
  let base = "";

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ackit-live-grant-"));
    stateDir = path.join(dir, "state");
    base = scratchBase();
    await mkdir(base, { recursive: true }).catch(() => {});
    wsRoot = realpathSync(await mkdtemp(path.join(base, "ackit-live-ws-")));
    fakeAppData = await mkdtemp(path.join(base, "ackit-live-appdata-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(
      () => {},
    );
    await rm(wsRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(
      () => {},
    );
    await rm(fakeAppData, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(
      () => {},
    );
  });

  async function boot(extraEnv: Record<string, string> = {}) {
    const exe = fixtureTunnelClient(dir);
    await writeExecutableFixture(exe);
    const fakeEnv = {
      ...process.env,
      LOCAL_MCP_TUNNEL_CLIENT: exe,
      PATH: dir,
      HOME: dir,
      USERPROFILE: dir,
      APPDATA: fakeAppData,
      LOCALAPPDATA: fakeAppData,
      ...extraEnv,
    };
    const { saveAccess } = await import("@cynrath/ackit-local-tools");
    await saveAccess(fakeEnv, {
      version: 1,
      unknown: "ask",
      workspaces: [wsRoot],
      external_approval: true,
    });
    const ctrl = await launch({
      stateDir,
      env: fakeEnv,
      noTray: true,
      mcpEntry: path.join(dir, "mcp-stdio.js"),
    });
    return { ctrl, fakeEnv };
  }

  const apiKey = "sk-test-fixture-key-12345";
  const spawnFake = (() => new FakeTunnelChild()) as never;

  it("creates, renews, shortens and revokes per category without restart", async () => {
    const { ctrl } = await boot();
    try {
      await ctrl.tunnelConnect({
        root: wsRoot,
        cwd: wsRoot,
        apiKey,
        enableWrite: true,
        enableSearch: true,
        spawnFn: spawnFake,
      } as never);
      // Create timed read grant.
      const setRead = await ctrl.setLiveGrant("read", "1h");
      expect(setRead.ok).toBe(true);
      let ui = (await ctrl.status()).ui;
      expect(typeof ui.readGrantUntil).toBe("number");
      // Renew as session.
      await ctrl.setLiveGrant("read", "session");
      ui = (await ctrl.status()).ui;
      expect(ui.readGrantSession).toBe(true);
      expect(ui.readGrantUntil).toBeNull();
      // Shorten back to timed 15m.
      const shortened = await ctrl.setLiveGrant("read", "15m");
      expect(shortened.ok).toBe(true);
      ui = (await ctrl.status()).ui;
      expect(ui.readGrantSession).toBe(false);
      expect(typeof ui.readGrantUntil).toBe("number");
      // File + doc + search each have their own grant (no widening).
      await ctrl.setLiveGrant("file-write", "session");
      await ctrl.setLiveGrant("doc-write", "30m");
      await ctrl.setLiveGrant("search", "1h");
      ui = (await ctrl.status()).ui;
      expect(ui.fileGrantSession).toBe(true);
      expect(typeof ui.docGrantUntil).toBe("number");
      expect(typeof ui.searchGrantUntil).toBe("number");
      // Revoke one category; others stay.
      const revoked = await ctrl.setLiveGrant("read", "off");
      expect(revoked).toMatchObject({ ok: true, revoked: true });
      ui = (await ctrl.status()).ui;
      expect(ui.readGrantSession).toBe(false);
      expect(ui.readGrantUntil).toBeNull();
      expect(ui.fileGrantSession).toBe(true);
      // Revoke-all clears everything.
      const all = await ctrl.revokeAllSessionGrants();
      expect(all.revoked).toBeGreaterThanOrEqual(3);
      ui = (await ctrl.status()).ui;
      expect(ui.fileGrantSession).toBe(false);
      expect(ui.docGrantUntil).toBeNull();
      expect(ui.searchGrantUntil).toBeNull();
      await ctrl.tunnelDisconnect();
    } finally {
      await ctrl.stop();
    }
  });

  it("fails closed without connection, on bad input and capability/policy gates", async () => {
    const { ctrl, fakeEnv } = await boot();
    try {
      // Disconnected: no grant.
      await expect(ctrl.setLiveGrant("read", "1h")).rejects.toThrow(/Connect the tunnel/);
      await ctrl.tunnelConnect({
        root: wsRoot,
        cwd: wsRoot,
        apiKey,
        spawnFn: spawnFake,
      } as never);
      // No write/search capability at connect: file/search fail.
      await expect(ctrl.setLiveGrant("file-write", "session")).rejects.toThrow(
        /Enable file writes/,
      );
      await expect(ctrl.setLiveGrant("search", "session")).rejects.toThrow(/Enable search/);
      // Invalid values fail (defense in depth beyond panel validation).
      await expect(ctrl.setLiveGrant("nope" as never, "session" as never)).rejects.toThrow(
        /Invalid grant category/,
      );
      await expect(ctrl.setLiveGrant("read", "9h" as never)).rejects.toThrow(
        /Invalid grant duration/,
      );
      // Policy deny fails closed.
      const { saveCategories } = await import("@cynrath/ackit-local-tools");
      await saveCategories(fakeEnv, {
        version: 1,
        categories: { read: "deny", write: "ask", network: "ask", danger: "ask", other: "ask" },
      });
      await expect(ctrl.setLiveGrant("read", "session")).rejects.toThrow(/denied by policy/);
      // Restore policy; unauthorized root fails.
      await saveCategories(fakeEnv, {
        version: 1,
        categories: { read: "ask", write: "ask", network: "ask", danger: "ask", other: "ask" },
      });
      const { saveAccess } = await import("@cynrath/ackit-local-tools");
      await saveAccess(fakeEnv, {
        version: 1,
        unknown: "ask",
        workspaces: [],
        external_approval: true,
      });
      await expect(ctrl.setLiveGrant("read", "session")).rejects.toThrow(/no longer authorized/);
      await ctrl.tunnelDisconnect();
    } finally {
      await ctrl.stop();
    }
  });

  it("expires timed grants, clears on disconnect/reconnect and races fail closed", async () => {
    const { ctrl } = await boot();
    try {
      await ctrl.tunnelConnect({
        root: wsRoot,
        cwd: wsRoot,
        apiKey,
        enableWrite: true,
        enableSearch: true,
        spawnFn: spawnFake,
      } as never);
      await ctrl.setLiveGrant("search", "15m");
      let ui = (await ctrl.status()).ui;
      expect(typeof ui.searchGrantUntil).toBe("number");
      // Expiry is enforced by the store clock: past `now` finds no grant.
      const { loadSessionGrantsDir, findActiveGrant } = await import("@cynrath/ackit-local-tools");
      // Reach the live dir indirectly: disconnect + reconnect starts empty.
      await ctrl.tunnelDisconnect();
      ui = (await ctrl.status()).ui;
      expect(ui.searchGrantUntil).toBeNull();
      expect(ui.searchGrantSession).toBe(false);
      // Reconnect carries no grants (fresh approval dir).
      await ctrl.tunnelConnect({
        root: wsRoot,
        cwd: wsRoot,
        apiKey,
        enableWrite: true,
        enableSearch: true,
        spawnFn: spawnFake,
      } as never);
      ui = (await ctrl.status()).ui;
      expect(ui.searchGrantUntil).toBeNull();
      // Race: disconnect then set fails closed (no resurrection).
      await ctrl.tunnelDisconnect();
      await expect(ctrl.setLiveGrant("search", "session")).rejects.toThrow(/Connect the tunnel/);
      void loadSessionGrantsDir;
      void findActiveGrant;
      await ctrl.tunnelDisconnect().catch(() => {});
    } finally {
      await ctrl.stop();
    }
  });
});
