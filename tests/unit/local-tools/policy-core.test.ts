import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  atomicWrite,
  boundedBytes,
  equal,
  evaluate,
  hash,
  LocalCore,
  PolicyFault,
  parsePattern,
  showCommand,
  stateBase,
  validateTokens,
  within,
} from "../../../packages/local-tools/src/index.js";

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
  // Isolate protected-path checks: point APPDATA/LOCALAPPDATA at a disposable
  // fixture so the test root (under the real Temp) is not treated as inside a
  // protected system path. Mirrors the source isolated-preparation strategy.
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

describe("ackit local-tools policy core (isolated)", () => {
  let dir = "";
  let stateDir = "";
  let fakeAppData = "";
  let scratchBase = "";

  function scratchRoot(): string {
    // Policy roots reject home-nested paths by design (and on Windows the
    // AppData containment of tmpdir()), so tests use a runner-provided or
    // machine-local base outside the user profile. Never hard-code a drive;
    // override with ACKIT_TEST_SCRATCH on exotic hosts. The base is
    // canonicalized because LocalCore resolves roots: a symlinked base
    // (macOS /tmp) would otherwise mismatch derived absolute paths.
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
    dir = await mkdtemp(path.join(scratchBase, "ackit-local-core-"));
    stateDir = path.join(dir, ".ackit-test-state");
    await mkdir(stateDir, { recursive: true });
    fakeAppData = await mkdtemp(path.join(scratchBase, "ackit-local-appdata-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    await rm(fakeAppData, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("opens a canonical root and rejects traversal", async () => {
    const core = await LocalCore.open(envFor(dir, {}, fakeAppData));
    expect(equal(core.root, dir) || within(dir, core.root) || within(core.root, dir)).toBe(true);
    await expect(core.safePath("../escape")).rejects.toBeInstanceOf(PolicyFault);
    await expect(core.safePath("/etc/passwd", { absolute: true })).rejects.toBeInstanceOf(
      PolicyFault,
    );
  });

  it("denies symlinks, hard-links and sensitive names", async () => {
    const core = await LocalCore.open(envFor(dir, {}, fakeAppData));
    const real = path.join(dir, "real.txt");
    await writeFile(real, "hello");
    const linkPath = path.join(dir, "link.txt");
    await symlink(real, linkPath).catch(() => undefined);
    const st = await stat(linkPath).catch(() => null);
    if (st) {
      await expect(core.safePath("link.txt")).rejects.toBeInstanceOf(PolicyFault);
    }
    await expect(core.safePath("id_rsa")).rejects.toBeInstanceOf(PolicyFault);
    await expect(core.safePath(".hidden")).rejects.toBeInstanceOf(PolicyFault);
  });

  it("atomicWrite + boundedBytes round-trip with digest", async () => {
    const file = path.join(dir, "doc.txt");
    await atomicWrite(file, "hello ackit");
    const bytes = await boundedBytes(file, 1024);
    expect(bytes.toString("utf8")).toBe("hello ackit");
    expect(hash(bytes)).toHaveLength(64);
  });

  it("deny wins and last match wins in evaluate()", () => {
    const allow = {
      id: "a".repeat(32),
      pattern: "node *",
      decision: "allow" as const,
      enabled: true,
    };
    const deny = {
      id: "b".repeat(32),
      pattern: "node *",
      decision: "deny" as const,
      enabled: true,
    };
    expect(evaluate(["node", "x"], [allow, deny])?.decision).toBe("deny");
    expect(evaluate(["node", "x"], [deny, allow])?.decision).toBe("deny");
    const ask = { id: "c".repeat(32), pattern: "node", decision: "ask" as const, enabled: true };
    expect(evaluate(["node"], [allow, ask])?.decision).toBe("ask");
  });

  it("validateTokens rejects shell metacharacters", () => {
    expect(() => validateTokens(["node", "a|b"])).toThrow(PolicyFault);
    expect(() => validateTokens(["node;rm"])).toThrow(PolicyFault);
    expect(parsePattern("node script.js")).toEqual(["node", "script.js"]);
    expect(showCommand(["node", "a b"])).toContain("a b");
  });

  it("writeText fails closed and preserves original on digest mismatch", async () => {
    const core = await LocalCore.open(envFor(dir, {}, fakeAppData));
    const target = path.join(dir, "notes.txt");
    await writeFile(target, "original");
    const before = await stat(target);
    await expect(core.writeText(target, "replaced", "0".repeat(64))).rejects.toBeInstanceOf(
      PolicyFault,
    );
    const after = await stat(target);
    expect(after.mtimeMs).toBe(before.mtimeMs);
  });

  it("auto-approves only explicit, current tunnel read grants with an authorized exact root", async () => {
    const { saveAccess, saveCategories } = await import(
      "../../../packages/local-tools/src/policy/settings.js"
    );
    const env = envFor(dir, {}, fakeAppData);
    const approval = path.join(dir, "approval");
    await mkdir(approval);
    await writeFile(path.join(approval, "active"), "ok");
    await saveAccess(env, {
      version: 1,
      unknown: "ask",
      workspaces: [dir],
      external_approval: true,
    });
    env["ACKIT_LOCAL_MANAGED"] = "1";
    env["ACKIT_LOCAL_TUNNEL_SESSION"] = "1";
    env["ACKIT_LOCAL_APPROVAL_DIR"] = approval;
    env["ACKIT_LOCAL_AUTO_READ_UNTIL"] = String(Date.now() + 60000);
    const core = await LocalCore.open(env);
    const file = path.join(dir, "fixture.txt");
    await writeFile(file, "fictional");
    await expect(core.authorize("READ FILE", file, "fixture")).resolves.toBeUndefined();
    await expect(core.authorize("LIST DIRECTORY", dir, "fixture")).resolves.toBeUndefined();
    const consent = vi.spyOn(core, "consent").mockResolvedValue("deny");
    for (const action of ["WRITE FILE", "SEARCH", "DOCUMENT WRITE", "RUN COMMAND"]) {
      await expect(core.authorize(action, file, "fixture")).rejects.toThrow("APPROVAL_DENIED");
    }
    env["ACKIT_LOCAL_AUTO_READ_UNTIL"] = String(Date.now() - 1000);
    await expect(core.authorize("READ FILE", file, "fixture")).rejects.toThrow("APPROVAL_DENIED");
    delete env["ACKIT_LOCAL_AUTO_READ_UNTIL"];
    await expect(core.authorize("READ FILE", file, "fixture")).rejects.toThrow("APPROVAL_DENIED");
    expect(consent).toHaveBeenCalledTimes(6);
    consent.mockRestore();
    env["ACKIT_LOCAL_AUTO_READ_UNTIL"] = String(Date.now() + 60000);
    await expect(
      core.authorize("READ FILE", path.join(dir, "id_rsa"), "fixture"),
    ).rejects.toThrow();
    await saveCategories(env, {
      version: 1,
      categories: { read: "deny", write: "ask", network: "ask", danger: "deny", other: "ask" },
    });
    await expect(core.authorize("READ FILE", file, "fixture")).rejects.toThrow("POLICY_DENIED");
    await saveCategories(env, {
      version: 1,
      categories: { read: "allow", write: "ask", network: "ask", danger: "deny", other: "ask" },
    });
    await saveAccess(env, { version: 1, unknown: "ask", workspaces: [], external_approval: true });
    await expect(core.authorize("READ FILE", file, "fixture")).rejects.toThrow("POLICY_DENIED");
    await rm(path.join(approval, "active"));
    await expect(core.authorize("READ FILE", file, "fixture")).rejects.toThrow();
  });

  it("session read grants apply without re-prompt and die with the session", async () => {
    const { saveAccess, saveCategories } = await import(
      "../../../packages/local-tools/src/policy/settings.js"
    );
    const env = envFor(dir, {}, fakeAppData);
    const approval = path.join(dir, "approval-session");
    await mkdir(approval);
    await writeFile(path.join(approval, "active"), "ok");
    await saveAccess(env, {
      version: 1,
      unknown: "ask",
      workspaces: [dir],
      external_approval: true,
    });
    env["ACKIT_LOCAL_MANAGED"] = "1";
    env["ACKIT_LOCAL_TUNNEL_SESSION"] = "1";
    env["ACKIT_LOCAL_APPROVAL_DIR"] = approval;
    env["ACKIT_LOCAL_AUTO_READ_SESSION"] = "1";
    const core = await LocalCore.open(env);
    const file = path.join(dir, "session.txt");
    await writeFile(file, "fictional");
    // Same scope does not re-ask: consent never consulted.
    const consent = vi.spyOn(core, "consent").mockResolvedValue("deny");
    await expect(core.authorize("READ FILE", file, "fixture")).resolves.toBeUndefined();
    await expect(core.authorize("LIST DIRECTORY", dir, "fixture")).resolves.toBeUndefined();
    expect(consent).not.toHaveBeenCalled();
    consent.mockRestore();
    // Other operation stays out of scope.
    const consent2 = vi.spyOn(core, "consent").mockResolvedValue("deny");
    await expect(core.authorize("WRITE FILE", file, "fixture")).rejects.toThrow("APPROVAL_DENIED");
    expect(consent2).toHaveBeenCalledTimes(1);
    consent2.mockRestore();
    // Revocation is immediate: categories deny fails closed.
    await saveCategories(env, {
      version: 1,
      categories: { read: "deny", write: "ask", network: "ask", danger: "deny", other: "ask" },
    });
    await expect(core.authorize("READ FILE", file, "fixture")).rejects.toThrow("POLICY_DENIED");
    await saveCategories(env, {
      version: 1,
      categories: { read: "allow", write: "ask", network: "ask", danger: "deny", other: "ask" },
    });
    // Session end (approval dir torn down) kills the grant fail-closed with a
    // policy error (mirrors the timed-grant session-death path): the session
    // itself is gone, so no re-prompt is possible until reconnect.
    await rm(path.join(approval, "active"));
    const consent3 = vi.spyOn(core, "consent").mockResolvedValue("deny");
    await expect(core.authorize("READ FILE", file, "fixture")).rejects.toThrow();
    expect(consent3).not.toHaveBeenCalled();
    consent3.mockRestore();
  });

  it("timed read grants cover the 15-minute, 1-hour, and 24-hour presets", async () => {
    const { saveAccess } = await import("../../../packages/local-tools/src/policy/settings.js");
    const env = envFor(dir, {}, fakeAppData);
    const approval = path.join(dir, "approval-timed");
    await mkdir(approval);
    await writeFile(path.join(approval, "active"), "ok");
    await saveAccess(env, {
      version: 1,
      unknown: "ask",
      workspaces: [dir],
      external_approval: true,
    });
    env["ACKIT_LOCAL_MANAGED"] = "1";
    env["ACKIT_LOCAL_TUNNEL_SESSION"] = "1";
    env["ACKIT_LOCAL_APPROVAL_DIR"] = approval;
    const core = await LocalCore.open(env);
    const file = path.join(dir, "timed.txt");
    await writeFile(file, "fictional");
    // 15 minutes, 1 hour, and just under 24 hours all authorize.
    for (const ms of [15 * 60_000, 60 * 60_000, 24 * 60 * 60_000 - 1000]) {
      env["ACKIT_LOCAL_AUTO_READ_UNTIL"] = String(Date.now() + ms);
      await expect(core.authorize("READ FILE", file, "fixture")).resolves.toBeUndefined();
    }
    // Beyond 24 hours fails closed (falls through to consent, which denies).
    const consent = vi.spyOn(core, "consent").mockResolvedValue("deny");
    env["ACKIT_LOCAL_AUTO_READ_UNTIL"] = String(Date.now() + 25 * 60 * 60_000);
    await expect(core.authorize("READ FILE", file, "fixture")).rejects.toThrow("APPROVAL_DENIED");
    expect(consent).toHaveBeenCalledTimes(1);
    consent.mockRestore();
    delete env["ACKIT_LOCAL_AUTO_READ_UNTIL"];
  });

  it("authorize fails closed without an active approval broker", async () => {
    const core = await LocalCore.open(envFor(dir, {}, fakeAppData));
    const target = path.join(dir, "ask.txt");
    await writeFile(target, "x");
    await expect(core.authorize("WRITE FILE", target, "preview")).rejects.toThrow();
  });

  it("once re-prompts every time and outside roots fail without consent", async () => {
    const { saveAccess } = await import("../../../packages/local-tools/src/policy/settings.js");
    const env = envFor(dir, {}, fakeAppData);
    const approval = path.join(dir, "approval-once");
    await mkdir(approval);
    await writeFile(path.join(approval, "active"), "ok");
    await saveAccess(env, {
      version: 1,
      unknown: "ask",
      workspaces: [dir],
      external_approval: true,
    });
    env["ACKIT_LOCAL_MANAGED"] = "1";
    env["ACKIT_LOCAL_TUNNEL_SESSION"] = "1";
    env["ACKIT_LOCAL_APPROVAL_DIR"] = approval;
    const core = await LocalCore.open(env);
    const file = path.join(dir, "once.txt");
    await writeFile(file, "fictional");
    // No grant: every authorize consults consent (re-prompts by construction).
    const consent = vi.spyOn(core, "consent").mockResolvedValue("once");
    await expect(core.authorize("READ FILE", file, "fixture")).resolves.toBeUndefined();
    await expect(core.authorize("READ FILE", file, "fixture")).resolves.toBeUndefined();
    expect(consent).toHaveBeenCalledTimes(2);
    consent.mockRestore();
    // Outside the authorized root fails closed before consent is consulted.
    const outside = path.join(scratchBase, "outside.txt");
    await writeFile(outside, "fictional");
    const consent2 = vi.spyOn(core, "consent").mockResolvedValue("once");
    await expect(core.authorize("READ FILE", outside, "fixture")).rejects.toThrow();
    expect(consent2).not.toHaveBeenCalled();
    consent2.mockRestore();
  });

  it("audit log distinguishes session, timed, manual, and denied outcomes", async () => {
    const { saveAccess, saveCategories } = await import(
      "../../../packages/local-tools/src/policy/settings.js"
    );
    const { readFile } = await import("node:fs/promises");
    const env = envFor(dir, {}, fakeAppData);
    const approval = path.join(dir, "approval-audit");
    await mkdir(approval);
    await writeFile(path.join(approval, "active"), "ok");
    await saveAccess(env, {
      version: 1,
      unknown: "ask",
      workspaces: [dir],
      external_approval: true,
    });
    await saveCategories(env, {
      version: 1,
      categories: { read: "allow", write: "ask", network: "ask", danger: "deny", other: "ask" },
    });
    env["ACKIT_LOCAL_MANAGED"] = "1";
    env["ACKIT_LOCAL_TUNNEL_SESSION"] = "1";
    env["ACKIT_LOCAL_APPROVAL_DIR"] = approval;
    const core = await LocalCore.open(env);
    const file = path.join(dir, "audited.txt");
    await writeFile(file, "fictional");
    // Session grant, timed grant, manual once, and an explicit deny.
    env["ACKIT_LOCAL_AUTO_READ_SESSION"] = "1";
    await core.authorize("READ FILE", file, "fixture");
    delete env["ACKIT_LOCAL_AUTO_READ_SESSION"];
    env["ACKIT_LOCAL_AUTO_READ_UNTIL"] = String(Date.now() + 60000);
    await core.authorize("READ FILE", file, "fixture");
    delete env["ACKIT_LOCAL_AUTO_READ_UNTIL"];
    const consent = vi.spyOn(core, "consent").mockResolvedValue("once");
    await core.authorize("READ FILE", file, "fixture");
    consent.mockResolvedValue("deny");
    await expect(core.authorize("READ FILE", file, "fixture")).rejects.toThrow("APPROVAL_DENIED");
    consent.mockRestore();
    const rows = (await readFile(path.join(stateBase(env), "audit.jsonl"), "utf8"))
      .split("\n")
      .filter((l) => l !== "")
      .map((l) => JSON.parse(l) as { action: string; outcome: string; detail: string });
    const approved = rows.filter((r) => r.action === "READ FILE" && r.outcome === "approved");
    const denied = rows.filter((r) => r.action === "READ FILE" && r.outcome === "denied");
    expect(approved.map((r) => r.detail)).toContain("explicit session read grant");
    expect(approved.map((r) => r.detail)).toContain("explicit expiring session read grant");
    expect(denied.length).toBeGreaterThan(0);
    // Manual once approval carries no grant detail (never mislabeled as auto).
    expect(approved.some((r) => r.detail === "")).toBe(true);
  });

  it("native session choice creates a memory-only grant without re-prompt", async () => {
    const { saveAccess } = await import("../../../packages/local-tools/src/policy/settings.js");
    const env = envFor(dir, {}, fakeAppData);
    const approval = path.join(dir, "approval-native-session");
    await mkdir(approval);
    await writeFile(path.join(approval, "active"), "ok");
    await saveAccess(env, {
      version: 1,
      unknown: "ask",
      workspaces: [dir],
      external_approval: true,
    });
    env["ACKIT_LOCAL_MANAGED"] = "1";
    env["ACKIT_LOCAL_TUNNEL_SESSION"] = "1";
    env["ACKIT_LOCAL_APPROVAL_DIR"] = approval;
    const core = await LocalCore.open(env);
    const file = path.join(dir, "native-session.txt");
    await writeFile(file, "fictional");
    // The native dialog offers the extended choice set for reads.
    const consent = vi.spyOn(core, "consent").mockResolvedValue("session");
    await expect(core.authorize("READ FILE", file, "fixture")).resolves.toBeUndefined();
    expect(consent.mock.calls[0]?.[4]).toEqual([
      "deny",
      "once",
      "session",
      "15m",
      "1h",
      "24h",
      "persistent",
      "block",
    ]);
    expect(env["ACKIT_LOCAL_AUTO_READ_SESSION"]).toBe("1");
    consent.mockRestore();
    // Same scope no longer re-asks: the grant is enforced with revalidation.
    const consent2 = vi.spyOn(core, "consent").mockResolvedValue("deny");
    await expect(core.authorize("READ FILE", file, "fixture")).resolves.toBeUndefined();
    expect(consent2).not.toHaveBeenCalled();
    consent2.mockRestore();
    // Writes stay out of scope and re-prompt.
    const consent3 = vi.spyOn(core, "consent").mockResolvedValue("deny");
    await expect(core.authorize("WRITE FILE", file, "fixture")).rejects.toThrow("APPROVAL_DENIED");
    expect(consent3).toHaveBeenCalledTimes(1);
    consent3.mockRestore();
  });

  it("native 1h choice creates a bounded timed grant; invalid choices deny", async () => {
    const { saveAccess } = await import("../../../packages/local-tools/src/policy/settings.js");
    const { readFile } = await import("node:fs/promises");
    const env = envFor(dir, {}, fakeAppData);
    const approval = path.join(dir, "approval-native-timed");
    await mkdir(approval);
    await writeFile(path.join(approval, "active"), "ok");
    await saveAccess(env, {
      version: 1,
      unknown: "ask",
      workspaces: [dir],
      external_approval: true,
    });
    env["ACKIT_LOCAL_MANAGED"] = "1";
    env["ACKIT_LOCAL_TUNNEL_SESSION"] = "1";
    env["ACKIT_LOCAL_APPROVAL_DIR"] = approval;
    const core = await LocalCore.open(env);
    const file = path.join(dir, "native-timed.txt");
    await writeFile(file, "fictional");
    const before = Date.now();
    const consent = vi.spyOn(core, "consent").mockResolvedValue("1h");
    await expect(core.authorize("READ FILE", file, "fixture")).resolves.toBeUndefined();
    consent.mockRestore();
    const until = Number(env["ACKIT_LOCAL_AUTO_READ_UNTIL"]);
    expect(until).toBeGreaterThan(before + 59 * 60_000);
    expect(until).toBeLessThanOrEqual(Date.now() + 24 * 60 * 60_000);
    // Grant applies without re-prompt until expiry.
    const consent2 = vi.spyOn(core, "consent").mockResolvedValue("deny");
    await expect(core.authorize("READ FILE", file, "fixture")).resolves.toBeUndefined();
    expect(consent2).not.toHaveBeenCalled();
    consent2.mockRestore();
    // A forged/unknown choice fails closed as deny. TASK-0149: the live
    // grant also lives in the authoritative session store, so clearing the
    // legacy env mirror alone must not revoke — clear the store too.
    const consent3 = vi.spyOn(core, "consent").mockResolvedValue("always");
    delete env["ACKIT_LOCAL_AUTO_READ_UNTIL"];
    const { clearSessionGrants } = await import(
      "../../../packages/local-tools/src/policy/session-grants.js"
    );
    await clearSessionGrants(env, { root: core.root, category: "read" });
    await expect(core.authorize("READ FILE", file, "fixture")).rejects.toThrow("APPROVAL_DENIED");
    expect(env["ACKIT_LOCAL_AUTO_READ_UNTIL"]).toBeUndefined();
    consent3.mockRestore();
    const rows = (await readFile(path.join(stateBase(env), "audit.jsonl"), "utf8"))
      .split("\n")
      .filter((l) => l !== "")
      .map((l) => JSON.parse(l) as { action: string; outcome: string; detail: string });
    expect(
      rows.some(
        (r) =>
          r.action === "READ FILE" &&
          r.outcome === "approved" &&
          r.detail === "explicit expiring session read grant",
      ),
    ).toBe(true);
  });
});

describe("ackit persistent read consent and blocks (isolated)", () => {
  let dir = "";
  let stateDir = "";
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
    dir = await mkdtemp(path.join(scratchBase, "ackit-read-consent-"));
    stateDir = path.join(dir, ".ackit-test-state");
    await mkdir(stateDir, { recursive: true });
    fakeAppData = await mkdtemp(path.join(scratchBase, "ackit-consent-appdata-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    await rm(fakeAppData, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  async function openManaged() {
    const { saveAccess } = await import("../../../packages/local-tools/src/policy/settings.js");
    const env = envFor(dir, {}, fakeAppData);
    const approval = path.join(dir, "approval-consent");
    await mkdir(approval);
    await writeFile(path.join(approval, "active"), "ok");
    await saveAccess(env, {
      version: 1,
      unknown: "ask",
      workspaces: [dir],
      external_approval: true,
    });
    env["ACKIT_LOCAL_MANAGED"] = "1";
    env["ACKIT_LOCAL_TUNNEL_SESSION"] = "1";
    env["ACKIT_LOCAL_APPROVAL_DIR"] = approval;
    const core = await LocalCore.open(env);
    const file = path.join(dir, "consent.txt");
    await writeFile(file, "fictional");
    return { core, env, file };
  }

  it("persistent read choice grants the session now and records a revocable preference", async () => {
    const { loadReadConsents } = await import(
      "../../../packages/local-tools/src/policy/settings.js"
    );
    const { readFile } = await import("node:fs/promises");
    const { core, env, file } = await openManaged();
    const consent = vi.spyOn(core, "consent").mockResolvedValue("persistent");
    await expect(core.authorize("READ FILE", file, "fixture")).resolves.toBeUndefined();
    expect(consent.mock.calls[0]?.[4]).toContain("persistent");
    expect(consent.mock.calls[0]?.[4]).toContain("block");
    expect(env["ACKIT_LOCAL_AUTO_READ_SESSION"]).toBe("1");
    const store = await loadReadConsents(env);
    expect(store.persistent).toHaveLength(1);
    expect(store.persistent[0]?.grantedAt).toBeGreaterThan(0);
    consent.mockRestore();
    // The live grant applies without re-prompt, like a session grant.
    const consent2 = vi.spyOn(core, "consent").mockResolvedValue("deny");
    await expect(core.authorize("READ FILE", file, "fixture")).resolves.toBeUndefined();
    expect(consent2).not.toHaveBeenCalled();
    consent2.mockRestore();
    const rows = (await readFile(path.join(stateBase(env), "audit.jsonl"), "utf8"))
      .split("\n")
      .filter((l) => l !== "")
      .map((l) => JSON.parse(l) as { action: string; outcome: string; detail: string });
    expect(
      rows.some(
        (r) =>
          r.action === "READ FILE" &&
          r.outcome === "approved" &&
          r.detail === "explicit persistent read grant",
      ),
    ).toBe(true);
  });

  it("block records a persistent deny that auto-denies without a popup", async () => {
    const { loadReadConsents } = await import(
      "../../../packages/local-tools/src/policy/settings.js"
    );
    const { readFile } = await import("node:fs/promises");
    const { core, env, file } = await openManaged();
    const consent = vi.spyOn(core, "consent").mockResolvedValue("block");
    await expect(core.authorize("READ FILE", file, "fixture")).rejects.toThrow();
    const store = await loadReadConsents(env);
    expect(store.blocked).toHaveLength(1);
    consent.mockRestore();
    // No popup anymore: the recorded block denies fail-closed with an audit row.
    const consent2 = vi.spyOn(core, "consent").mockResolvedValue("deny");
    await expect(core.authorize("READ FILE", file, "fixture")).rejects.toThrow();
    expect(consent2).not.toHaveBeenCalled();
    consent2.mockRestore();
    const rows = (await readFile(path.join(stateBase(env), "audit.jsonl"), "utf8"))
      .split("\n")
      .filter((l) => l !== "")
      .map((l) => JSON.parse(l) as { action: string; outcome: string; detail: string });
    expect(
      rows.some(
        (r) =>
          r.action === "READ FILE" &&
          r.outcome === "denied" &&
          r.detail === "explicit persistent read block",
      ),
    ).toBe(true);
  });

  it("a blocked root denies even with a live session grant present", async () => {
    const { addReadBlock } = await import("../../../packages/local-tools/src/policy/settings.js");
    const { core, env, file } = await openManaged();
    env["ACKIT_LOCAL_AUTO_READ_SESSION"] = "1";
    await addReadBlock(env, core.root);
    const consent = vi.spyOn(core, "consent").mockResolvedValue("deny");
    await expect(core.authorize("READ FILE", file, "fixture")).rejects.toThrow();
    expect(consent).not.toHaveBeenCalled();
    consent.mockRestore();
  });

  it("write choices offer session/timed but never persistent/block and never mutate read state", async () => {
    const { loadReadConsents } = await import(
      "../../../packages/local-tools/src/policy/settings.js"
    );
    const { core, env, file } = await openManaged();
    const consent = vi.spyOn(core, "consent").mockResolvedValue("persistent");
    await expect(core.authorize("WRITE FILE", file, "fixture")).rejects.toThrow("APPROVAL_DENIED");
    // TASK-0149 canonical categories: file-write offers deny/once plus
    // session/timed (no persistent/block). Persistent stays read-only.
    expect(consent.mock.calls[0]?.[4]).toEqual(["deny", "once", "session", "15m", "1h", "24h"]);
    expect(env["ACKIT_LOCAL_AUTO_READ_SESSION"]).toBeUndefined();
    expect(env["ACKIT_LOCAL_AUTO_READ_UNTIL"]).toBeUndefined();
    expect((await loadReadConsents(env)).persistent).toHaveLength(0);
    expect((await loadReadConsents(env)).blocked).toHaveLength(0);
    consent.mockRestore();
  });
});
