import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { autostartStatus } from "../../../packages/desktop/src/autostart.js";
import { requestApproval } from "../../../packages/desktop/src/broker.js";
import { launch } from "../../../packages/desktop/src/lifecycle.js";
import {
  applySettingsResult,
  type SettingsResult,
  settingsSnapshot,
} from "../../../packages/desktop/src/settings-ui.js";

describe("ackit desktop settings service (canonical stores, no native form)", () => {
  let dir = "";
  let stateDir = "";
  let localEnv: NodeJS.ProcessEnv;

  // Turkish-pinned env is available via localEnv overrides in tests that
  // assert localized Turkish report text.
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ackit-settings-ui-"));
    stateDir = path.join(dir, "state");
    await mkdtemp(path.join(tmpdir(), "ackit-settings-x-")).then((d) =>
      rm(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }),
    );
    localEnv = {
      ...process.env,
      ACKIT_DESKTOP_STATE_DIR: stateDir,
      ACKIT_LOCAL_STATE_DIR: path.join(dir, "local-tools"),
    };
  });

  afterEach(async () => {
    // Windows holds state files briefly after async close handlers persist
    // (CI ENOTEMPTY on rmdir). Retry with a bound instead of failing the
    // next test's isolation.
    for (let i = 0; i < 5; i++) {
      try {
        await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
        break;
      } catch (error) {
        if (i === 4) throw error;
        await new Promise((r) => setTimeout(r, 100));
      }
    }
  });

  it("builds a snapshot from verified live state without writing", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const snap = await settingsSnapshot(desktopPaths(stateDir), localEnv, {
      initialTab: "permissions",
      pending: async () => [],
    });
    expect(snap.stateDir).toBe(stateDir);
    expect(snap.product).toBe("ACKit Desktop");
    expect(snap.ui.brand).toBe("ACKit");
    expect(snap.initialTab).toBe("permissions");
    expect(snap.rules).toEqual([]);
    expect(snap.audit).toEqual([]);
    // Display names for the language row; the code itself stays in `language`.
    expect(snap.ui.languages["tr"]).toBe("Türkçe");
    expect(snap.ui.languages["en"]).toBe("English");
    expect(snap.ui.languages["de"]).toBe("Deutsch");
  });

  it("routes a real broker approval decision through the consent path", async () => {
    const ctrl = await launch({
      stateDir,
      noTray: true,
      show: (() => {
        const cancel = () => {};
        return { result: new Promise<never>(() => {}), cancel: () => cancel() };
      }) as never,
    });
    try {
      const { id, result } = await requestApproval(ctrl.handle, {
        action: "RUN COMMAND",
        target: "git status",
        preview: "harmless fixture",
        choices: ["deny", "once"],
        expires: Date.now() + 60000,
      });
      const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
      const { decide, readRequest } = await import("../../../packages/desktop/src/broker.js");
      const problems = await applySettingsResult(
        desktopPaths(stateDir),
        localEnv,
        {
          action: "save",
          autostart: await autostartStatus().catch(() => false),
          autoUpdate: false,
          rules: [],
          decisions: [{ id, choice: "once" }],
        },
        {
          decide: async (decideId, choice) => {
            const req = await readRequest(ctrl.handle, decideId);
            if (!req) throw new Error("Approval no longer pending");
            await decide(ctrl.handle, decideId, req.nonce, choice);
          },
        },
      );
      expect(problems).toEqual([]);
      await expect(result).resolves.toBe("once");
    } finally {
      await ctrl.stop();
    }
  });

  it("sends the locale code as language, never the display word", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const snap = await settingsSnapshot(desktopPaths(stateDir), localEnv, {
      initialTab: "settings",
      pending: async () => [],
    });
    expect(["tr", "en", "de"]).toContain(snap.language);
    expect(snap.language).not.toBe("Dil");
    expect(snap.language).not.toBe("Language");
    expect(snap.language).not.toBe("Sprache");
  });

  it("carries the stored language setting and theme in the snapshot", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    await mkdir(stateDir, { recursive: true });
    await writeFile(
      path.join(stateDir, "ui-prefs.json"),
      JSON.stringify({ language: "de", theme: "Dark" }),
      "utf8",
    );
    const snap = await settingsSnapshot(desktopPaths(stateDir), localEnv, {
      initialTab: "settings",
      pending: async () => [],
    });
    expect(snap.languageSetting).toBe("de");
    expect(snap.language).toBe("de");
    expect(snap.theme).toBe("Dark");
    expect(Object.keys(snap.ui.languages)).toEqual(expect.arrayContaining(["tr", "en", "de"]));
  });

  it("defaults the language setting to system follow", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const snap = await settingsSnapshot(desktopPaths(stateDir), localEnv, {
      initialTab: "settings",
      pending: async () => [],
    });
    expect(snap.languageSetting).toBe("system");
    expect(snap.theme).toBe("System");
    expect(["tr", "en", "de"]).toContain(snap.language);
  });

  it("persists language and theme selections and rejects unknown values", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { loadUiPrefs } = await import("../../../packages/desktop/src/ui-prefs.js");
    const paths = desktopPaths(stateDir);
    const base: Extract<SettingsResult, { action: "save" }> = {
      action: "save",
      autostart: await autostartStatus().catch(() => false),
      autoUpdate: false,
      rules: [],
      decisions: [],
    };
    const okProblems = await applySettingsResult(
      paths,
      localEnv,
      { ...base, language: "tr", theme: "Dark" },
      { decide: async () => {} },
    );
    expect(okProblems).toEqual([]);
    expect(loadUiPrefs(stateDir)).toEqual({ language: "tr", theme: "Dark" });
    const badProblems = await applySettingsResult(
      paths,
      localEnv,
      { ...base, language: "xx", theme: "Neon" },
      { decide: async () => {} },
    );
    expect(badProblems.join("\n")).toMatch(/preferences/i);
    expect(loadUiPrefs(stateDir)).toEqual({ language: "tr", theme: "Dark" });
  });

  it("exposes the stored timeFormat in the snapshot (system default when absent)", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const snapDefault = await settingsSnapshot(desktopPaths(stateDir), localEnv, {
      initialTab: "settings",
      pending: async () => [],
    });
    expect(snapDefault.timeFormat).toBe("system");
    await mkdir(stateDir, { recursive: true });
    await writeFile(
      path.join(stateDir, "ui-prefs.json"),
      JSON.stringify({ language: "tr", theme: "Dark", timeFormat: "12h" }),
      "utf8",
    );
    const snap = await settingsSnapshot(desktopPaths(stateDir), localEnv, {
      initialTab: "settings",
      pending: async () => [],
    });
    expect(snap.timeFormat).toBe("12h");
    expect(snap.approvalSound).toBe("chime");
  });

  it("persists timeFormat via applySettingsResult and rejects unknown values", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { loadUiPrefs } = await import("../../../packages/desktop/src/ui-prefs.js");
    const paths = desktopPaths(stateDir);
    const base: Extract<SettingsResult, { action: "save" }> = {
      action: "save",
      autostart: await autostartStatus().catch(() => false),
      autoUpdate: false,
      rules: [],
      decisions: [],
    };
    expect(
      await applySettingsResult(
        paths,
        localEnv,
        { ...base, timeFormat: "24h" },
        {
          decide: async () => {},
        },
      ),
    ).toEqual([]);
    expect(loadUiPrefs(stateDir).timeFormat).toBe("24h");
    // "system" clears back to the language default (field dropped, like chime).
    expect(
      await applySettingsResult(
        paths,
        localEnv,
        { ...base, timeFormat: "system" },
        {
          decide: async () => {},
        },
      ),
    ).toEqual([]);
    expect(loadUiPrefs(stateDir).timeFormat).toBeUndefined();
    const bad = await applySettingsResult(
      paths,
      localEnv,
      { ...base, timeFormat: "13h" },
      { decide: async () => {} },
    );
    expect(bad.join("\n")).toMatch(/preferences/i);
  });

  it("carries scoped rule metadata and read consents in the snapshot", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { addPersistentReadGrant, addReadBlock, saveRules } = await import(
      "@cynrath/ackit-local-tools"
    );
    const paths = desktopPaths(stateDir);
    const root = path.join(dir, "ws");
    await mkdir(root, { recursive: true });
    await saveRules(localEnv, [
      {
        id: "a".repeat(32),
        pattern: "node --version",
        decision: "allow",
        enabled: true,
        exe: process.platform === "win32" ? "C:\\tools\\node.exe" : process.execPath,
        cwd: root,
        scope: "persistent",
        lastUsedAt: 123,
      },
    ]);
    const pref = await addPersistentReadGrant(localEnv, root);
    const blk = await addReadBlock(localEnv, root);
    const snap = await settingsSnapshot(paths, localEnv, {
      initialTab: "permissions",
      pending: async () => [],
    });
    expect(snap.rules).toHaveLength(1);
    expect(snap.rules[0]).toMatchObject({
      pattern: "node --version",
      scope: "persistent",
      cwd: root,
      lastUsedAt: 123,
    });
    expect(snap.readConsents.persistent).toHaveLength(1);
    expect(snap.readConsents.persistent[0]?.id).toBe(pref.id);
    expect(snap.readConsents.persistent[0]?.root).toBe(root);
    expect(snap.readConsents.blocked).toHaveLength(1);
    expect(snap.readConsents.blocked[0]?.id).toBe(blk.id);
  });
});
