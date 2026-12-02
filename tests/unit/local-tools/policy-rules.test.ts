import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type Env,
  LocalCore,
  PolicyFault,
  stateBase,
} from "../../../packages/local-tools/src/index.js";
import { authorizeCommand } from "../../../packages/local-tools/src/policy/commands.js";
import {
  addExactRule,
  loadRules,
  saveAccess,
  withRuleLock,
} from "../../../packages/local-tools/src/policy/settings.js";

function envFor(
  root: string,
  extra: Record<string, string | undefined> = {},
  fakeAppData?: string,
): NodeJS.ProcessEnv {
  const base = {
    ...process.env,
    ACKIT_LOCAL_ROOT: root,
    ACKIT_LOCAL_ENABLE_WRITE: "1",
    ACKIT_LOCAL_STATE_DIR: path.join(root, ".ackit-test-state"),
    ...extra,
  } as NodeJS.ProcessEnv;
  if (fakeAppData !== undefined) {
    base["APPDATA"] = fakeAppData;
    base["LOCALAPPDATA"] = fakeAppData;
  }
  delete base["ACKIT_LOCAL_MANAGED"];
  delete base["ACKIT_LOCAL_APPROVAL_DIR"];
  delete base["LOCAL_MCP_MANAGED"];
  delete base["LOCAL_MCP_APPROVAL_DIR"];
  return base;
}

