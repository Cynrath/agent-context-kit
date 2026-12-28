import { EventEmitter } from "node:events";
import { realpathSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { launch } from "../../../packages/desktop/src/lifecycle.js";
import { createWebPanel } from "../../../packages/desktop/src/web-panel.js";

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

describe("connection-independent permission policy ops (TASK-0152)", () => {
  let dir = "";
  let stateDir = "";
  let ltStateDir = "";
  let wsRoot = "";
  let wsOther = "";
  let fakeAppData = "";
  let base = "";

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ackit-ppops-"));
    stateDir = path.join(dir, "state");
    ltStateDir = path.join(dir, "lt-state");
    base = scratchBase();
    await mkdir(base, { recursive: true }).catch(() => {});
    wsRoot = realpathSync(await mkdtemp(path.join(base, "ackit-ppops-ws-")));
    wsOther = realpathSync(await mkdtemp(path.join(base, "ackit-ppops-ws2-")));
    fakeAppData = await mkdtemp(path.join(base, "ackit-ppops-appdata-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(
      () => {},
    );
    await rm(wsRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(
      () => {},
    );
    await rm(wsOther, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(
      () => {},
    );
    await rm(fakeAppData, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(
      () => {},
    );
  });

  async function boot() {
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
      ACKIT_LOCAL_STATE_DIR: ltStateDir,
    };
    const { saveAccess } = await import("@cynrath/ackit-local-tools");
    await saveAccess(fakeEnv, {
      version: 1,
      unknown: "ask",
      workspaces: [wsRoot, wsOther],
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

  function fullPolicy() {
    const now = Date.now();
    return {
      version: 1,
      global: {
        read: { decision: "ask" },
        "file-write": {
          decision: "allow",
          duration: "1h",
          grantedAt: now,
          expiresAt: now + 3600_000,
        },
        "doc-write": { decision: "ask" },
        search: { decision: "deny" },
      },
      overrides: {},
    };
  }

  it("reads migrated defaults while disconnected and applies a full document", async () => {
    const { ctrl } = await boot();
    try {
      const got = await ctrl.getPermissionPolicy();
      expect(got.connected).toBe(false);
      expect(got.liveRoot).toBeNull();
      expect(got.policy.global.read).toEqual({ decision: "ask" });
      const applied = await ctrl.applyPermissionPolicy(fullPolicy(), got.policy);
      expect(applied).toEqual({ activated: 0, failed: 0 });
      const again = await ctrl.getPermissionPolicy();
      expect(again.policy.global["file-write"]).toMatchObject({
        decision: "allow",
        duration: "1h",
      });
      expect(again.policy.global.search).toEqual({ decision: "deny" });
    } finally {
      await ctrl.stop();
    }
  });

  it("rejects stale expected documents, unauthorized roots and bad shapes", async () => {
    const { ctrl } = await boot();
    try {
      const base = (await ctrl.getPermissionPolicy()).policy;
      await ctrl.applyPermissionPolicy(fullPolicy(), base);
      const tampered = {
        ...fullPolicy(),
        global: { ...fullPolicy().global, read: { decision: "deny" } },
      };
      await expect(ctrl.applyPermissionPolicy(tampered, base)).rejects.toThrow(/changed elsewhere/);
      const other = {
        ...fullPolicy(),
        overrides: { "/nope/not-a-root": { read: { decision: "deny" } } },
      };
      const fresh = (await ctrl.getPermissionPolicy()).policy;
      await expect(ctrl.applyPermissionPolicy(other, fresh)).rejects.toThrow(
        /Unauthorized workspace scope/,
      );
      await expect(
        ctrl.applyPermissionPolicy({ version: 1, global: {}, overrides: {} }, fresh),
      ).rejects.toThrow(/INVALID_ARGUMENT/);
      // Rejected writes persisted nothing.
      const after = await ctrl.getPermissionPolicy();
      expect(after.policy.global.read).toEqual({ decision: "ask" });
      expect(after.policy.overrides).toEqual({});
    } finally {
      await ctrl.stop();
    }
  });

  it("activates an armed one-time session on connect without re-confirmation", async () => {
    const { ctrl } = await boot();
    try {
      const now = Date.now();
      const armed = {
        version: 1,
        global: {
          read: { decision: "ask" },
          "file-write": {
            decision: "allow",
            duration: "session",
            grantedAt: now,
            awaitingSession: true,
          },
          "doc-write": { decision: "ask" },
          search: { decision: "ask" },
        },
        overrides: {},
      };
      const base = (await ctrl.getPermissionPolicy()).policy;
      const applied = await ctrl.applyPermissionPolicy(armed, base);
      expect(applied.activated).toBe(0);
      await ctrl.tunnelConnect({
        root: wsRoot,
        cwd: wsRoot,
        apiKey,
        spawnFn: spawnFake,
      } as never);
      const ui = (await ctrl.status()).ui as Record<string, unknown>;
      expect(ui["fileGrantSession"]).toBe(true);
      expect(ui["readGrantSession"]).toBe(false);
      const after = await ctrl.getPermissionPolicy();
      expect(after.policy.global["file-write"]).toMatchObject({
        decision: "allow",
        duration: "session",
        awaitingSession: false,
      });
      const uiAgain = (await ctrl.status()).ui as Record<string, unknown>;
      expect(uiAgain["fileGrantSession"]).toBe(true);
      await ctrl.tunnelDisconnect();
    } finally {
      await ctrl.stop();
    }
  });

  it("fails closed on a corrupt policy file and recovers through set", async () => {
    const { ctrl } = await boot();
    try {
      await ctrl.getPermissionPolicy();
      await writeFile(path.join(ltStateDir, "permission-policy.json"), "{corrupt");
      await expect(ctrl.getPermissionPolicy()).rejects.toThrow();
      // Recovery: a valid full document overwrites the corrupt file.
      const recovered = await ctrl.applyPermissionPolicy(fullPolicy(), {
        version: 1,
        global: {
          read: { decision: "ask" },
          "file-write": { decision: "ask" },
          "doc-write": { decision: "ask" },
          search: { decision: "ask" },
        },
        overrides: {},
      });
      expect(recovered.activated).toBe(0);
      const after = await ctrl.getPermissionPolicy();
      expect(after.policy.global["file-write"]).toMatchObject({ decision: "allow" });
    } finally {
      await ctrl.stop();
    }
  });

  it("serves the permission UI and applies policy through the real loopback panel", async () => {
    const { ctrl } = await boot();
    try {
      const panel = await createWebPanel({
        snapshot: async () => ({ running: true }),
        action: async (input: Record<string, unknown>) => {
          if (input["op"] === "get-permission-policy") {
            return { ok: true, ...(await ctrl.getPermissionPolicy()) };
          }
          if (input["op"] === "set-permission-policy") {
            return {
              ok: true,
              ...(await ctrl.applyPermissionPolicy(input["policy"], input["expected"])),
            };
          }
          throw new Error("Unknown local action");
        },
        report: () => {},
      });
      try {
        // Served page is the new single-authority layout.
        const home = await fetch(panel.origin);
        expect(home.status).toBe(200);
        const html = await home.text();
        expect(html).toContain('id="policy-rows"');
        expect(html).toContain('id="ov-permissions"');
        expect(html).not.toContain('id="read-grant"');
        expect(html).not.toContain('id="enable-write"');
        // Authed loopback session, mirroring the boundary contract.
        const launchUrl = new URL(panel.issueUrl("permissions"));
        const ticket = launchUrl.hash.slice(1).split(":")[0];
        const authed = await fetch(`${panel.origin}/api/session`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: panel.origin },
          body: JSON.stringify({ ticket }),
        });
        expect(authed.status).toBe(200);
        const auth = {
          Authorization: `Bearer ${((await authed.json()) as { session: string }).session}`,
        };
        const post = (body: unknown) =>
          fetch(`${panel.origin}/api/action`, {
            method: "POST",
            headers: { ...auth, Origin: panel.origin, "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
        const before = (await (await post({ op: "get-permission-policy" })).json()) as {
          policy: unknown;
        };
        const next = JSON.parse(JSON.stringify(fullPolicy()));
        const applied = await post({
          op: "set-permission-policy",
          policy: next,
          expected: before.policy,
        });
        expect(applied.status).toBe(200);
        expect(((await applied.json()) as { activated: number }).activated).toBe(0);
        const after = (await (await post({ op: "get-permission-policy" })).json()) as {
          policy: unknown;
        };
        expect(after.policy).toEqual(next);
        // Stale expected is refused with an actionable error, nothing stored.
        const stale = await post({
          op: "set-permission-policy",
          policy: next,
          expected: before.policy,
        });
        expect(stale.status).not.toBe(200);
      } finally {
        await panel.close();
      }
    } finally {
      await ctrl.stop();
    }
  });

  it("drops per-root overrides when the workspace is removed", async () => {
    const { ctrl } = await boot();
    try {
      const base = (await ctrl.getPermissionPolicy()).policy;
      const now = Date.now();
      const withOverride = {
        version: 1,
        global: {
          read: { decision: "ask" },
          "file-write": { decision: "ask" },
          "doc-write": { decision: "ask" },
          search: { decision: "ask" },
        },
        overrides: {
          [wsOther]: {
            "file-write": {
              decision: "allow",
              duration: "1h",
              grantedAt: now,
              expiresAt: now + 3600_000,
            },
          },
        },
      };
      await ctrl.applyPermissionPolicy(withOverride, base);
      const { applySettingsResult } = await import("../../../packages/desktop/src/settings-ui.js");
      const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
      const p = await desktopPaths(stateDir);
      const problems = await applySettingsResult(
        p,
        {
          ...process.env,
          ACKIT_LOCAL_STATE_DIR: ltStateDir,
          APPDATA: fakeAppData,
          LOCALAPPDATA: fakeAppData,
        },
        {
          action: "save",
          workspaces: [wsRoot],
          expectedWorkspaces: [wsRoot, wsOther],
        } as never,
        { decide: async () => {} },
      );
      expect(problems).toEqual([]);
      const after = await ctrl.getPermissionPolicy();
      expect(after.policy.overrides).toEqual({});
    } finally {
      await ctrl.stop();
    }
  });
});
