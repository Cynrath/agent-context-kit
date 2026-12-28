import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  applySettingsResult,
  connectStoredProfile,
  type SettingsResult,
  settingsSnapshot,
} from "../../../packages/desktop/src/settings-ui.js";
import {
  loadLegacyWorkspaceState,
  loadWorkspaceCwd,
  resolveRecentCwds,
  resolveStartDirectory,
  saveWorkspaceCwd,
} from "../../../packages/desktop/src/workspace-prefs.js";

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

describe("ackit desktop workspace and permission settings", () => {
  let dir = "";
  let stateDir = "";
  let fakeAppData = "";
  let localEnv: NodeJS.ProcessEnv;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(scratchRoot(), "ackit-ws-"));
    stateDir = path.join(dir, "state");
    await mkdir(stateDir, { recursive: true });
    fakeAppData = await mkdtemp(path.join(scratchRoot(), "ackit-ws-appdata-"));
    localEnv = {
      ...process.env,
      ACKIT_LOCAL_STATE_DIR: path.join(dir, "local-tools"),
      APPDATA: fakeAppData,
      LOCALAPPDATA: fakeAppData,
    };
  });

  afterEach(async () => {
    // Retry-tolerant cleanup (convention in lifecycle/controller tests):
    // settings/autostart async work can still flush files after a test
    // ends, and Windows rm then fails ENOTEMPTY without retries.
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

  it("remembers valid working-directory choices without granting revoked roots", async () => {
    const first = await authorizeRoot("recent-first");
    const second = await authorizeRoot("recent-second");
    const access = {
      version: 1 as const,
      unknown: "ask" as const,
      workspaces: [first, second],
      external_approval: true,
    };
    await saveWorkspaceCwd(stateDir, localEnv, access, first);
    await saveWorkspaceCwd(stateDir, localEnv, access, second);
    await saveWorkspaceCwd(stateDir, localEnv, access, first);
    expect(await resolveRecentCwds(stateDir, localEnv, access)).toEqual([first, second]);
    const revoked = { ...access, workspaces: [second] };
    expect(await resolveRecentCwds(stateDir, localEnv, revoked)).toEqual([second]);
    await saveWorkspaceCwd(stateDir, localEnv, revoked, null);
    expect(loadWorkspaceCwd(stateDir)).toBeNull();
    expect(await resolveRecentCwds(stateDir, localEnv, revoked)).toEqual([second]);
  });

  it("carries workspaces, unknown decision, categories and default cwd in the snapshot", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { saveAccess } = await import("@cynrath/ackit-local-tools");
    const ws1 = await authorizeRoot("ws1");
    const ws2 = await authorizeRoot("ws2");
    const cwd = path.join(ws1, "proj");
    await mkdir(cwd, { recursive: true });
    await saveAccess(localEnv, {
      version: 1,
      unknown: "ask",
      workspaces: [ws1, ws2],
      external_approval: true,
    });
    const ok = await applySettingsResult(
      desktopPaths(stateDir),
      localEnv,
      { ...(await baseSave()), defaultCwd: cwd },
      { decide: async () => {} },
    );
    expect(ok).toEqual([]);
    const snap = await settingsSnapshot(desktopPaths(stateDir), localEnv, {
      initialTab: "settings",
      pending: async () => [],
    });
    expect(new Set(snap.workspaces)).toEqual(new Set([ws1, ws2]));
    expect(snap.unknownDecision).toBe("ask");
    expect(snap.externalApproval).toBe(true);
    expect(snap.categories["danger"]).toBe("deny");
    expect(snap.defaultCwd).toBe(cwd);
    expect(snap.defaultCwdValid).toBe(true);
    expect(snap.defaultCwd).not.toContain("..");
  });

  it("persists a full workspace set, unknown decision and categories atomically", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { loadAccess, loadCategories } = await import("@cynrath/ackit-local-tools");
    const ws1 = await authorizeRoot("ws1");
    const ws2 = await authorizeRoot("ws2");
    const paths = desktopPaths(stateDir);
    const problems = await applySettingsResult(
      paths,
      localEnv,
      {
        ...(await baseSave()),
        workspaces: [ws1, ws2],
        unknownDecision: "deny",
        externalApproval: false,
        categories: { read: "allow", write: "ask", network: "deny", danger: "deny", other: "ask" },
        newRootsConfirmed: true,
      },
      { decide: async () => {} },
    );
    expect(problems).toEqual([]);
    const access = await loadAccess(localEnv);
    expect(new Set(access.workspaces)).toEqual(new Set([ws1, ws2]));
    expect(access.unknown).toBe("deny");
    expect(access.external_approval).toBe(false);
    expect((await loadCategories(localEnv)).categories["read"]).toBe("allow");
  });

  it("rejects relative, missing, file and out-of-policy paths without writing", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { loadAccess } = await import("@cynrath/ackit-local-tools");
    const ws1 = await authorizeRoot("ws1");
    const paths = desktopPaths(stateDir);
    const file = path.join(dir, "note.txt");
    await writeFile(file, "x");
    for (const bad of ["relative/path", path.join(dir, "missing"), file]) {
      const problems = await applySettingsResult(
        paths,
        localEnv,
        { ...(await baseSave()), workspaces: [ws1, bad], newRootsConfirmed: true },
        { decide: async () => {} },
      );
      expect(problems.join("\n")).toMatch(/workspaces/i);
    }
    expect((await loadAccess(localEnv)).workspaces).toEqual([]);
    const badDecision = await applySettingsResult(
      paths,
      localEnv,
      { ...(await baseSave()), unknownDecision: "sometimes" },
      { decide: async () => {} },
    );
    expect(badDecision.join("\n")).toMatch(/workspaces/i);
    const badCategories = await applySettingsResult(
      paths,
      localEnv,
      { ...(await baseSave()), categories: { read: "sometimes" } },
      { decide: async () => {} },
    );
    expect(badCategories.join("\n")).toMatch(/categories/i);
  });

  it("rejects stale and unconfirmed root patches without overwriting unrelated rules", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { loadAccess, loadRules, saveAccess, saveRules } = await import(
      "@cynrath/ackit-local-tools"
    );
    const first = await authorizeRoot("first");
    const second = await authorizeRoot("second");
    const rule = { id: "a".repeat(32), pattern: "git status", decision: "deny", enabled: true };
    await saveRules(localEnv, [rule]);
    await saveAccess(localEnv, {
      version: 1,
      unknown: "deny",
      workspaces: [first],
      external_approval: true,
    });
    const paths = desktopPaths(stateDir);
    const options = { decide: async () => {} };
    const stale = await applySettingsResult(
      paths,
      localEnv,
      { action: "save", workspaces: [], expectedWorkspaces: [] },
      options,
    );
    expect(stale.join(" ")).toMatch(/changed/i);
    const denied = await applySettingsResult(
      paths,
      localEnv,
      { action: "save", workspaces: [first, second], expectedWorkspaces: [first], rules: [] },
      options,
    );
    expect(denied.join(" ")).toMatch(/confirm/i);
    expect(await loadRules(localEnv)).toEqual([rule]);
    const saved = await applySettingsResult(
      paths,
      localEnv,
      {
        action: "save",
        workspaces: [first, second],
        expectedWorkspaces: [first],
        newRootsConfirmed: true,
      },
      options,
    );
    expect(saved).toEqual([]);
    expect((await loadAccess(localEnv)).workspaces).toEqual([first, second]);
    expect((await loadAccess(localEnv)).unknown).toBe("deny");
    expect(await loadRules(localEnv)).toEqual([rule]);
  });

  it("requires explicit confirmation for new roots and allows silent revoke", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { loadAccess } = await import("@cynrath/ackit-local-tools");
    const ws1 = await authorizeRoot("ws1");
    const ws2 = await authorizeRoot("ws2");
    const paths = desktopPaths(stateDir);
    const seed = await applySettingsResult(
      paths,
      localEnv,
      { ...(await baseSave()), workspaces: [ws1], newRootsConfirmed: true },
      { decide: async () => {} },
    );
    expect(seed).toEqual([]);
    const unconfirmed = await applySettingsResult(
      paths,
      localEnv,
      { ...(await baseSave()), workspaces: [ws1, ws2] },
      { decide: async () => {} },
    );
    expect(unconfirmed.join("\n")).toMatch(/confirm/i);
    expect((await loadAccess(localEnv)).workspaces).toEqual([ws1]);
    const confirmed = await applySettingsResult(
      paths,
      localEnv,
      { ...(await baseSave()), workspaces: [ws1, ws2], newRootsConfirmed: true },
      { decide: async () => {} },
    );
    expect(confirmed).toEqual([]);
    // Revoking (narrowing) never needs confirmation.
    const revoked = await applySettingsResult(
      paths,
      localEnv,
      { ...(await baseSave()), workspaces: [ws1] },
      { decide: async () => {} },
    );
    expect(revoked).toEqual([]);
    expect((await loadAccess(localEnv)).workspaces).toEqual([ws1]);
  });

  it("rejects a default cwd outside authorized roots and flags stale defaults", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const ws1 = await authorizeRoot("ws1");
    const outside = await authorizeRoot("outside");
    const inside = path.join(ws1, "proj");
    await mkdir(inside, { recursive: true });
    const paths = desktopPaths(stateDir);
    const seed = await applySettingsResult(
      paths,
      localEnv,
      { ...(await baseSave()), workspaces: [ws1], newRootsConfirmed: true },
      { decide: async () => {} },
    );
    expect(seed).toEqual([]);
    const denied = await applySettingsResult(
      paths,
      localEnv,
      { ...(await baseSave()), defaultCwd: outside },
      { decide: async () => {} },
    );
    expect(denied.join("\n")).toMatch(/default cwd/i);
    expect(loadWorkspaceCwd(stateDir)).toBeNull();
    const ok = await applySettingsResult(
      paths,
      localEnv,
      { ...(await baseSave()), defaultCwd: inside },
      { decide: async () => {} },
    );
    expect(ok).toEqual([]);
    expect(loadWorkspaceCwd(stateDir)).toBe(inside);
    // Revoking the root that holds the default invalidates it in the snapshot.
    const revoked = await applySettingsResult(
      paths,
      localEnv,
      { ...(await baseSave()), workspaces: [] },
      { decide: async () => {} },
    );
    expect(revoked).toEqual([]);
    const snap = await settingsSnapshot(desktopPaths(stateDir), localEnv, {
      initialTab: "settings",
      pending: async () => [],
    });
    expect(snap.defaultCwdValid).toBe(false);
  });

  it("survives a resident restart: fresh paths re-read the same workspace state from disk", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const ws1 = await authorizeRoot("ws1");
    const cwd = path.join(ws1, "proj");
    await mkdir(cwd, { recursive: true });
    const seed = await applySettingsResult(
      desktopPaths(stateDir),
      localEnv,
      {
        ...(await baseSave()),
        workspaces: [ws1],
        unknownDecision: "deny",
        externalApproval: false,
        categories: { read: "allow", write: "ask", network: "deny", danger: "deny", other: "ask" },
        defaultCwd: cwd,
        newRootsConfirmed: true,
      },
      { decide: async () => {} },
    );
    expect(seed).toEqual([]);
    // Simulate a resident restart: a brand-new paths object over the same
    // state dir. The snapshot re-reads every store from disk (no cache).
    const rebooted = desktopPaths(stateDir);
    const snap = await settingsSnapshot(rebooted, localEnv, {
      initialTab: "permissions",
      pending: async () => [],
    });
    expect(new Set(snap.workspaces)).toEqual(new Set([ws1]));
    expect(snap.unknownDecision).toBe("deny");
    expect(snap.externalApproval).toBe(false);
    expect(snap.categories["network"]).toBe("deny");
    expect(snap.defaultCwd).toBe(cwd);
    expect(snap.defaultCwdValid).toBe(true);
    expect(loadWorkspaceCwd(stateDir)).toBe(cwd);
  });

  it("fails closed at enforcement after a root is revoked", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { LocalCore, loadAccess, permission, PolicyFault, resolveCwd } = await import(
      "@cynrath/ackit-local-tools"
    );
    const ws1 = await authorizeRoot("ws1");
    const seed = await applySettingsResult(
      desktopPaths(stateDir),
      localEnv,
      {
        ...(await baseSave()),
        workspaces: [ws1],
        unknownDecision: "deny",
        newRootsConfirmed: true,
      },
      { decide: async () => {} },
    );
    expect(seed).toEqual([]);
    const coreEnv = {
      ...localEnv,
      ACKIT_LOCAL_ROOT: ws1,
      ACKIT_LOCAL_ENABLE_WRITE: "1",
    } as NodeJS.ProcessEnv;
    delete coreEnv["ACKIT_LOCAL_MANAGED"];
    delete coreEnv["ACKIT_LOCAL_APPROVAL_DIR"];
    const core = await LocalCore.open(coreEnv);
    const loc = await resolveCwd(core, ws1, await loadAccess(localEnv));
    expect(loc.external).toBe(false);
    const revoked = await applySettingsResult(
      desktopPaths(stateDir),
      localEnv,
      { ...(await baseSave()), workspaces: [] },
      { decide: async () => {} },
    );
    expect(revoked).toEqual([]);
    await expect(resolveCwd(core, ws1, await loadAccess(localEnv))).rejects.toBeInstanceOf(
      PolicyFault,
    );
    expect((await permission(localEnv, ["git", "status"])).decision).toBe("deny");
  });

  it("routes panel-applied command rules to the same store managed MCP reads", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { loadRules, permission } = await import("@cynrath/ackit-local-tools");
    const paths = desktopPaths(stateDir);
    const denied = await applySettingsResult(
      paths,
      localEnv,
      {
        ...(await baseSave()),
        rules: [{ id: "a".repeat(32), pattern: "git status", decision: "deny", enabled: true }],
      },
      { decide: async () => {} },
    );
    expect(denied).toEqual([]);
    expect(await loadRules(localEnv)).toHaveLength(1);
    expect((await permission(localEnv, ["git", "status"])).decision).toBe("deny");
    const allowed = await applySettingsResult(
      paths,
      localEnv,
      {
        ...(await baseSave()),
        rules: [{ id: "a".repeat(32), pattern: "git status", decision: "allow", enabled: true }],
      },
      { decide: async () => {} },
    );
    expect(allowed).toEqual([]);
    expect((await permission(localEnv, ["git", "status"])).decision).toBe("allow");
  });

  it("treats the first added root as the start directory", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const ws1 = await authorizeRoot("start-first");
    const added = await applySettingsResult(
      paths,
      localEnv,
      {
        ...(await baseSave()),
        workspaces: [ws1],
        expectedWorkspaces: [],
        newRootsConfirmed: true,
      },
      { decide: async () => {} },
    );
    expect(added).toEqual([]);
    const snap = await settingsSnapshot(paths, localEnv, {
      initialTab: "settings",
      pending: async () => [],
    });
    expect(snap.workspaces).toEqual([ws1]);
    expect(snap.startDir).toBe(ws1);
    expect(snap.startDirValid).toBe(true);
    expect(await resolveStartDirectory(localEnv, snap.workspaces)).toEqual({
      dir: ws1,
      valid: true,
    });
  });

  it("reorders the start directory without sorting or duplicating", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { loadAccess } = await import("@cynrath/ackit-local-tools");
    const paths = desktopPaths(stateDir);
    const a = await authorizeRoot("order-a");
    const b = await authorizeRoot("order-b");
    const c = await authorizeRoot("order-c");
    const seed = await applySettingsResult(
      paths,
      localEnv,
      {
        ...(await baseSave()),
        workspaces: [a, b, c],
        expectedWorkspaces: [],
        newRootsConfirmed: true,
      },
      { decide: async () => {} },
    );
    expect(seed).toEqual([]);
    // Move the middle root to the front: user order wins, no sorting.
    const moved = await applySettingsResult(
      paths,
      localEnv,
      {
        ...(await baseSave()),
        workspaces: [b, a, c],
        expectedWorkspaces: [a, b, c],
      },
      { decide: async () => {} },
    );
    expect(moved).toEqual([]);
    expect((await loadAccess(localEnv)).workspaces).toEqual([b, a, c]);
    const snap = await settingsSnapshot(paths, localEnv, {
      initialTab: "settings",
      pending: async () => [],
    });
    expect(snap.workspaces).toEqual([b, a, c]);
    expect(snap.startDir).toBe(b);
    expect(snap.startDirValid).toBe(true);
  });

  it("collapses duplicate roots while preserving first-occurrence order", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { loadAccess } = await import("@cynrath/ackit-local-tools");
    const paths = desktopPaths(stateDir);
    const ws1 = await authorizeRoot("dup-one");
    const ws2 = await authorizeRoot("dup-two");
    const saved = await applySettingsResult(
      paths,
      localEnv,
      {
        ...(await baseSave()),
        workspaces: [ws1, ws2, ws1],
        expectedWorkspaces: [],
        newRootsConfirmed: true,
      },
      { decide: async () => {} },
    );
    expect(saved).toEqual([]);
    expect((await loadAccess(localEnv)).workspaces).toEqual([ws1, ws2]);
    const snap = await settingsSnapshot(paths, localEnv, {
      initialTab: "settings",
      pending: async () => [],
    });
    expect(snap.startDir).toBe(ws1);
    expect(snap.startDirValid).toBe(true);
  });

  it("falls back to the next valid root after the first is removed", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const ws1 = await authorizeRoot("rm-first");
    const ws2 = await authorizeRoot("rm-second");
    const seed = await applySettingsResult(
      paths,
      localEnv,
      {
        ...(await baseSave()),
        workspaces: [ws1, ws2],
        expectedWorkspaces: [],
        newRootsConfirmed: true,
      },
      { decide: async () => {} },
    );
    expect(seed).toEqual([]);
    // Revoking (narrowing) never needs confirmation.
    const removed = await applySettingsResult(
      paths,
      localEnv,
      { ...(await baseSave()), workspaces: [ws2] },
      { decide: async () => {} },
    );
    expect(removed).toEqual([]);
    const snap = await settingsSnapshot(paths, localEnv, {
      initialTab: "settings",
      pending: async () => [],
    });
    expect(snap.workspaces).toEqual([ws2]);
    expect(snap.startDir).toBe(ws2);
    expect(snap.startDirValid).toBe(true);
  });

  it("blocks connect on an empty workspace list with no home/system fallback", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { saveAccess } = await import("@cynrath/ackit-local-tools");
    const paths = desktopPaths(stateDir);
    const ws1 = await authorizeRoot("empty-ws");
    const cwd = path.join(ws1, "proj");
    await mkdir(cwd, { recursive: true });
    await saveAccess(localEnv, {
      version: 1,
      unknown: "ask",
      workspaces: [ws1],
      external_approval: true,
    });
    const { saveTunnelProfile } = await import("../../../packages/desktop/src/tunnel-profile.js");
    const { loadAccess } = await import("@cynrath/ackit-local-tools");
    await saveTunnelProfile(stateDir, localEnv, await loadAccess(localEnv), {
      profile: "local-readonly",
      root: ws1,
      cwd,
    });
    const revoked = await applySettingsResult(
      paths,
      localEnv,
      { ...(await baseSave()), workspaces: [] },
      { decide: async () => {} },
    );
    expect(revoked).toEqual([]);
    const snap = await settingsSnapshot(paths, localEnv, {
      initialTab: "settings",
      pending: async () => [],
    });
    expect(snap.workspaces).toEqual([]);
    expect(snap.startDir).toBeNull();
    expect(snap.startDirValid).toBe(false);
    const calls: unknown[] = [];
    await expect(
      connectStoredProfile({
        stateDir,
        env: localEnv,
        connect: async (opts) => void calls.push(opts),
      }),
    ).rejects.toThrow(/authorized workspace/);
    expect(calls).toEqual([]);
  });

  it("shows an invalid first root without silently widening", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { saveAccess } = await import("@cynrath/ackit-local-tools");
    const paths = desktopPaths(stateDir);
    const missing = path.join(dir, "gone-root");
    await saveAccess(localEnv, {
      version: 1,
      unknown: "ask",
      workspaces: [missing],
      external_approval: true,
    });
    const snap = await settingsSnapshot(paths, localEnv, {
      initialTab: "settings",
      pending: async () => [],
    });
    // The invalid entry stays visible in the stored list; the single
    // default never falls back to home or system roots.
    expect(snap.workspaces).toEqual([missing]);
    expect(snap.startDir).toBeNull();
    expect(snap.startDirValid).toBe(false);
  });

  it("fails closed and invalidates the tunnel profile when the active root is removed", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { LocalCore, loadAccess, permission, PolicyFault, resolveCwd } = await import(
      "@cynrath/ackit-local-tools"
    );
    const paths = desktopPaths(stateDir);
    const ws1 = await authorizeRoot("active-root");
    const seed = await applySettingsResult(
      paths,
      localEnv,
      {
        ...(await baseSave()),
        workspaces: [ws1],
        expectedWorkspaces: [],
        unknownDecision: "deny",
        newRootsConfirmed: true,
        tunnelProfile: { profile: "local-readonly", root: ws1, cwd: ws1 },
      },
      { decide: async () => {} },
    );
    expect(seed).toEqual([]);
    let snap = await settingsSnapshot(paths, localEnv, {
      initialTab: "settings",
      pending: async () => [],
    });
    expect(snap.tunnelProfileValid).toBe(true);
    expect(snap.startDir).toBe(ws1);
    const coreEnv = {
      ...localEnv,
      ACKIT_LOCAL_ROOT: ws1,
      ACKIT_LOCAL_ENABLE_WRITE: "1",
    } as NodeJS.ProcessEnv;
    delete coreEnv["ACKIT_LOCAL_MANAGED"];
    delete coreEnv["ACKIT_LOCAL_APPROVAL_DIR"];
    const core = await LocalCore.open(coreEnv);
    const loc = await resolveCwd(core, ws1, await loadAccess(localEnv));
    expect(loc.external).toBe(false);
    const revoked = await applySettingsResult(
      paths,
      localEnv,
      { ...(await baseSave()), workspaces: [] },
      { decide: async () => {} },
    );
    expect(revoked).toEqual([]);
    snap = await settingsSnapshot(paths, localEnv, {
      initialTab: "settings",
      pending: async () => [],
    });
    expect(snap.startDir).toBeNull();
    expect(snap.startDirValid).toBe(false);
    expect(snap.tunnelProfile?.profile).toBe("local-readonly");
    expect(snap.tunnelProfileValid).toBe(false);
    await expect(resolveCwd(core, ws1, await loadAccess(localEnv))).rejects.toBeInstanceOf(
      PolicyFault,
    );
    expect((await permission(localEnv, ["git", "status"])).decision).toBe("deny");
  });

  it("rejects a stale reorder patch without touching the stored order", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { loadAccess } = await import("@cynrath/ackit-local-tools");
    const paths = desktopPaths(stateDir);
    const first = await authorizeRoot("stale-first");
    const second = await authorizeRoot("stale-second");
    const seed = await applySettingsResult(
      paths,
      localEnv,
      {
        ...(await baseSave()),
        workspaces: [first, second],
        expectedWorkspaces: [],
        newRootsConfirmed: true,
      },
      { decide: async () => {} },
    );
    expect(seed).toEqual([]);
    const stale = await applySettingsResult(
      paths,
      localEnv,
      { action: "save", workspaces: [second, first], expectedWorkspaces: [second] },
      { decide: async () => {} },
    );
    expect(stale.join(" ")).toMatch(/changed/i);
    expect((await loadAccess(localEnv)).workspaces).toEqual([first, second]);
  });

  it("migrates legacy defaultCwd read-only: never auto-adds a subdir root, user order wins", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { saveAccess } = await import("@cynrath/ackit-local-tools");
    const paths = desktopPaths(stateDir);
    const ws1 = await authorizeRoot("legacy-one");
    const ws2 = await authorizeRoot("legacy-two");
    const subdir = path.join(ws1, "proj");
    await mkdir(subdir, { recursive: true });
    // Old document shape: defaultCwd points at a sub-directory, recentCwds
    // list history. Both stay readable but must never become new roots.
    const legacy = { defaultCwd: subdir, recentCwds: [subdir, ws2] };
    await writeFile(path.join(stateDir, "workspace-prefs.json"), JSON.stringify(legacy), "utf8");
    await saveAccess(localEnv, {
      version: 1,
      unknown: "ask",
      workspaces: [ws1, ws2],
      external_approval: true,
    });
    expect(loadWorkspaceCwd(stateDir)).toBe(subdir);
    expect(loadLegacyWorkspaceState(stateDir)).toEqual(legacy);
    const snap = await settingsSnapshot(paths, localEnv, {
      initialTab: "settings",
      pending: async () => [],
    });
    // User workspace order wins; the legacy sub-directory was not promoted.
    expect(snap.workspaces).toEqual([ws1, ws2]);
    expect(snap.startDir).toBe(ws1);
    expect(snap.startDirValid).toBe(true);
  });

  it("persists ordered workspaces and the start directory across a restart", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const ws1 = await authorizeRoot("persist-one");
    const ws2 = await authorizeRoot("persist-two");
    const seed = await applySettingsResult(
      paths,
      localEnv,
      {
        ...(await baseSave()),
        workspaces: [ws2, ws1],
        expectedWorkspaces: [],
        newRootsConfirmed: true,
      },
      { decide: async () => {} },
    );
    expect(seed).toEqual([]);
    // Simulate a resident restart: fresh paths over the same state dir.
    const rebooted = desktopPaths(stateDir);
    const snap = await settingsSnapshot(rebooted, localEnv, {
      initialTab: "settings",
      pending: async () => [],
    });
    expect(snap.workspaces).toEqual([ws2, ws1]);
    expect(snap.startDir).toBe(ws2);
    expect(snap.startDirValid).toBe(true);
  });
});
