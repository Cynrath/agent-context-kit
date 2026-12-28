import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalCore, PolicyFault } from "../../../packages/local-tools/src/index.js";
import {
  activateArmedSessionPolicies,
  defaultPermissionPolicy,
  effectiveAllows,
  loadPermissionPolicy,
  migratePermissionPolicy,
  normalizePermissionPolicy,
  type PermissionPolicy,
  resolveEffectiveCategory,
  savePermissionPolicy,
} from "../../../packages/local-tools/src/policy/permission-policy.js";
import { addSessionGrantDir } from "../../../packages/local-tools/src/policy/session-grants.js";
import { saveAccess } from "../../../packages/local-tools/src/policy/settings.js";

function scratchRoot(): string {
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

describe("connection-independent permission policy (TASK-0152)", () => {
  let dir = "";
  let stateDir = "";
  let fakeAppData = "";
  let scratchBase = "";

  beforeEach(async () => {
    scratchBase = scratchRoot();
    await mkdir(scratchBase, { recursive: true });
    dir = await mkdtemp(path.join(scratchBase, "ackit-permpolicy-"));
    stateDir = path.join(dir, ".ackit-test-state");
    await mkdir(stateDir, { recursive: true });
    fakeAppData = await mkdtemp(path.join(scratchBase, "ackit-pp-appdata-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    await rm(fakeAppData, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  function envFor(
    root: string,
    approval: string | null,
    extra: Record<string, string | undefined> = {},
  ): NodeJS.ProcessEnv {
    const base = {
      ...process.env,
      ACKIT_LOCAL_ROOT: root,
      ACKIT_LOCAL_STATE_DIR: path.join(root, ".ackit-test-state"),
      ACKIT_LOCAL_MANAGED: "1",
      ACKIT_LOCAL_TUNNEL_SESSION: "1",
      APPDATA: fakeAppData,
      LOCALAPPDATA: fakeAppData,
      ...extra,
    } as NodeJS.ProcessEnv;
    if (approval === null) delete base["ACKIT_LOCAL_APPROVAL_DIR"];
    else base["ACKIT_LOCAL_APPROVAL_DIR"] = approval;
    // No connect-time capability flags: policy must stand on its own.
    delete base["ACKIT_LOCAL_ENABLE_WRITE"];
    delete base["ACKIT_LOCAL_ENABLE_SEARCH"];
    delete base["LOCAL_MCP_ENABLE_WRITE"];
    delete base["LOCAL_MCP_ENABLE_SEARCH"];
    return base;
  }

  async function managedApproval(): Promise<string> {
    const approval = path.join(
      dir,
      `approval-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    await mkdir(approval, { recursive: true });
    await writeFile(path.join(approval, "active"), "ok");
    return approval;
  }

  async function openManaged(
    approval: string,
    extra: Record<string, string | undefined> = {},
  ): Promise<{ core: Awaited<ReturnType<typeof LocalCore.open>>; env: NodeJS.ProcessEnv }> {
    const env = envFor(dir, approval, extra);
    await saveAccess(env, {
      version: 1,
      unknown: "ask",
      workspaces: [dir],
      external_approval: true,
    });
    const core = await LocalCore.open(env);
    return { core, env };
  }

  function timedEntry(grantedAt: number, expiresAt: number) {
    return { decision: "allow" as const, duration: "1h" as const, grantedAt, expiresAt };
  }

  it("starts absent, migrates to all-ask idempotently, never rewrites present files", async () => {
    const env = envFor(dir, null);
    expect(await loadPermissionPolicy(env)).toBeNull();
    expect(await migratePermissionPolicy(env)).toEqual({ created: true });
    const created = (await loadPermissionPolicy(env)) as PermissionPolicy;
    expect(created).toEqual(defaultPermissionPolicy());
    expect(await migratePermissionPolicy(env)).toEqual({ created: false });
  });

  it("fails closed on corrupt files without overwriting them", async () => {
    const env = envFor(dir, null);
    await writeFile(path.join(stateDir, "permission-policy.json"), "{nope");
    await expect(loadPermissionPolicy(env)).rejects.toBeInstanceOf(PolicyFault);
    await expect(migratePermissionPolicy(env)).rejects.toBeInstanceOf(PolicyFault);
  });

  it("validates shapes: durations bound, roots absolute, no parallel unknowns", async () => {
    const now = Date.now();
    const base = defaultPermissionPolicy();
    // allow without duration is not a policy.
    expect(() =>
      normalizePermissionPolicy({
        ...base,
        global: { ...base.global, read: { decision: "allow", grantedAt: now } },
      }),
    ).toThrow();
    // ask/deny carry no duration payload.
    expect(() =>
      normalizePermissionPolicy({
        ...base,
        global: { ...base.global, read: { decision: "ask", duration: "1h" } },
      }),
    ).toThrow();
    // Timed window must be positive and within the 24h bound.
    expect(() =>
      normalizePermissionPolicy({
        ...base,
        global: { ...base.global, read: { ...timedEntry(now, now + 25 * 3600_000) } },
      }),
    ).toThrow();
    expect(() =>
      normalizePermissionPolicy({
        ...base,
        global: { ...base.global, read: { ...timedEntry(now, now - 1) } },
      }),
    ).toThrow();
    // Override roots must be absolute; unknown categories rejected.
    expect(() =>
      normalizePermissionPolicy({ ...base, overrides: { "relative/path": {} } }),
    ).toThrow();
    expect(() =>
      normalizePermissionPolicy({
        ...base,
        overrides: { [dir]: { execute: { decision: "deny" } } },
      }),
    ).toThrow();
    // Round-trip of a fully populated policy.
    const full: PermissionPolicy = {
      version: 1,
      global: {
        read: { decision: "allow", duration: "persistent", grantedAt: now },
        "file-write": { decision: "ask" },
        "doc-write": { decision: "deny" },
        search: { ...timedEntry(now, now + 3600_000) },
      },
      overrides: {
        [dir]: {
          search: { decision: "allow", duration: "session", grantedAt: now, awaitingSession: true },
        },
      },
    };
    expect(normalizePermissionPolicy(JSON.parse(JSON.stringify(full)))).toEqual(full);
    expect(Object.keys(full.overrides)).toHaveLength(1);
  });

  it("resolves override over global, expiry over grant, session as pending", () => {
    const now = Date.now();
    const policy: PermissionPolicy = {
      version: 1,
      global: {
        read: { decision: "allow", duration: "persistent", grantedAt: now },
        "file-write": { decision: "ask" },
        "doc-write": { decision: "deny" },
        search: { ...timedEntry(now, now + 3600_000) },
      },
      overrides: {
        [dir]: {
          search: { ...timedEntry(now - 7200_000, now - 3600_000) },
          read: { decision: "deny" },
        },
      },
    };
    // Override wins: expired timed search (falls back to ask downstream),
    // explicit deny on read despite the persistent global allow.
    expect(resolveEffectiveCategory(policy, dir, "search", now).effective).toBe("expired");
    expect(resolveEffectiveCategory(policy, dir, "read", now)).toEqual({ effective: "deny" });
    // Untouched root keeps the global entries.
    expect(resolveEffectiveCategory(policy, "/other", "read", now)).toEqual({
      effective: "allow",
      kind: "persistent",
    });
    // Session entries are never directly effective (activation owns them).
    const armed: PermissionPolicy = {
      version: 1,
      global: {
        read: { decision: "allow", duration: "session", grantedAt: now, awaitingSession: true },
        "file-write": { decision: "ask" },
        "doc-write": { decision: "ask" },
        search: { decision: "ask" },
      },
      overrides: {},
    };
    expect(resolveEffectiveCategory(armed, dir, "read", now).effective).toBe("pending-session");
    expect(effectiveAllows({ effective: "allow", kind: "timed" })).toBe(true);
    expect(effectiveAllows({ effective: "pending-session" })).toBe(false);
    expect(effectiveAllows({ effective: "expired" })).toBe(false);
  });

  it("activates one armed session per connect and disarms it", async () => {
    const approval = await managedApproval();
    const env = envFor(dir, approval);
    await saveAccess(env, {
      version: 1,
      unknown: "ask",
      workspaces: [dir],
      external_approval: true,
    });
    const now = Date.now();
    await savePermissionPolicy(env, {
      version: 1,
      global: {
        read: { decision: "allow", duration: "session", grantedAt: now, awaitingSession: true },
        "file-write": { decision: "ask" },
        "doc-write": { decision: "ask" },
        search: { decision: "ask" },
      },
      overrides: {},
    });
    const first = await activateArmedSessionPolicies(env, dir);
    expect(first).toEqual({ activated: 1, failed: 0 });
    const reloaded = (await loadPermissionPolicy(env)) as PermissionPolicy;
    expect(reloaded.global["read"]).toEqual({
      decision: "allow",
      duration: "session",
      grantedAt: now,
      awaitingSession: false,
    });
    // One approval arms one session: a second connect derives nothing new.
    const second = await activateArmedSessionPolicies(env, dir);
    expect(second).toEqual({ activated: 0, failed: 0 });
  });

  it("activation skips unauthorized roots and absent files", async () => {
    const approval = await managedApproval();
    const env = envFor(dir, approval);
    expect(await activateArmedSessionPolicies(env, dir)).toEqual({ activated: 0, failed: 0 });
    await saveAccess(env, {
      version: 1,
      unknown: "ask",
      workspaces: [dir],
      external_approval: true,
    });
    await savePermissionPolicy(env, {
      version: 1,
      global: {
        read: {
          decision: "allow",
          duration: "session",
          grantedAt: Date.now(),
          awaitingSession: true,
        },
        "file-write": { decision: "ask" },
        "doc-write": { decision: "ask" },
        search: { decision: "ask" },
      },
      overrides: {},
    });
    expect(await activateArmedSessionPolicies(env, "/elsewhere")).toEqual({
      activated: 0,
      failed: 0,
    });
  });

  it("timed policy allow authorizes without popup or connect-time flags", async () => {
    const approval = await managedApproval();
    const { core, env } = await openManaged(approval);
    const now = Date.now();
    await savePermissionPolicy(env, {
      version: 1,
      global: {
        read: { decision: "ask" },
        "file-write": { ...timedEntry(now, now + 3600_000) },
        "doc-write": { decision: "ask" },
        search: { decision: "ask" },
      },
      overrides: {},
    });
    const file = path.join(dir, "note.txt");
    await writeFile(file, "fictional");
    const consent = vi.spyOn(core, "consent").mockResolvedValue("deny");
    // Twice: the grant stays valid across consecutive calls in the session.
    await expect(core.authorize("WRITE FILE", file, "fixture")).resolves.toBeUndefined();
    await expect(core.authorize("WRITE FILE", file, "fixture")).resolves.toBeUndefined();
    expect(consent).not.toHaveBeenCalled();
    consent.mockRestore();
  });

  it("explicit policy deny beats a live transient grant", async () => {
    const approval = await managedApproval();
    const { core, env } = await openManaged(approval, { ACKIT_LOCAL_ENABLE_WRITE: "1" });
    await addSessionGrantDir(approval, dir, "file-write", "session");
    await savePermissionPolicy(env, {
      version: 1,
      global: {
        read: { decision: "ask" },
        "file-write": { decision: "deny" },
        "doc-write": { decision: "ask" },
        search: { decision: "ask" },
      },
      overrides: {},
    });
    const file = path.join(dir, "note.txt");
    await writeFile(file, "fictional");
    const consent = vi.spyOn(core, "consent").mockResolvedValue("deny");
    await expect(core.authorize("WRITE FILE", file, "fixture")).rejects.toThrow(/APPROVAL_DENIED/);
    expect(consent).not.toHaveBeenCalled();
    consent.mockRestore();
  });

  it("expired timed policy falls through to the popup", async () => {
    const approval = await managedApproval();
    const { core, env } = await openManaged(approval);
    const now = Date.now();
    await savePermissionPolicy(env, {
      version: 1,
      global: {
        read: { decision: "ask" },
        "file-write": { ...timedEntry(now - 7200_000, now - 3600_000) },
        "doc-write": { decision: "ask" },
        search: { decision: "ask" },
      },
      overrides: {},
    });
    const file = path.join(dir, "note.txt");
    await writeFile(file, "fictional");
    const consent = vi.spyOn(core, "consent").mockResolvedValue("deny");
    await expect(core.authorize("WRITE FILE", file, "fixture")).rejects.toThrow(/APPROVAL_DENIED/);
    expect(consent).toHaveBeenCalledTimes(1);
    consent.mockRestore();
  });

  it("per-root overrides never leak across roots", async () => {
    const approval = await managedApproval();
    const rootB = await mkdtemp(path.join(scratchBase, "ackit-pp-rootB-"));
    try {
      const env = envFor(dir, approval);
      await saveAccess(env, {
        version: 1,
        unknown: "ask",
        workspaces: [dir, rootB],
        external_approval: true,
      });
      const now = Date.now();
      await savePermissionPolicy(env, {
        version: 1,
        global: {
          read: { decision: "ask" },
          "file-write": { decision: "ask" },
          "doc-write": { decision: "ask" },
          search: { decision: "ask" },
        },
        overrides: { [rootB]: { "file-write": { ...timedEntry(now, now + 3600_000) } } },
      });
      const coreB = await LocalCore.open({ ...env, ACKIT_LOCAL_ROOT: rootB });
      const fileB = path.join(rootB, "b.txt");
      await writeFile(fileB, "fictional");
      const quiet = vi.spyOn(coreB, "consent").mockResolvedValue("deny");
      await expect(coreB.authorize("WRITE FILE", fileB, "fixture")).resolves.toBeUndefined();
      expect(quiet).not.toHaveBeenCalled();
      quiet.mockRestore();
      // Root A keeps the global ask: the popup path is taken there.
      const coreA = await LocalCore.open({ ...env, ACKIT_LOCAL_ROOT: dir });
      const fileA = path.join(dir, "a.txt");
      await writeFile(fileA, "fictional");
      const loud = vi.spyOn(coreA, "consent").mockResolvedValue("deny");
      await expect(coreA.authorize("WRITE FILE", fileA, "fixture")).rejects.toThrow(
        /APPROVAL_DENIED/,
      );
      expect(loud).toHaveBeenCalledTimes(1);
      loud.mockRestore();
    } finally {
      await rm(rootB, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("a pending session preference never authorizes until activation", async () => {
    const approval = await managedApproval();
    const { core, env } = await openManaged(approval);
    const now = Date.now();
    await savePermissionPolicy(env, {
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
    });
    const file = path.join(dir, "note.txt");
    await writeFile(file, "fictional");
    const before = vi.spyOn(core, "consent").mockResolvedValue("deny");
    await expect(core.authorize("WRITE FILE", file, "fixture")).rejects.toThrow(/APPROVAL_DENIED/);
    expect(before).toHaveBeenCalledTimes(1);
    before.mockRestore();
    // Activating (as a connect would) makes the same call pass silently.
    expect(await activateArmedSessionPolicies(env, dir)).toEqual({ activated: 1, failed: 0 });
    const after = vi.spyOn(core, "consent").mockResolvedValue("deny");
    await expect(core.authorize("WRITE FILE", file, "fixture")).resolves.toBeUndefined();
    expect(after).not.toHaveBeenCalled();
    after.mockRestore();
  });

  it("corrupt policy fails closed without prompting", async () => {
    const approval = await managedApproval();
    const { core } = await openManaged(approval);
    await writeFile(path.join(stateDir, "permission-policy.json"), "{corrupt");
    const file = path.join(dir, "note.txt");
    await writeFile(file, "fictional");
    const consent = vi.spyOn(core, "consent").mockResolvedValue("deny");
    await expect(core.authorize("READ FILE", file, "fixture")).rejects.toThrow();
    expect(consent).not.toHaveBeenCalled();
    consent.mockRestore();
  });

  it("persistent allow survives a fresh core (restart-proof preference)", async () => {
    const approval = await managedApproval();
    const env = envFor(dir, approval);
    await saveAccess(env, {
      version: 1,
      unknown: "ask",
      workspaces: [dir],
      external_approval: true,
    });
    const now = Date.now();
    await savePermissionPolicy(env, {
      version: 1,
      global: {
        read: { decision: "allow", duration: "persistent", grantedAt: now },
        "file-write": { decision: "ask" },
        "doc-write": { decision: "ask" },
        search: { decision: "ask" },
      },
      overrides: {},
    });
    const file = path.join(dir, "note.txt");
    await writeFile(file, "fictional");
    for (let round = 0; round < 2; round += 1) {
      const core = await LocalCore.open(env);
      const consent = vi.spyOn(core, "consent").mockResolvedValue("deny");
      await expect(core.authorize("READ FILE", file, "fixture")).resolves.toBeUndefined();
      expect(consent).not.toHaveBeenCalled();
      consent.mockRestore();
    }
  });

  it("MCP file writes cannot reach the policy file outside the root", async () => {
    const outside = await mkdtemp(path.join(scratchBase, "ackit-pp-state-"));
    try {
      const approval = await managedApproval();
      const env = envFor(dir, approval, {
        ACKIT_LOCAL_STATE_DIR: outside,
        ACKIT_LOCAL_ENABLE_WRITE: "1",
      });
      await saveAccess(env, {
        version: 1,
        unknown: "ask",
        workspaces: [dir],
        external_approval: true,
      });
      const core = await LocalCore.open(env);
      const policyPath = path.join(outside, "permission-policy.json");
      await expect(core.writeText(policyPath, "{}", null)).rejects.toThrow();
    } finally {
      await rm(outside, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
