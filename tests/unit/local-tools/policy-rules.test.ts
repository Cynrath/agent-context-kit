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
  addPersistentReadGrant,
  addReadBlock,
  clearPersistentReadGrants,
  evaluate,
  isReadBlocked,
  loadReadConsents,
  loadRules,
  normalizeRules,
  permission,
  persistentReadGrant,
  removePersistentReadGrant,
  removeReadBlock,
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
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    await rm(fakeAppData, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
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
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    await rm(fakeAppData, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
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

describe("scoped command rules and read consents (TASK-0135)", () => {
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
    dir = await mkdtemp(path.join(scratchBase, "ackit-scoped-rules-"));
    await mkdir(path.join(dir, ".ackit-test-state"), { recursive: true });
    fakeAppData = await mkdtemp(path.join(scratchBase, "ackit-scoped-appdata-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    await rm(fakeAppData, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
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

  it("stores scoped persistent consent and reuses it without prompting", async () => {
    const { core, env } = await openCore();
    const consent = vi.spyOn(core, "consent").mockResolvedValue("always");
    try {
      const first = await authorizeCommand(core, { command: ["node", "--version"], cwd: "." });
      const rules = await loadRules(env);
      expect(rules).toHaveLength(1);
      expect(rules[0]?.decision).toBe("allow");
      expect(rules[0]?.scope).toBe("persistent");
      expect(rules[0]?.exe).toBe(first.argv[0]);
      expect(rules[0]?.cwd).toBe(first.cwd);
      expect(rules[0]?.lastUsedAt).toBeGreaterThan(0);
      // The scoped persistent grant authorizes the exact argv without prompting.
      consent.mockResolvedValue("deny");
      const second = await authorizeCommand(core, { command: ["node", "--version"], cwd: "." });
      expect(second.argv).toEqual(first.argv);
      expect(consent).toHaveBeenCalledTimes(1);
      // Outright wrong cwd never matches a scoped rule, even unprompted paths.
      const scoped = await permission(env, ["node", "--version"], {
        exe: first.argv[0] ?? "",
        cwd: path.join(first.cwd, "elsewhere"),
      });
      expect(scoped.decision).toBe("ask");
      expect(scoped.rule).toBeUndefined();
    } finally {
      consent.mockRestore();
    }
  });

  it("re-prompts outside the granted cwd (no silent widening)", async () => {
    const { core } = await openCore();
    const sub = path.join(dir, "sub");
    await mkdir(sub);
    const consent = vi.spyOn(core, "consent").mockResolvedValue("always");
    try {
      await authorizeCommand(core, { command: ["node", "--version"], cwd: "." });
      // Same argv from a directory outside the granted CWD is a different
      // consent: it prompts again instead of riding the scoped rule.
      consent.mockResolvedValue("deny");
      await expect(
        authorizeCommand(core, { command: ["node", "--version"], cwd: "sub" }),
      ).rejects.toThrow("APPROVAL_DENIED");
      expect(consent).toHaveBeenCalledTimes(2);
    } finally {
      consent.mockRestore();
    }
  });

  it("legacy rules without metadata match without context (migration-safe)", async () => {
    const { core, env } = await openCore();
    const legacy = {
      version: 1,
      rules: [
        {
          id: "a".repeat(32),
          pattern: "node --version",
          decision: "allow",
          enabled: true,
        },
      ],
    };
    await writeFile(
      path.join(dir, ".ackit-test-state", "command-rules.json"),
      JSON.stringify(legacy),
    );
    const consent = vi.spyOn(core, "consent").mockResolvedValue("deny");
    try {
      // Old files load unchanged and authorize the exact argv without prompting.
      await expect(
        authorizeCommand(core, { command: ["node", "--version"], cwd: "." }),
      ).resolves.toBeDefined();
      expect(consent).not.toHaveBeenCalled();
      const rules = await loadRules(env);
      expect(rules).toHaveLength(1);
      expect(rules[0]).toEqual(legacy.rules[0]);
    } finally {
      consent.mockRestore();
    }
  });

  it("evaluate enforces exe/cwd narrowing, expiry, and deny precedence", async () => {
    const exe = process.platform === "win32" ? "C:\\tools\\node.exe" : "/tools/node";
    const cwd = process.platform === "win32" ? "C:\\work\\repo" : "/work/repo";
    const rules = normalizeRules([
      { id: "a".repeat(32), pattern: "node --version", decision: "allow", enabled: true },
      {
        id: "b".repeat(32),
        pattern: "node --version",
        decision: "allow",
        enabled: true,
        exe,
        cwd,
        scope: "persistent",
      },
      {
        id: "c".repeat(32),
        pattern: "node --version",
        decision: "deny",
        enabled: true,
        exe,
        cwd,
        scope: "persistent",
      },
    ]);
    const tokens = ["node", "--version"];
    // No context: scoped rules never match (fail closed); the legacy rule does.
    expect(evaluate(tokens, rules)?.id).toBe("a".repeat(32));
    // Full context: deny wins among matches regardless of position.
    expect(evaluate(tokens, rules, { exe, cwd })?.decision).toBe("deny");
    // Wrong exe or cwd falls back to the legacy rule only.
    expect(evaluate(tokens, rules, { exe: "/other/node", cwd })?.id).toBe("a".repeat(32));
    expect(evaluate(tokens, rules, { exe, cwd: "/elsewhere" })?.id).toBe("a".repeat(32));
    // Expired scoped rules never match, even with full context.
    const expired = normalizeRules([
      {
        id: "d".repeat(32),
        pattern: "node --version",
        decision: "allow",
        enabled: true,
        exe,
        cwd,
        scope: "session",
        expiresAt: 1,
      },
    ]);
    expect(evaluate(tokens, expired, { exe, cwd, now: Date.now() })).toBeUndefined();
    // A future expiry matches.
    const live = normalizeRules([
      {
        id: "e".repeat(32),
        pattern: "node --version",
        decision: "allow",
        enabled: true,
        scope: "session",
        expiresAt: Date.now() + 60_000,
      },
    ]);
    expect(evaluate(tokens, live, {})?.id).toBe("e".repeat(32));
    // Disabled scoped rules never match.
    const off = normalizeRules([
      {
        id: "f".repeat(32),
        pattern: "node --version",
        decision: "allow",
        enabled: false,
        exe,
        cwd,
      },
    ]);
    expect(evaluate(tokens, off, { exe, cwd })).toBeUndefined();
  });

  it("normalizeRules accepts scoping fields and rejects malformed metadata", async () => {
    const good = normalizeRules([
      {
        id: "a".repeat(32),
        pattern: "node --version",
        decision: "allow",
        enabled: true,
        exe: process.platform === "win32" ? "C:\\tools\\node.exe" : "/tools/node",
        cwd: process.platform === "win32" ? "C:\\work" : "/work",
        scope: "persistent",
        expiresAt: Date.now() + 1000,
        lastUsedAt: 123,
      },
    ]);
    expect(good[0]?.scope).toBe("persistent");
    // Legacy shape round-trips byte-identically (migration identity).
    const legacy = [
      { id: "b".repeat(32), pattern: "node --version", decision: "ask", enabled: false },
    ];
    expect(normalizeRules(legacy)).toEqual(legacy);
    const bad = (extra: Record<string, unknown>) => () =>
      normalizeRules([
        {
          id: "c".repeat(32),
          pattern: "node --version",
          decision: "allow",
          enabled: true,
          ...extra,
        },
      ]);
    expect(bad({ exe: "relative/node" })).toThrow();
    expect(bad({ cwd: "relative/dir" })).toThrow();
    expect(bad({ scope: "forever" })).toThrow();
    expect(bad({ expiresAt: -1 })).toThrow();
    expect(bad({ unknownField: 1 })).toThrow();
  });

  it("identical scoped grants are denied; different scopes stay allowed", async () => {
    const env = envFor(dir, {}, fakeAppData);
    const sub = path.join(dir, "sub");
    await mkdir(sub);
    const exe = process.platform === "win32" ? "C:\\tools\\node.exe" : "/tools/node";
    await addExactRule(env, ["node", "--version"], "allow", { exe, cwd: dir, scope: "persistent" });
    await expect(
      addExactRule(env, ["node", "--version"], "allow", { exe, cwd: dir, scope: "persistent" }),
    ).rejects.toBeInstanceOf(PolicyFault);
    // Same pattern under a different CWD is a different grant: allowed.
    await addExactRule(env, ["node", "--version"], "allow", { exe, cwd: sub, scope: "session" });
    expect(await loadRules(env)).toHaveLength(2);
  });

  it("addExactRule rejects malformed scope metadata", async () => {
    const env = envFor(dir, {}, fakeAppData);
    await expect(addExactRule(env, ["node"], "allow", { exe: "relative" })).rejects.toThrow();
    await expect(
      addExactRule(env, ["node"], "allow", { scope: "forever" as never }),
    ).rejects.toThrow();
    expect(await loadRules(env)).toHaveLength(0);
  });

  it("read consent store round-trips persistent grants and blocks", async () => {
    const env = envFor(dir, {}, fakeAppData);
    // Absent file reads as empty defaults.
    const empty = await loadReadConsents(env);
    expect(empty).toEqual({ version: 1, persistent: [], blocked: [] });
    const first = await addPersistentReadGrant(env, dir);
    expect(first.root).toBe(dir);
    // Re-adding the same root replaces instead of duplicating (new identity).
    const replaced = await addPersistentReadGrant(env, dir);
    expect(replaced.id).not.toBe(first.id);
    expect((await loadReadConsents(env)).persistent).toHaveLength(1);
    const other = process.platform === "win32" ? "C:\\other" : "/other";
    await addPersistentReadGrant(env, other);
    const store = await loadReadConsents(env);
    expect(store.persistent).toHaveLength(2);
    expect(persistentReadGrant(store, dir)?.id).toBe(replaced.id);
    expect(persistentReadGrant(store, other)?.id).toBeDefined();
    expect(await removePersistentReadGrant(env, "0".repeat(32))).toBe(false);
    expect(await removePersistentReadGrant(env, replaced.id)).toBe(true);
    expect((await loadReadConsents(env)).persistent).toHaveLength(1);
    expect(await clearPersistentReadGrants(env)).toBe(1);
    expect((await loadReadConsents(env)).persistent).toHaveLength(0);
    // Blocks behave the same way and gate reads.
    await addReadBlock(env, dir);
    const blocked = await loadReadConsents(env);
    expect(isReadBlocked(blocked, dir)).toBe(true);
    expect(isReadBlocked(blocked, other)).toBe(false);
    expect(await removeReadBlock(env, blocked.blocked[0]?.id ?? "")).toBe(true);
    expect(isReadBlocked(await loadReadConsents(env), dir)).toBe(false);
  });

  it("read consent store rejects malformed input", async () => {
    const env = envFor(dir, {}, fakeAppData);
    await expect(addPersistentReadGrant(env, "relative/root")).rejects.toThrow();
    await expect(addReadBlock(env, "")).rejects.toThrow();
    await writeFile(path.join(dir, ".ackit-test-state", "read-consents.json"), "{nope");
    await expect(loadReadConsents(env)).rejects.toThrow();
    await writeFile(
      path.join(dir, ".ackit-test-state", "read-consents.json"),
      JSON.stringify({ version: 2, persistent: [], blocked: [] }),
    );
    await expect(loadReadConsents(env)).rejects.toThrow();
  });
});
