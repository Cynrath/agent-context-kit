import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  applyMigration,
  planMigration,
  readOldStore,
  rollbackMigration,
  runMigrate,
} from "../../../packages/desktop/src/migrate.js";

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

describe("ackit desktop opt-in migration from standalone state", () => {
  let dir = "";
  let oldDir = "";
  let fakeAppData = "";
  let localEnv: NodeJS.ProcessEnv;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(scratchRoot(), "ackit-mig-"));
    oldDir = path.join(dir, "old-state");
    await mkdir(oldDir, { recursive: true });
    fakeAppData = await mkdtemp(path.join(scratchRoot(), "ackit-mig-appdata-"));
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

  async function writeOld(name: string, value: unknown): Promise<void> {
    await writeFile(path.join(oldDir, name), JSON.stringify(value), "utf8");
  }

  it("dry-run previews without writing and redacts every path", async () => {
    const ws1 = await authorizeRoot("ws1");
    const cwd = path.join(ws1, "proj");
    await mkdir(cwd, { recursive: true });
    await writeOld("command-settings.json", {
      version: 1,
      unknown: "deny",
      workspaces: [ws1, ws1, path.join(dir, "missing"), "relative/path"],
      external_approval: false,
    });
    await writeOld("command-rules.json", [
      { id: "a".repeat(32), pattern: "git status", decision: "deny", enabled: true },
    ]);
    const lines: string[] = [];
    const code = await runMigrate(localEnv, { from: oldDir, out: (l) => void lines.push(l) });
    expect(code).toBe(0);
    expect(lines.join("\n")).toMatch(/dry-run/i);
    // No absolute path may leak into terminal output.
    for (const line of lines) {
      expect(line).not.toContain(dir);
      expect(line).not.toMatch(/[A-Za-z]:\\/);
    }
    // Nothing written: stores stay at defaults.
    const { loadAccess, loadRules } = await import("@cynrath/ackit-local-tools");
    expect((await loadAccess(localEnv)).workspaces).toEqual([]);
    expect(await loadRules(localEnv)).toEqual([]);
    expect(readOldStore(path.join(dir, "nope"), "command-settings.json")).toBeNull();
  });

  it("applies workspaces, deny rules and tightening, then stays idempotent", async () => {
    const ws1 = await authorizeRoot("ws1");
    await writeOld("command-settings.json", {
      version: 1,
      unknown: "deny",
      workspaces: [ws1],
      external_approval: false,
    });
    await writeOld("command-rules.json", [
      { id: "a".repeat(32), pattern: "git status", decision: "deny", enabled: true },
      { id: "a".repeat(32), pattern: "git status", decision: "deny", enabled: true },
      { id: "not-hex", pattern: "x", decision: "ask", enabled: true },
    ]);
    const first = await applyMigration(oldDir, localEnv, {});
    expect(first.applied.length).toBeGreaterThan(0);
    const { loadAccess, loadRules } = await import("@cynrath/ackit-local-tools");
    const access = await loadAccess(localEnv);
    expect(access.workspaces).toEqual([ws1]);
    expect(access.unknown).toBe("deny");
    expect(access.external_approval).toBe(false);
    expect(await loadRules(localEnv)).toHaveLength(1);
    // Second apply plans nothing (idempotent).
    const second = await applyMigration(oldDir, localEnv, {});
    expect(second).toEqual({ applied: [], backupDir: "" });
  });

  it("rolls back to the pre-apply state and refuses without a backup", async () => {
    const ws0 = await authorizeRoot("ws0");
    const ws1 = await authorizeRoot("ws1");
    const { loadAccess, saveAccess } = await import("@cynrath/ackit-local-tools");
    await expect(rollbackMigration(localEnv)).rejects.toThrow("No migration backup");
    // Pre-existing user state is backed up and restored verbatim.
    await saveAccess(localEnv, {
      version: 1,
      unknown: "ask",
      workspaces: [ws0],
      external_approval: true,
    });
    await writeOld("command-settings.json", {
      version: 1,
      unknown: "deny",
      workspaces: [ws1],
      external_approval: true,
    });
    await applyMigration(oldDir, localEnv, {});
    expect((await loadAccess(localEnv)).workspaces).toEqual([ws0, ws1]);
    const { restored } = await rollbackMigration(localEnv);
    expect(restored).toContain("access.json");
    expect((await loadAccess(localEnv)).workspaces).toEqual([ws0]);
  });

  it("gates categories and widening behind explicit flags", async () => {
    const ws1 = await authorizeRoot("ws1");
    await writeOld("command-settings.json", {
      version: 1,
      unknown: "ask",
      workspaces: [ws1],
      external_approval: true,
    });
    await writeOld("command-categories.json", {
      version: 1,
      categories: { read: "allow", write: "allow", network: "deny", danger: "deny", other: "ask" },
    });
    // Without the flag categories are skipped; write stays at balanced ask.
    await applyMigration(oldDir, localEnv, {});
    const { loadCategories } = await import("@cynrath/ackit-local-tools");
    expect((await loadCategories(localEnv)).categories["write"]).toBe("ask");
    // With the flag but without --allow-widen, write ask->allow is widening.
    const gated = await planMigration(oldDir, localEnv, { includeCategories: true });
    expect(gated.plan.warnings.length).toBeGreaterThan(0);
    expect(gated.plan.steps.some((s) => s.kind === "set-categories")).toBe(false);
    await applyMigration(oldDir, localEnv, { includeCategories: true });
    expect((await loadCategories(localEnv)).categories["write"]).toBe("ask");
    // Explicit widening consent adopts the old preset.
    await applyMigration(oldDir, localEnv, { includeCategories: true, allowWiden: true });
    expect((await loadCategories(localEnv)).categories["write"]).toBe("allow");
  });

  it("imports the legacy root and reports legacy switches without inventing them", async () => {
    const ws2 = await authorizeRoot("ws2");
    await writeOld("web-preferences.json", {
      root: ws2,
      search: true,
      write: false,
      powershell: false,
      ackit: true,
      ackitMode: "off",
      ackitSelected: "doctor,readiness",
    });
    const { plan } = await planMigration(oldDir, localEnv, {});
    expect(plan.steps.some((s) => s.kind === "add-workspace")).toBe(true);
    const reasons = plan.skipped.map((s) => `${s.item}: ${s.reason}`).join("\n");
    expect(reasons).toMatch(/legacy write: no equivalent/);
    await applyMigration(oldDir, localEnv, {});
    const { loadAccess } = await import("@cynrath/ackit-local-tools");
    expect((await loadAccess(localEnv)).workspaces).toEqual([ws2]);
  });

  it("rejects malformed old documents without writing", async () => {
    await writeFile(path.join(oldDir, "command-settings.json"), "{oops", "utf8");
    await expect(planMigration(oldDir, localEnv, {})).rejects.toThrow("Invalid old store");
    const { loadAccess } = await import("@cynrath/ackit-local-tools");
    expect((await loadAccess(localEnv)).workspaces).toEqual([]);
  });

  it("runs the desktop CLI migrate command as a redacted dry-run", async () => {
    const { runDesktopCli } = await import("../../../packages/desktop/src/cli.js");
    const ws1 = await authorizeRoot("ws1");
    await writeOld("command-settings.json", {
      version: 1,
      unknown: "ask",
      workspaces: [ws1],
      external_approval: true,
    });
    const lines: string[] = [];
    const code = await runDesktopCli(["migrate", "--from", oldDir], {
      env: localEnv,
      stateDir: path.join(dir, "desktop-state"),
      out: (l: string) => void lines.push(l),
    });
    expect(code).toBe(0);
    expect(lines.join("\n")).toMatch(/dry-run/i);
    for (const line of lines) expect(line).not.toContain(dir);
    const { loadAccess } = await import("@cynrath/ackit-local-tools");
    expect((await loadAccess(localEnv)).workspaces).toEqual([]);
  });
});
