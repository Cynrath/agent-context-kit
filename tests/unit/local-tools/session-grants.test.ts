import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalCore } from "../../../packages/local-tools/src/index.js";
import {
  addSessionGrant,
  categoryForAction,
  clearSessionGrants,
  findActiveGrant,
  grantEligibleAction,
  loadSessionGrants,
} from "../../../packages/local-tools/src/policy/session-grants.js";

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

describe("canonical session grants (TASK-0149)", () => {
  let dir = "";
  let fakeAppData = "";
  let scratchBase = "";

  beforeEach(async () => {
    scratchBase = scratchRoot();
    await mkdir(scratchBase, { recursive: true });
    dir = await mkdtemp(path.join(scratchBase, "ackit-session-grants-"));
    fakeAppData = await mkdtemp(path.join(scratchBase, "ackit-sg-appdata-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    await rm(fakeAppData, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  function envFor(root: string, approval: string, extra: Record<string, string> = {}) {
    return {
      ...process.env,
      ACKIT_LOCAL_ROOT: root,
      ACKIT_LOCAL_STATE_DIR: path.join(root, ".ackit-test-state"),
      ACKIT_LOCAL_MANAGED: "1",
      ACKIT_LOCAL_TUNNEL_SESSION: "1",
      ACKIT_LOCAL_APPROVAL_DIR: approval,
      APPDATA: fakeAppData,
      LOCALAPPDATA: fakeAppData,
      ...extra,
    } as NodeJS.ProcessEnv;
  }

  async function openManaged(extra: Record<string, string> = {}) {
    const { saveAccess } = await import("../../../packages/local-tools/src/policy/settings.js");
    const approval = path.join(
      dir,
      `approval-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    await mkdir(approval, { recursive: true });
    await writeFile(path.join(approval, "active"), "ok");
    const env = envFor(dir, approval, extra);
    await saveAccess(env, {
      version: 1,
      unknown: "ask",
      workspaces: [dir],
      external_approval: true,
    });
    const core = await LocalCore.open(env);
    const file = path.join(dir, "doc.txt");
    await writeFile(file, "fictional");
    return { core, env, file, approval };
  }

  it("maps actions to canonical categories without widening", () => {
    expect(categoryForAction("READ FILE")).toBe("read");
    expect(categoryForAction("LIST DIRECTORY")).toBe("read");
    expect(categoryForAction("WRITE FILE")).toBe("file-write");
    expect(categoryForAction("DOCUMENT WRITE")).toBe("doc-write");
    expect(categoryForAction("SEARCH")).toBe("search");
    expect(categoryForAction("MOVE FILE")).toBeNull();
    expect(categoryForAction("CREATE DIRECTORY")).toBeNull();
    expect(categoryForAction("ACKIT READ")).toBeNull();
    expect(categoryForAction("RUN COMMAND")).toBeNull();
    expect(grantEligibleAction("READ FILE")).toBe(true);
    expect(grantEligibleAction("WRITE FILE")).toBe(true);
    expect(grantEligibleAction("DOCUMENT WRITE")).toBe(true);
    expect(grantEligibleAction("SEARCH")).toBe(true);
    expect(grantEligibleAction("MOVE FILE")).toBe(false);
    expect(grantEligibleAction("ACKIT READ")).toBe(false);
  });

  it("modal session choice survives a fresh core/env copy via the store", async () => {
    const { core, env, file, approval } = await openManaged({
      ACKIT_LOCAL_ENABLE_WRITE: "1",
    });
    const consent = vi.spyOn(core, "consent").mockResolvedValue("session");
    await expect(core.authorize("WRITE FILE", file, "fixture")).resolves.toBeUndefined();
    expect(consent.mock.calls[0]?.[4]).toContain("session");
    consent.mockRestore();
    // Fresh core from a fresh env copy (simulates managed-documents scopedEnv):
    // the store-backed grant must still apply with no popup.
    const freshEnv = { ...env };
    delete (freshEnv as Record<string, unknown>)["ACKIT_LOCAL_AUTO_READ_SESSION"];
    const fresh = await LocalCore.open(freshEnv);
    const store = await loadSessionGrants(freshEnv);
    expect(findActiveGrant(store, fresh.root, "file-write")).toBeDefined();
    const consent2 = vi.spyOn(fresh, "consent").mockResolvedValue("deny");
    await expect(fresh.authorize("WRITE FILE", file, "fixture")).resolves.toBeUndefined();
    expect(consent2).not.toHaveBeenCalled();
    consent2.mockRestore();
    expect(approval).toContain("approval-");
  });

  it("read grant never authorizes write/search/command", async () => {
    const { core, env, file } = await openManaged();
    await addSessionGrant(env, core.root, "read", "session");
    const noPopup = vi.spyOn(core, "consent").mockResolvedValue("deny");
    await expect(core.authorize("READ FILE", file, "fixture")).resolves.toBeUndefined();
    expect(noPopup).not.toHaveBeenCalled();
    noPopup.mockRestore();
    // Write/search still prompt (mocked deny) — no widening.
    for (const action of ["WRITE FILE", "DOCUMENT WRITE", "SEARCH"] as const) {
      const prompt = vi.spyOn(core, "consent").mockResolvedValue("deny");
      await expect(core.authorize(action, file, "fixture")).rejects.toThrow();
      expect(prompt).toHaveBeenCalledTimes(1);
      prompt.mockRestore();
    }
    // Command path stays deny/once-only (not grant-covered).
    const cmd = vi.spyOn(core, "consent").mockResolvedValue("deny");
    await expect(core.authorize("ACKIT SESSION", core.root, "x")).rejects.toThrow();
    expect(cmd).toHaveBeenCalledTimes(1);
    cmd.mockRestore();
  });

  it("timed grants expire, search never covers write, and move/delete stay grant-free", async () => {
    const { core, env, file } = await openManaged({
      ACKIT_LOCAL_ENABLE_WRITE: "1",
      ACKIT_LOCAL_ENABLE_SEARCH: "1",
    });
    const far = Date.now() + 60_000;
    await addSessionGrant(env, core.root, "search", "timed", far);
    // Search covered without popup.
    const quiet = vi.spyOn(core, "consent").mockResolvedValue("deny");
    await expect(core.authorize("SEARCH", core.root, "fixture")).resolves.toBeUndefined();
    expect(quiet).not.toHaveBeenCalled();
    quiet.mockRestore();
    // The same search grant never authorizes a write (mocked deny proves a prompt).
    const prompt = vi.spyOn(core, "consent").mockResolvedValue("deny");
    await expect(core.authorize("WRITE FILE", file, "fixture")).rejects.toThrow();
    expect(prompt).toHaveBeenCalledTimes(1);
    prompt.mockRestore();
    // Expiry is enforced by the store clock: past `now` finds no grant.
    const store = await loadSessionGrants(env);
    expect(findActiveGrant(store, core.root, "search", far + 1)).toBeUndefined();
    expect(findActiveGrant(store, core.root, "search", far - 1000)).toBeDefined();
    // Move/create-directory never offer session grants (deny/once only).
    for (const action of ["MOVE FILE", "CREATE DIRECTORY"] as const) {
      const c = vi.spyOn(core, "consent").mockResolvedValue("deny");
      await expect(core.authorize(action, file, "fixture")).rejects.toThrow();
      expect(c.mock.calls[0]?.[4]).toEqual(["deny", "once"]);
      c.mockRestore();
    }
  });

  it("grants are root- and connection-isolated; a fresh approval dir starts empty", async () => {
    const { core, env, file } = await openManaged();
    await addSessionGrant(env, core.root, "read", "session");
    const store = await loadSessionGrants(env);
    // Another canonical root shares nothing.
    expect(findActiveGrant(store, `${core.root}-other`, "read")).toBeUndefined();
    // A fresh approval dir (reconnect) carries no grants.
    const freshApproval = await mkdtemp(path.join(scratchBase, "ackit-sg-fresh-"));
    await writeFile(path.join(freshApproval, "active"), "ok");
    const freshEnv = { ...env, ACKIT_LOCAL_APPROVAL_DIR: freshApproval } as NodeJS.ProcessEnv;
    const freshStore = await loadSessionGrants(freshEnv);
    expect(freshStore.grants).toHaveLength(0);
    const freshCore = await LocalCore.open(freshEnv);
    const probe = vi.spyOn(freshCore, "consent").mockResolvedValue("deny");
    await expect(freshCore.authorize("READ FILE", file, "fixture")).rejects.toThrow();
    expect(probe).toHaveBeenCalledTimes(1);
    probe.mockRestore();
    await rm(freshApproval, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("bridge persistence: one modal file-write grant covers 6 create/edit/re-read cycles across fresh cores", async () => {
    const { hash } = await import("../../../packages/local-tools/src/index.js");
    const { core, env, approval } = await (async () => {
      const { saveAccess } = await import("../../../packages/local-tools/src/policy/settings.js");
      const ap = path.join(dir, `approval-bridge-${Date.now()}`);
      await mkdir(ap, { recursive: true });
      await writeFile(path.join(ap, "active"), "ok");
      const e = envFor(dir, ap, {
        ACKIT_LOCAL_ENABLE_WRITE: "1",
        ACKIT_LOCAL_ENABLE_SEARCH: "1",
      });
      await saveAccess(e, {
        version: 1,
        unknown: "ask",
        workspaces: [dir],
        external_approval: true,
      });
      return { core: await LocalCore.open(e), env: e, approval: ap };
    })();
    // First create pops once (mocked session); every later call opens a
    // FRESH core from a FRESH env copy (bridge semantics) and must not pop.
    const firstConsent = vi.spyOn(core, "consent").mockResolvedValue("session");
    const rel0 = "bridge-0.txt";
    await expect(core.writeText(rel0, "v0", null)).resolves.toBeDefined();
    expect(firstConsent).toHaveBeenCalledTimes(1);
    firstConsent.mockRestore();
    for (let i = 1; i < 6; i++) {
      const freshEnv = { ...env };
      const fresh = await LocalCore.open(freshEnv);
      const probe = vi.spyOn(fresh, "consent").mockResolvedValue("deny");
      await expect(fresh.writeText(`bridge-${i}.txt`, `v${i}`, null)).resolves.toBeDefined();
      expect(probe).not.toHaveBeenCalled();
      probe.mockRestore();
      expect(approval).toContain("approval-");
    }
    // Edit + re-read all six through more fresh cores, still no popups.
    for (let i = 0; i < 6; i++) {
      const freshEnv = { ...env };
      const fresh = await LocalCore.open(freshEnv);
      const probe = vi.spyOn(fresh, "consent").mockResolvedValue("deny");
      const rel = `bridge-${i}.txt`;
      const abs = path.join(dir, rel);
      const before = hash(await (await import("node:fs/promises")).readFile(abs));
      await expect(fresh.writeText(rel, `v${i}-edited`, before)).resolves.toBeDefined();
      await expect(fresh.readText(abs)).resolves.toContain(`v${i}-edited`);
      expect(probe).not.toHaveBeenCalled();
      probe.mockRestore();
    }
  });

  it("revoke clears the live grant immediately; corrupt store fails closed", async () => {
    const { core, env, file } = await openManaged();
    await addSessionGrant(env, core.root, "read", "session");
    const quiet = vi.spyOn(core, "consent").mockResolvedValue("deny");
    await expect(core.authorize("READ FILE", file, "fixture")).resolves.toBeUndefined();
    expect(quiet).not.toHaveBeenCalled();
    quiet.mockRestore();
    const cleared = await clearSessionGrants(env, { root: core.root, category: "read" });
    expect(cleared).toBe(1);
    const prompt = vi.spyOn(core, "consent").mockResolvedValue("deny");
    await expect(core.authorize("READ FILE", file, "fixture")).rejects.toThrow();
    expect(prompt).toHaveBeenCalledTimes(1);
    prompt.mockRestore();
    // Corrupt the store file: next check must fail closed, never empty-pass.
    const { SESSION_GRANTS_FILE } = await import(
      "../../../packages/local-tools/src/policy/session-grants.js"
    );
    const approval = env["ACKIT_LOCAL_APPROVAL_DIR"] as string;
    await writeFile(path.join(approval, SESSION_GRANTS_FILE), "{corrupt");
    const boom = vi.spyOn(core, "consent").mockResolvedValue("deny");
    await expect(core.authorize("READ FILE", file, "fixture")).rejects.toThrow();
    boom.mockRestore();
  });
});