describe("ackit command rule persistence (exact argv grants)", () => {
  let dir = "";
  let fakeAppData = "";
  let scratchBase = "";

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

  beforeEach(async () => {
    scratchBase = scratchRoot();
    await mkdir(scratchBase, { recursive: true });
    dir = await mkdtemp(path.join(scratchBase, "ackit-cmd-rules-"));
    await mkdir(path.join(dir, ".ackit-test-state"), { recursive: true });
    fakeAppData = await mkdtemp(path.join(scratchBase, "ackit-cmd-appdata-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(fakeAppData, { recursive: true, force: true });
  });

  async function openCore() {
    const env = envFor(dir, {}, fakeAppData);
    await saveAccess(env, {
      version: 1,
      unknown: "ask",
      workspaces: [dir],
      external_approval: true,
    });
    const core = await LocalCore.open(env);
    return { core, env };
  }

  it("persists an allow rule on always and reuses it without prompting", async () => {
    const { core, env } = await openCore();
    const consent = vi.spyOn(core, "consent").mockResolvedValue("always");
    try {
      const first = await authorizeCommand(core, { command: ["node", "--version"], cwd: "." });
      expect(first.argv.length).toBe(2);
      expect(first.argv[0]?.toLowerCase()).toContain("node");
      const rules = await loadRules(env);
      expect(rules).toHaveLength(1);
      expect(rules[0]?.decision).toBe("allow");
      expect(rules[0]?.pattern).toBe("node --version");
      // The persisted allow rule authorizes the exact argv without prompting.
      consent.mockResolvedValue("deny");
      const second = await authorizeCommand(core, { command: ["node", "--version"], cwd: "." });
      expect(second.argv).toEqual(first.argv);
      expect(consent).toHaveBeenCalledTimes(1);
    } finally {
      consent.mockRestore();
    }
  });

  it("persists an ask rule on ask and re-prompts once-only next time", async () => {
    const { core, env } = await openCore();
    const consent = vi.spyOn(core, "consent").mockResolvedValue("ask");
    try {
      await authorizeCommand(core, { command: ["node", "--version"], cwd: "." });
      const rules = await loadRules(env);
      expect(rules).toHaveLength(1);
      expect(rules[0]?.decision).toBe("ask");
      // A stored ask rule narrows the next consent to deny/once only.
      consent.mockResolvedValue("once");
      await authorizeCommand(core, { command: ["node", "--version"], cwd: "." });
      expect(consent).toHaveBeenCalledTimes(2);
      expect(consent.mock.calls[1]?.[4]).toEqual(["deny", "once"]);
    } finally {
      consent.mockRestore();
    }
  });

  it("denies without persisting on deny, and persists deny on block", async () => {
    const { core, env } = await openCore();
    const consent = vi.spyOn(core, "consent").mockResolvedValue("deny");
    try {
      await expect(
        authorizeCommand(core, { command: ["node", "--version"], cwd: "." }),
      ).rejects.toThrow("APPROVAL_DENIED");
      expect(await loadRules(env)).toHaveLength(0);
      consent.mockResolvedValue("block");
      await expect(
        authorizeCommand(core, { command: ["node", "--version"], cwd: "." }),
      ).rejects.toThrow();
      const rules = await loadRules(env);
      expect(rules).toHaveLength(1);
      expect(rules[0]?.decision).toBe("deny");
      // The explicit deny rule wins over any later consent.
      consent.mockResolvedValue("once");
      await expect(
        authorizeCommand(core, { command: ["node", "--version"], cwd: "." }),
      ).rejects.toThrow();
    } finally {
      consent.mockRestore();
    }
  });

  it("requires its own consent for a sibling argv (no silent widening)", async () => {
    const { core, env } = await openCore();
    const consent = vi.spyOn(core, "consent").mockResolvedValue("always");
    try {
      await authorizeCommand(core, { command: ["node", "--version"], cwd: "." });
      // A sibling argv under the same program is a different exact rule: the
      // first grant does not cover it, so it prompts again and persists its
      // own rule instead of widening the existing one.
      await authorizeCommand(core, { command: ["node", "--help"], cwd: "." });
      expect(consent).toHaveBeenCalledTimes(2);
      const rules = await loadRules(env);
      expect(rules).toHaveLength(2);
    } finally {
      consent.mockRestore();
    }
  });
});

describe("withRuleLock ownership and stale recovery", () => {
  let dir = "";
  let fakeAppData = "";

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

  beforeEach(async () => {
    const base = scratchRoot();
    await mkdir(base, { recursive: true });
    dir = await mkdtemp(path.join(base, "ackit-rule-lock-"));
    await mkdir(path.join(dir, ".ackit-test-state"), { recursive: true });
    fakeAppData = await mkdtemp(path.join(base, "ackit-lock-appdata-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(fakeAppData, { recursive: true, force: true });
  });

  function lockEnv(): Env {
    return envFor(dir, {}, fakeAppData);
  }

  function lockPath(env: Env): string {
    return path.join(stateBase(env), "command-rules.lock");
  }

  it("refuses while a live owner holds the lock and preserves it", async () => {
    const env = lockEnv();
    const live = `${process.pid}:live-holder`;
    await writeFile(lockPath(env), live, { mode: 0o600 });
    await expect(withRuleLock(env, async () => "ran")).rejects.toBeInstanceOf(PolicyFault);
    // The loser's finally must not delete the live holder's lock.
    expect(await readFile(lockPath(env), "utf8")).toBe(live);
  });

  it("reclaims a dead owner's lock and clears it afterwards", async () => {
    const env = lockEnv();
    // 2^30 is far above any real PID on supported platforms.
    await writeFile(lockPath(env), "1073741824:stale-holder", { mode: 0o600 });
    await expect(withRuleLock(env, async () => "recovered")).resolves.toBe("recovered");
    await expect(readFile(lockPath(env), "utf8")).rejects.toThrow();
  });

  it("fails closed on unparseable lock content without deleting it", async () => {
    const env = lockEnv();
    await writeFile(lockPath(env), "not-a-pid", { mode: 0o600 });
    await expect(withRuleLock(env, async () => "ran")).rejects.toBeInstanceOf(PolicyFault);
    expect(await readFile(lockPath(env), "utf8")).toBe("not-a-pid");
  });

  it("only removes the lock it created", async () => {
    const env = lockEnv();
    await withRuleLock(env, async () => {
      const current = path.join(stateBase(env), "command-rules.lock");
      await writeFile(current, "foreign");
    });
    expect(await readFile(lockPath(env), "utf8")).toBe("foreign");
  });

  it("serializes exact-rule adds: the second identical add is denied", async () => {
    const env = lockEnv();
    await addExactRule(env, ["node", "--version"], "allow");
    await expect(addExactRule(env, ["node", "--version"], "allow")).rejects.toBeInstanceOf(
      PolicyFault,
    );
    expect(await loadRules(env)).toHaveLength(1);
  });
});
