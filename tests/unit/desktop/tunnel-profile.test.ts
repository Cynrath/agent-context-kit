import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  applySettingsResult,
  type SettingsResult,
  settingsSnapshot,
} from "../../../packages/desktop/src/settings-ui.js";
import {
  loadTunnelProfile,
  saveTunnelProfile,
} from "../../../packages/desktop/src/tunnel-profile.js";

function scratchRoot(): string {
  // Policy roots reject home-nested paths by design (and on Windows the
  // AppData containment of tmpdir()), so tests use a runner-provided or
  // machine-local base outside the user profile. Never hard-code a drive;
  // override with ACKIT_TEST_SCRATCH on exotic hosts.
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

describe("ackit desktop tunnel connection profile", () => {
  let dir = "";
  let stateDir = "";
  let fakeAppData = "";
  let localEnv: NodeJS.ProcessEnv;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(scratchRoot(), "ackit-tp-"));
    stateDir = path.join(dir, "state");
    await mkdir(stateDir, { recursive: true });
    fakeAppData = await mkdtemp(path.join(scratchRoot(), "ackit-tp-appdata-"));
    localEnv = {
      ...process.env,
      ACKIT_LOCAL_STATE_DIR: path.join(dir, "local-tools"),
      APPDATA: fakeAppData,
      LOCALAPPDATA: fakeAppData,
    };
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    await rm(fakeAppData, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  async function authorizeRoot(name: string): Promise<string> {
    const root = path.join(dir, name);
    await mkdir(root, { recursive: true });
    return realpathSync(root);
  }

  async function baseSave(): Promise<Extract<SettingsResult, { action: "save" }>> {
    const { autostartStatus } = await import("../../../packages/desktop/src/autostart.js");
    return {
      action: "save",
      autostart: await autostartStatus().catch(() => false),
      autoUpdate: false,
      rules: [],
      decisions: [],
    };
  }

  it("saves and reloads a valid profile and carries it in the snapshot", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { saveAccess } = await import("@cynrath/ackit-local-tools");
    const ws1 = await authorizeRoot("ws1");
    const cwd = path.join(ws1, "proj");
    await mkdir(cwd, { recursive: true });
    await saveAccess(localEnv, {
      version: 1,
      unknown: "ask",
      workspaces: [ws1],
      external_approval: true,
    });
    const { loadAccess } = await import("@cynrath/ackit-local-tools");
    const saved = await saveTunnelProfile(stateDir, localEnv, await loadAccess(localEnv), {
      profile: "local-readonly",
      root: ws1,
      cwd,
    });
    expect(saved).toEqual({ profile: "local-readonly", root: ws1, cwd });
    expect(loadTunnelProfile(stateDir)).toEqual(saved);
    const snap = await settingsSnapshot(desktopPaths(stateDir), localEnv, {
      initialTab: "settings",
      pending: async () => [],
    });
    expect(snap.tunnelProfile).toEqual(saved);
    expect(snap.tunnelProfileValid).toBe(true);
  });

  it("persists explicit capability opt-ins and defaults old profiles to off", async () => {
    const { loadAccess, saveAccess } = await import("@cynrath/ackit-local-tools");
    const { connectStoredProfile } = await import("../../../packages/desktop/src/settings-ui.js");
    const root = await authorizeRoot("fixture");
    await saveAccess(localEnv, {
      version: 1,
      unknown: "ask",
      workspaces: [root],
      external_approval: true,
    });
    const access = await loadAccess(localEnv);
    const base = { profile: "local-readonly", root, cwd: root };
    await saveTunnelProfile(stateDir, localEnv, access, base);
    expect(loadTunnelProfile(stateDir)).toEqual(base);
    await expect(
      saveTunnelProfile(stateDir, localEnv, access, { ...base, enableWrite: "true" }),
    ).rejects.toThrow("Invalid tunnel capability");
    expect(loadTunnelProfile(stateDir)).toEqual(base);
    await saveTunnelProfile(stateDir, localEnv, access, {
      ...base,
      enableWrite: true,
      enableSearch: true,
    });
    const calls: unknown[] = [];
    await connectStoredProfile({
      stateDir,
      env: localEnv,
      connect: async (opts) => {
        calls.push(opts);
      },
    });
    expect(calls).toEqual([{ ...base, enableWrite: true, enableSearch: true }]);
    await saveTunnelProfile(stateDir, localEnv, access, base);
    expect(loadTunnelProfile(stateDir)).toEqual(base);
  });

  it("rejects invalid names, non-roots and unauthorized roots without writing", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { loadAccess, saveAccess } = await import("@cynrath/ackit-local-tools");
    const ws1 = await authorizeRoot("ws1");
    const outside = await authorizeRoot("outside");
    await saveAccess(localEnv, {
      version: 1,
      unknown: "ask",
      workspaces: [ws1],
      external_approval: true,
    });
    const access = await loadAccess(localEnv);
    for (const bad of [
      { profile: "no spaces!", root: ws1, cwd: null },
      { profile: "", root: ws1, cwd: null },
      { profile: "ok", root: path.join(dir, "missing"), cwd: null },
      { profile: "ok", root: outside, cwd: null },
      { profile: "ok", root: null, cwd: ws1 },
      { profile: "ok", root: ws1, cwd: outside },
    ]) {
      await expect(saveTunnelProfile(stateDir, localEnv, access, bad)).rejects.toThrow();
    }
    expect(loadTunnelProfile(stateDir)).toBeNull();
    const snap = await settingsSnapshot(desktopPaths(stateDir), localEnv, {
      initialTab: "settings",
      pending: async () => [],
    });
    expect(snap.tunnelProfile).toBeNull();
    expect(snap.tunnelProfileValid).toBe(true);
  });

  it("flags a revoked root as invalid and survives a restart re-read", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const ws1 = await authorizeRoot("ws1");
    const cwd = path.join(ws1, "proj");
    await mkdir(cwd, { recursive: true });
    const paths = desktopPaths(stateDir);
    const seed = await applySettingsResult(
      paths,
      localEnv,
      {
        ...(await baseSave()),
        workspaces: [ws1],
        newRootsConfirmed: true,
        tunnelProfile: { profile: "local-readonly", root: ws1, cwd },
      },
      { decide: async () => {} },
    );
    expect(seed).toEqual([]);
    const revoked = await applySettingsResult(
      paths,
      localEnv,
      { ...(await baseSave()), workspaces: [] },
      { decide: async () => {} },
    );
    expect(revoked).toEqual([]);
    // Simulate a resident restart: fresh paths over the same state dir.
    const snap = await settingsSnapshot(desktopPaths(stateDir), localEnv, {
      initialTab: "settings",
      pending: async () => [],
    });
    expect(snap.tunnelProfile?.profile).toBe("local-readonly");
    expect(snap.tunnelProfileValid).toBe(false);
  });

  it("keeps the stored profile when the field is absent and clears fields with null", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { loadAccess, saveAccess } = await import("@cynrath/ackit-local-tools");
    const ws1 = await authorizeRoot("ws1");
    await saveAccess(localEnv, {
      version: 1,
      unknown: "ask",
      workspaces: [ws1],
      external_approval: true,
    });
    const access = await loadAccess(localEnv);
    await saveTunnelProfile(stateDir, localEnv, access, {
      profile: "local-readonly",
      root: ws1,
      cwd: null,
    });
    // Absent field (older helper) keeps the stored profile.
    const kept = await applySettingsResult(
      desktopPaths(stateDir),
      localEnv,
      { ...(await baseSave()) },
      { decide: async () => {} },
    );
    expect(kept).toEqual([]);
    expect(loadTunnelProfile(stateDir)?.root).toBe(ws1);
    // Explicit nulls clear root/cwd but keep the name.
    const cleared = await applySettingsResult(
      desktopPaths(stateDir),
      localEnv,
      {
        ...(await baseSave()),
        tunnelProfile: { profile: "local-readonly", root: null, cwd: null },
      },
      { decide: async () => {} },
    );
    expect(cleared).toEqual([]);
    expect(loadTunnelProfile(stateDir)).toEqual({
      profile: "local-readonly",
      root: null,
      cwd: null,
    });
  });

  it("saves a managed tunnel ID and rejects malformed IDs", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { loadAccess, saveAccess } = await import("@cynrath/ackit-local-tools");
    const ws1 = await authorizeRoot("ws1");
    await saveAccess(localEnv, {
      version: 1,
      unknown: "ask",
      workspaces: [ws1],
      external_approval: true,
    });
    const access = await loadAccess(localEnv);
    const good = `tunnel_${"a".repeat(32)}`;
    const saved = await saveTunnelProfile(stateDir, localEnv, access, {
      profile: "local-readonly",
      root: ws1,
      cwd: null,
      tunnelId: good,
    });
    expect(saved.tunnelId).toBe(good);
    expect(loadTunnelProfile(stateDir)?.tunnelId).toBe(good);
    const snap = await settingsSnapshot(desktopPaths(stateDir), localEnv, {
      initialTab: "settings",
      pending: async () => [],
    });
    expect(snap.tunnelProfile?.tunnelId).toBe(good);
    for (const bad of ["", "tunnel_short", "sk-abc", `tunnel_${"A".repeat(32)}`, "tunnel_*-x"]) {
      await expect(
        saveTunnelProfile(stateDir, localEnv, access, {
          profile: "local-readonly",
          root: ws1,
          cwd: null,
          tunnelId: bad,
        }),
      ).rejects.toThrow("Invalid tunnel ID");
    }
    // The rejected writes never clobber the stored good ID.
    expect(loadTunnelProfile(stateDir)?.tunnelId).toBe(good);
    // Clearing back to null is explicit and allowed.
    await saveTunnelProfile(stateDir, localEnv, access, {
      profile: "local-readonly",
      root: ws1,
      cwd: null,
      tunnelId: null,
    });
    expect(loadTunnelProfile(stateDir)?.tunnelId).toBeUndefined();
  });

  it("connectStoredProfile refuses without a stored, valid, rooted profile", async () => {
    const { connectStoredProfile } = await import("../../../packages/desktop/src/settings-ui.js");
    const calls: unknown[] = [];
    const connect = async (opts: { profile: string; cwd: string; root: string }): Promise<void> => {
      void opts;
      calls.push(opts);
    };
    // Nothing stored.
    await expect(connectStoredProfile({ stateDir, env: localEnv, connect })).rejects.toThrow(
      "No tunnel profile stored",
    );
    expect(calls).toEqual([]);
    // Name-only profile (no authorized root).
    const { loadAccess, saveAccess } = await import("@cynrath/ackit-local-tools");
    const ws1 = await authorizeRoot("ws1");
    await saveAccess(localEnv, {
      version: 1,
      unknown: "ask",
      workspaces: [ws1],
      external_approval: true,
    });
    await saveTunnelProfile(stateDir, localEnv, await loadAccess(localEnv), {
      profile: "local-readonly",
      root: null,
      cwd: null,
    });
    await expect(connectStoredProfile({ stateDir, env: localEnv, connect })).rejects.toThrow(
      "no authorized root",
    );
    expect(calls).toEqual([]);
  });

  it("connectStoredProfile hands explicit validated params to the connector", async () => {
    const { connectStoredProfile } = await import("../../../packages/desktop/src/settings-ui.js");
    const { loadAccess, saveAccess } = await import("@cynrath/ackit-local-tools");
    const ws1 = await authorizeRoot("ws1");
    const cwd = path.join(ws1, "proj");
    await mkdir(cwd, { recursive: true });
    await saveAccess(localEnv, {
      version: 1,
      unknown: "ask",
      workspaces: [ws1],
      external_approval: true,
    });
    const access = await loadAccess(localEnv);
    const calls: { profile: string; cwd: string; root: string }[] = [];
    // Full profile: cwd used verbatim.
    await saveTunnelProfile(stateDir, localEnv, access, {
      profile: "team-profile",
      root: ws1,
      cwd,
    });
    const ok = await connectStoredProfile({
      stateDir,
      env: localEnv,
      connect: async (opts) => void calls.push(opts),
    });
    expect(ok).toEqual({ message: "" });
    expect(calls).toEqual([{ profile: "team-profile", cwd, root: ws1 }]);
    // Null cwd falls back to the root (explicit, never empty).
    calls.length = 0;
    await saveTunnelProfile(stateDir, localEnv, access, {
      profile: "team-profile",
      root: ws1,
      cwd: null,
    });
    await connectStoredProfile({
      stateDir,
      env: localEnv,
      connect: async (opts) => void calls.push(opts),
    });
    expect(calls).toEqual([{ profile: "team-profile", cwd: ws1, root: ws1 }]);
    // Revoking the root fails the connect before any spawn.
    calls.length = 0;
    await saveAccess(localEnv, {
      version: 1,
      unknown: "ask",
      workspaces: [],
      external_approval: true,
    });
    await expect(
      connectStoredProfile({
        stateDir,
        env: localEnv,
        connect: async (opts) => void calls.push(opts),
      }),
    ).rejects.toThrow("no longer valid");
    expect(calls).toEqual([]);
  });
});
