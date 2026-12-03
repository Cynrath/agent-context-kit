import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadRules } from "@cynrath/ackit-local-tools";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { autostartStatus } from "../../../packages/desktop/src/autostart.js";
import { requestApproval } from "../../../packages/desktop/src/broker.js";
import { launch } from "../../../packages/desktop/src/lifecycle.js";
import { guiProblem, settingsExecutable } from "../../../packages/desktop/src/native-build.js";
import {
  applySettingsResult,
  launchSettingsForm,
  type SettingsResult,
  settingsSnapshot,
} from "../../../packages/desktop/src/settings-ui.js";
import { autoUpdateEnabled } from "../../../packages/desktop/src/update-state.js";

class FakeChild extends EventEmitter {
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  stdinWritten = "";
  stdinWrittenAll: string[] = [];
  stdin = {
    end: (data?: string) => {
      this.stdinWritten = data ?? "";
      this.stdinWrittenAll.push(data ?? "");
    },
    write: (data: string) => {
      this.stdinWrittenAll.push(data);
      return true;
    },
  };
  stdout = Object.assign(new EventEmitter(), { setEncoding: () => {} });
  killResult = false;
  kill(): boolean {
    this.killResult = true;
    this.exitCode = 1;
    (this as { signalCode: NodeJS.Signals | null }).signalCode = "SIGTERM";
    return true;
  }
  finish(stdout: string, code: number): void {
    this.exitCode = code;
    this.stdout.emit("data", stdout);
    this.emit("close", code);
  }
}

const tick = () => new Promise<void>((r) => setTimeout(r, 50));

describe("ackit desktop native settings UI", () => {
  let dir = "";
  let stateDir = "";
  let localEnv: NodeJS.ProcessEnv;

  // Turkish-pinned env for tests asserting localized Turkish report text.
  // Without it the suite follows the host OS language and fails on non-TR
  // hosts. Stored-pref tests (e.g. explicit "de") keep using localEnv.
  const trEnv = (): NodeJS.ProcessEnv => ({ ...localEnv, ACKIT_DESKTOP_UI_LANGUAGE: "tr" });

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ackit-settings-ui-"));
    stateDir = path.join(dir, "state");
    await mkdtemp(path.join(tmpdir(), "ackit-settings-x-")).then((d) =>
      rm(d, { recursive: true, force: true }),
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
        await rm(dir, { recursive: true, force: true });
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

  it("sends ASCII-only JSON to the GUI child and applies save results", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const reports: string[] = [];
    const fake = new FakeChild();
    const decided: { id: string; choice: string }[] = [];
    const opened = launchSettingsForm({
      paths,
      env: localEnv,
      platform: "win32",
      exe: "settings-test-fixture.exe",
      isGuiExecutable: () => true,
      tab: "settings",
      active: { current: null },
      pending: async () => [],
      decide: async (id, choice) => void decided.push({ id, choice }),
      report: (m) => void reports.push(m),
      spawnFn: (() => fake) as unknown as Exclude<
        Parameters<typeof launchSettingsForm>[0]["spawnFn"],
        undefined
      >,
    });
    expect(opened).toEqual({ opened: true });
    for (let i = 0; i < 40 && fake.stdinWrittenAll.length === 0; i++) await tick();
    const piped = fake.stdinWrittenAll.join("");
    expect(piped.length).toBeGreaterThan(100);
    expect([...piped].every((c) => c.charCodeAt(0) < 128)).toBe(true);
    const parsed = JSON.parse(fake.stdinWrittenAll[0] ?? "") as {
      stateDir: string;
      ui: { brand: string };
    };
    expect(parsed.stateDir).toBe(stateDir);
    expect(parsed.ui.brand).toBe("ACKit");
    const currentAuto = await autostartStatus().catch(() => false);
    const result: SettingsResult = {
      action: "save",
      autostart: currentAuto,
      autoUpdate: true,
      rules: [{ id: "a".repeat(32), pattern: "git status", decision: "ask", enabled: true }],
      decisions: [],
    };
    fake.finish(JSON.stringify(result), 0);
    // The close handler persists async (rules + autoUpdate + report). Two
    // fixed 50ms ticks are not enough on loaded Windows runners (CI
    // windows/node-24 failed with autoUpdate still false). Poll with a bound
    // instead of asserting on a racy fixed delay.
    let auto = false;
    for (let i = 0; i < 40; i++) {
      await tick();
      try {
        auto = await autoUpdateEnabled(stateDir);
      } catch {
        auto = false;
      }
      if (auto === true) break;
    }
    expect(auto).toBe(true);
    // Rules persist after autoUpdate in the same async close handler; poll
    // with a bound like above instead of a single racy read (CI ubuntu
    // failed here with rules still unwritten while autoUpdate was set).
    let reloaded: { pattern?: string }[] = [];
    for (let i = 0; i < 40; i++) {
      await tick();
      try {
        reloaded = await loadRules(localEnv);
      } catch {
        reloaded = [];
      }
      if (reloaded.length === 1) break;
    }
    expect(reloaded).toHaveLength(1);
    expect(reloaded[0]?.pattern).toBe("git status");
    expect(reports.join("\n")).toMatch(/kaydedildi|saved|gespeichert/i);
    expect(decided).toEqual([]);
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

  it("rejects invalid rules without persisting and reports cancel quietly", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const reports: string[] = [];
    const fake = new FakeChild();
    launchSettingsForm({
      paths,
      env: localEnv,
      platform: "win32",
      exe: "settings-test-fixture.exe",
      isGuiExecutable: () => true,
      tab: "permissions",
      active: { current: null },
      pending: async () => [],
      decide: async () => {},
      report: (m) => void reports.push(m),
      spawnFn: (() => fake) as unknown as Exclude<
        Parameters<typeof launchSettingsForm>[0]["spawnFn"],
        undefined
      >,
    });
    await tick();
    fake.finish(
      JSON.stringify({
        action: "save",
        autostart: false,
        autoUpdate: false,
        rules: [{ bogus: true }],
        decisions: [],
      }),
      0,
    );
    await tick();
    await tick();
    expect(reports.join("\n")).toMatch(/başarısız|failed|fehlgeschlagen/i);
    expect(await loadRules(localEnv)).toEqual([]);
    reports.length = 0;
    const fake2 = new FakeChild();
    launchSettingsForm({
      paths,
      env: localEnv,
      platform: "win32",
      exe: "settings-test-fixture.exe",
      isGuiExecutable: () => true,
      tab: "audit",
      active: { current: null },
      pending: async () => [],
      decide: async () => {},
      report: (m) => void reports.push(m),
      spawnFn: (() => fake2) as unknown as Exclude<
        Parameters<typeof launchSettingsForm>[0]["spawnFn"],
        undefined
      >,
    });
    await tick();
    fake2.finish('{"action":"cancel"}', 0);
    await tick();
    expect(reports).toEqual([]);
  });

  it("rejects malformed child output without touching state", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const reports: string[] = [];
    const fake = new FakeChild();
    launchSettingsForm({
      paths,
      env: localEnv,
      platform: "win32",
      exe: "settings-test-fixture.exe",
      isGuiExecutable: () => true,
      tab: "settings",
      active: { current: null },
      pending: async () => [],
      decide: async () => {},
      report: (m) => void reports.push(m),
      spawnFn: (() => fake) as unknown as Exclude<
        Parameters<typeof launchSettingsForm>[0]["spawnFn"],
        undefined
      >,
    });
    await tick();
    fake.finish("not json", 0);
    await tick();
    expect(reports.join("\n")).toMatch(/başarısız|failed|fehlgeschlagen/i);
  });

  it("refuses a second form while one is open in the same resident", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const reports: string[] = [];
    const active: { current: ChildProcess | null } = { current: null };
    const mkSpawn = (f: FakeChild) =>
      (() => f) as unknown as Exclude<
        Parameters<typeof launchSettingsForm>[0]["spawnFn"],
        undefined
      >;
    const first = new FakeChild();
    expect(
      launchSettingsForm({
        paths,
        env: localEnv,
        platform: "win32",
        exe: "settings-test-fixture.exe",
        isGuiExecutable: () => true,
        tab: "settings",
        active,
        pending: async () => [],
        decide: async () => {},
        report: (m) => void reports.push(m),
        spawnFn: mkSpawn(first),
      }),
    ).toEqual({ opened: true });
    const second = new FakeChild();
    expect(
      launchSettingsForm({
        paths,
        env: localEnv,
        platform: "win32",
        exe: "settings-test-fixture.exe",
        isGuiExecutable: () => true,
        tab: "permissions",
        active,
        pending: async () => [],
        decide: async () => {},
        report: (m) => void reports.push(m),
        spawnFn: mkSpawn(second),
      }),
    ).toEqual({ opened: false });
    expect(second.stdinWritten).toBe("");
    first.finish('{"action":"cancel"}', 0);
    await tick();
  });

  it("reports a spawn failure without crashing", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const reports: string[] = [];
    const opened = launchSettingsForm({
      paths,
      env: localEnv,
      platform: "win32",
      exe: "settings-test-fixture.exe",
      isGuiExecutable: () => true,
      tab: "settings",
      active: { current: null },
      pending: async () => [],
      decide: async () => {},
      report: (m) => void reports.push(m),
      spawnFn: (() => {
        throw new Error("nope");
      }) as unknown as Exclude<Parameters<typeof launchSettingsForm>[0]["spawnFn"], undefined>,
    });
    expect(opened).toEqual({ opened: false });
    expect(reports.length).toBeGreaterThan(0);
  });

  it("keeps the native form Windows-only when the platform gate fires", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const reports: string[] = [];
    const opened = launchSettingsForm({
      paths,
      env: localEnv,
      platform: "darwin",
      tab: "settings",
      active: { current: null },
      pending: async () => [],
      decide: async () => {},
      report: (m) => void reports.push(m),
      spawnFn: (() => {
        throw new Error("must not spawn off-platform");
      }) as unknown as Exclude<Parameters<typeof launchSettingsForm>[0]["spawnFn"], undefined>,
    });
    expect(opened).toEqual({ opened: false });
    expect(reports.length).toBeGreaterThan(0);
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

  it("focuses the owned window on second open instead of silently locking", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const reports: string[] = [];
    const active: { current: ChildProcess | null } = { current: null };
    const mkSpawn = (f: FakeChild) =>
      (() => f) as unknown as Exclude<
        Parameters<typeof launchSettingsForm>[0]["spawnFn"],
        undefined
      >;
    const first = new FakeChild();
    expect(
      launchSettingsForm({
        paths,
        env: trEnv(),
        platform: "win32",
        exe: "settings-test-fixture.exe",
        isGuiExecutable: () => true,
        tab: "settings",
        active,
        pending: async () => [],
        decide: async () => {},
        report: (m) => void reports.push(m),
        spawnFn: mkSpawn(first),
        focusFn: () => true,
      }),
    ).toEqual({ opened: true });
    reports.length = 0;
    const second = new FakeChild();
    expect(
      launchSettingsForm({
        paths,
        env: trEnv(),
        platform: "win32",
        exe: "settings-test-fixture.exe",
        isGuiExecutable: () => true,
        tab: "permissions",
        active,
        pending: async () => [],
        decide: async () => {},
        report: (m) => void reports.push(m),
        spawnFn: mkSpawn(second),
        focusFn: () => true,
      }),
    ).toEqual({ opened: false });
    expect(second.stdinWritten).toBe("");
    expect(reports.join("\n")).toMatch(/zaten açık/);
    expect(reports.join("\n")).not.toMatch(/başarısız|failed/i);
    first.finish('{"action":"cancel"}', 0);
    await tick();
  });

  it("reports focus failure distinctly instead of claiming success", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const reports: string[] = [];
    const active: { current: ChildProcess | null } = { current: null };
    const first = new FakeChild();
    launchSettingsForm({
      paths,
      env: trEnv(),
      platform: "win32",
      exe: "settings-test-fixture.exe",
      isGuiExecutable: () => true,
      tab: "settings",
      active,
      pending: async () => [],
      decide: async () => {},
      report: (m) => void reports.push(m),
      spawnFn: (() => first) as unknown as Exclude<
        Parameters<typeof launchSettingsForm>[0]["spawnFn"],
        undefined
      >,
      focusFn: () => true,
    });
    reports.length = 0;
    const second = new FakeChild();
    launchSettingsForm({
      paths,
      env: trEnv(),
      platform: "win32",
      exe: "settings-test-fixture.exe",
      isGuiExecutable: () => true,
      tab: "settings",
      active,
      pending: async () => [],
      decide: async () => {},
      report: (m) => void reports.push(m),
      spawnFn: (() => second) as unknown as Exclude<
        Parameters<typeof launchSettingsForm>[0]["spawnFn"],
        undefined
      >,
      focusFn: () => false,
    });
    expect(reports.join("\n")).toMatch(/zaten açık/);
    expect(reports.join("\n")).toMatch(/başarısız|failed|fehlgeschlagen/i);
    first.finish('{"action":"cancel"}', 0);
    await tick();
  });

  it("survives ten open/close cycles plus interleaved second opens without locking", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const reports: string[] = [];
    const active: { current: ChildProcess | null } = { current: null };
    const mkSpawn = (f: FakeChild) =>
      (() => f) as unknown as Exclude<
        Parameters<typeof launchSettingsForm>[0]["spawnFn"],
        undefined
      >;
    const tabList = ["settings", "permissions", "approvals", "audit"] as const;
    for (let i = 0; i < 10; i++) {
      const tab = tabList[i % tabList.length] ?? "settings";
      const fake = new FakeChild();
      expect(
        launchSettingsForm({
          paths,
          env: trEnv(),
          platform: "win32",
          exe: "settings-test-fixture.exe",
          isGuiExecutable: () => true,
          tab,
          active,
          pending: async () => [],
          decide: async () => {},
          report: (m) => void reports.push(m),
          spawnFn: mkSpawn(fake),
          focusFn: () => true,
        }),
      ).toEqual({ opened: true });
      // Interleaved duplicate while open must focus, never spawn or lock.
      if (i % 3 === 0) {
        const dup = new FakeChild();
        expect(
          launchSettingsForm({
            paths,
            env: trEnv(),
            platform: "win32",
            exe: "settings-test-fixture.exe",
            isGuiExecutable: () => true,
            tab: "settings",
            active,
            pending: async () => [],
            decide: async () => {},
            report: (m) => void reports.push(m),
            spawnFn: mkSpawn(dup),
            focusFn: () => true,
          }),
        ).toEqual({ opened: false });
        expect(dup.stdinWritten).toBe("");
      }
      for (let k = 0; k < 20 && fake.stdinWrittenAll.length === 0; k++) await tick();
      expect(fake.stdinWrittenAll.join("").length).toBeGreaterThan(0);
      fake.finish('{"action":"cancel"}', 0);
      await tick();
      expect(active.current).toBeNull();
    }
    expect(reports.filter((m) => /zaten açık/.test(m)).length).toBeGreaterThan(0);
    expect(active.current).toBeNull();
  });

  it("surfaces piped stderr detail on malformed child output", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const reports: string[] = [];
    const fake = new FakeChild() as FakeChild & {
      stderr: EventEmitter & { setEncoding: () => void };
    };
    fake.stderr = Object.assign(new EventEmitter(), { setEncoding: () => {} });
    launchSettingsForm({
      paths,
      env: localEnv,
      platform: "win32",
      exe: "settings-test-fixture.exe",
      isGuiExecutable: () => true,
      tab: "settings",
      active: { current: null },
      pending: async () => [],
      decide: async () => {},
      report: (m) => void reports.push(m),
      spawnFn: (() => fake) as unknown as Exclude<
        Parameters<typeof launchSettingsForm>[0]["spawnFn"],
        undefined
      >,
    });
    await tick();
    fake.stderr.emit("data", "settings failed: FormatException");
    fake.finish("not json", 0);
    await tick();
    expect(reports.join("\n")).toMatch(/başarısız|failed|fehlgeschlagen/i);
    expect(reports.join(" ")).toContain("FormatException");
  });

  it("forwards the theme override to the GUI helper instead of hard-coding System", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    for (const theme of [undefined, "Light", "Dark"] as const) {
      const fake = new FakeChild();
      let seenArgs: string[] = [];
      launchSettingsForm({
        paths,
        env: localEnv,
        platform: "win32",
        exe: "settings-test-fixture.exe",
        isGuiExecutable: () => true,
        tab: "settings",
        ...(theme === undefined ? {} : { theme }),
        active: { current: null },
        pending: async () => [],
        decide: async () => {},
        report: () => {},
        spawnFn: ((_exe: string, args: string[]) => {
          seenArgs = args;
          return fake;
        }) as unknown as Exclude<Parameters<typeof launchSettingsForm>[0]["spawnFn"], undefined>,
      });
      expect(seenArgs).toEqual(["--theme", theme ?? "System", "--tab", "settings"]);
      fake.finish('{"action":"cancel"}', 0);
      await tick();
    }
  });

  it("consumes the shown handshake line before applying the result", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const reports: string[] = [];
    const fake = new FakeChild();
    launchSettingsForm({
      paths,
      env: localEnv,
      platform: "win32",
      exe: "settings-test-fixture.exe",
      isGuiExecutable: () => true,
      tab: "settings",
      active: { current: null },
      pending: async () => [],
      decide: async () => {},
      report: (m) => void reports.push(m),
      spawnFn: (() => fake) as unknown as Exclude<
        Parameters<typeof launchSettingsForm>[0]["spawnFn"],
        undefined
      >,
    });
    await tick();
    fake.stdout.emit("data", "shown\n");
    fake.finish('{"action":"cancel"}', 0);
    await tick();
    expect(reports).toEqual([]);
  });

  it("reports a distinct diagnostic when the form never becomes visible", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const reports: string[] = [];
    const fake = new FakeChild();
    launchSettingsForm({
      paths,
      env: localEnv,
      platform: "win32",
      exe: "settings-test-fixture.exe",
      isGuiExecutable: () => true,
      tab: "settings",
      active: { current: null },
      pending: async () => [],
      decide: async () => {},
      report: (m) => void reports.push(m),
      spawnFn: (() => fake) as unknown as Exclude<
        Parameters<typeof launchSettingsForm>[0]["spawnFn"],
        undefined
      >,
    });
    await tick();
    fake.finish("", 0);
    await tick();
    await tick();
    expect(reports.join("\n")).toMatch(/never became visible/);
  });

  it("kills a child that never shows within the startup timeout", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const reports: string[] = [];
    const fake = new FakeChild();
    launchSettingsForm({
      paths,
      env: localEnv,
      platform: "win32",
      exe: "settings-test-fixture.exe",
      isGuiExecutable: () => true,
      tab: "settings",
      active: { current: null },
      pending: async () => [],
      decide: async () => {},
      report: (m) => void reports.push(m),
      spawnFn: (() => fake) as unknown as Exclude<
        Parameters<typeof launchSettingsForm>[0]["spawnFn"],
        undefined
      >,
      startupTimeoutMs: 200,
    });
    await new Promise((r) => setTimeout(r, 450));
    expect(fake.killResult).toBe(true);
    fake.emit("close", 1);
    await tick();
    expect(reports.join(" ")).toContain("did not appear");
  });

  it.runIf(process.platform === "win32" && existsSync(settingsExecutable()))(
    "ships a GUI-subsystem settings executable that validates every tab layout",
    { timeout: 180000 },
    async () => {
      expect(guiProblem(settingsExecutable())).toBeNull();
      const { spawnSync } = await import("node:child_process");
      const { settingsSnapshot: snapFn } = await import(
        "../../../packages/desktop/src/settings-ui.js"
      );
      const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
      // Every tab under every honored theme override (System/Light/Dark).
      for (const theme of ["System", "Light", "Dark"] as const) {
        for (const tab of ["settings", "permissions", "approvals", "audit"] as const) {
          const snapshot = await snapFn(desktopPaths(stateDir), localEnv, {
            initialTab: tab,
            pending: async () => [],
          });
          const input = JSON.stringify(snapshot).replace(
            /[\u007f-\uffff]/g,
            (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
          );
          const r = spawnSync(
            settingsExecutable(),
            ["--validate", "--theme", theme, "--tab", tab],
            {
              input,
              encoding: "utf8",
              timeout: 60000,
              windowsHide: true,
            },
          );
          expect(r.status).toBe(0);
          expect(String(r.stdout ?? "").trim()).toBe("validated");
        }
      }
    },
  );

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

  it("forwards the stored theme to the GUI helper when no override is passed", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    await mkdir(stateDir, { recursive: true });
    await writeFile(
      path.join(stateDir, "ui-prefs.json"),
      JSON.stringify({ language: "system", theme: "Dark" }),
      "utf8",
    );
    const fake = new FakeChild();
    const seenArgs: string[][] = [];
    launchSettingsForm({
      paths,
      env: localEnv,
      platform: "win32",
      exe: "settings-test-fixture.exe",
      isGuiExecutable: () => true,
      tab: "settings",
      active: { current: null },
      pending: async () => [],
      decide: async () => {},
      report: () => {},
      spawnFn: ((exe: string, args: string[]) => {
        void exe;
        seenArgs.push(args);
        return fake;
      }) as unknown as Exclude<Parameters<typeof launchSettingsForm>[0]["spawnFn"], undefined>,
    });
    expect(seenArgs).toEqual([["--theme", "Dark", "--tab", "settings"]]);
    fake.finish('{"action":"cancel"}', 0);
    await tick();
  });

  it("acknowledges a live settings patch and allows retry without closing the form", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { loadUiPrefs } = await import("../../../packages/desktop/src/ui-prefs.js");
    const fake = new FakeChild();
    launchSettingsForm({
      paths: desktopPaths(stateDir),
      env: localEnv,
      platform: "win32",
      exe: "settings-test-fixture.exe",
      isGuiExecutable: () => true,
      tab: "settings",
      active: { current: null },
      pending: async () => [],
      decide: async () => {},
      report: () => {},
      spawnFn: (() => fake) as unknown as Exclude<
        Parameters<typeof launchSettingsForm>[0]["spawnFn"],
        undefined
      >,
    });
    for (let i = 0; i < 40 && fake.stdinWrittenAll.length === 0; i++) await tick();
    fake.stdout.emit("data", "shown\n");
    const send = async (id: string, patch: object) => {
      fake.stdout.emit(
        "data",
        `${JSON.stringify({ request: { id, op: "save-settings", patch } })}\n`,
      );
      for (let i = 0; i < 40; i++) {
        const line = fake.stdinWrittenAll.find((entry) => entry.includes(`"id":"${id}"`));
        if (line) return JSON.parse(line).response as { ok: boolean };
        await tick();
      }
      throw new Error("No save acknowledgement");
    };
    expect(await send("bad-save", { rules: [{ invalid: true }] })).toMatchObject({ ok: false });
    expect(fake.exitCode).toBeNull();
    expect(await send("good-save", { theme: "Dark" })).toMatchObject({ ok: true });
    expect(loadUiPrefs(stateDir).theme).toBe("Dark");
    expect(fake.exitCode).toBeNull();
    fake.finish('{"action":"cancel"}', 0);
    await tick();
  });

  it("dispatches a form lifecycle request to the controller and answers on stdin", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const fake = new FakeChild();
    const acted: string[] = [];
    launchSettingsForm({
      paths,
      env: localEnv,
      platform: "win32",
      exe: "settings-test-fixture.exe",
      isGuiExecutable: () => true,
      tab: "settings",
      active: { current: null },
      pending: async () => [],
      decide: async () => {},
      report: () => {},
      spawnFn: (() => fake) as unknown as Exclude<
        Parameters<typeof launchSettingsForm>[0]["spawnFn"],
        undefined
      >,
      act: (async (op: string) => {
        acted.push(op);
        return { message: "", state: { running: true, ready: true, pending: 0 } };
      }) as never,
    });
    for (let i = 0; i < 40 && fake.stdinWrittenAll.length === 0; i++) await tick();
    expect(fake.stdinWrittenAll.length).toBeGreaterThan(0);
    fake.stdout.emit("data", "shown\n");
    fake.stdout.emit("data", '{"request":{"id":"r1","op":"stop"}}\n');
    await tick();
    await tick();
    expect(acted).toEqual(["stop"]);
    const responses = fake.stdinWrittenAll.filter((l) => l.includes('"response"'));
    expect(responses).toHaveLength(1);
    expect(JSON.parse(responses[0] ?? "").response).toMatchObject({
      id: "r1",
      ok: true,
      state: { running: true, ready: true, pending: 0 },
    });
    fake.finish('{"action":"cancel"}', 0);
    await tick();
  });

  it("rejects unknown lifecycle ops and answers failures without dispatching", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const mkLaunch = (act: Parameters<typeof launchSettingsForm>[0]["act"]) => {
      const fake = new FakeChild();
      launchSettingsForm({
        paths,
        env: localEnv,
        platform: "win32",
        exe: "settings-test-fixture.exe",
        isGuiExecutable: () => true,
        tab: "settings",
        active: { current: null },
        pending: async () => [],
        decide: async () => {},
        report: () => {},
        spawnFn: (() => fake) as unknown as Exclude<
          Parameters<typeof launchSettingsForm>[0]["spawnFn"],
          undefined
        >,
        ...(act === undefined ? {} : { act }),
      });
      return fake;
    };
    const noAct = mkLaunch(undefined);
    for (let i = 0; i < 40 && noAct.stdinWrittenAll.length === 0; i++) await tick();
    noAct.stdout.emit("data", "shown\n");
    noAct.stdout.emit("data", '{"request":{"id":"r2","op":"stop"}}\n');
    await tick();
    await tick();
    let responses = noAct.stdinWrittenAll.filter((l) => l.includes('"response"'));
    expect(responses).toHaveLength(1);
    expect(JSON.parse(responses[0] ?? "").response).toMatchObject({ id: "r2", ok: false });
    noAct.finish('{"action":"cancel"}', 0);
    await tick();

    const throwing = mkLaunch(async () => {
      throw new Error("boom");
    });
    for (let i = 0; i < 40 && throwing.stdinWrittenAll.length === 0; i++) await tick();
    throwing.stdout.emit("data", "shown\n");
    throwing.stdout.emit("data", '{"request":{"id":"r3","op":"stop"}}\n');
    await tick();
    await tick();
    responses = throwing.stdinWrittenAll.filter((l) => l.includes('"response"'));
    expect(responses).toHaveLength(1);
    const parsed = JSON.parse(responses[0] ?? "").response as {
      id: string;
      ok: boolean;
      message: string;
    };
    expect(parsed).toMatchObject({ id: "r3", ok: false });
    expect(parsed.message).toMatch(/boom/);
    throwing.finish('{"action":"cancel"}', 0);
    await tick();

    const unknown = mkLaunch(async () => ({
      message: "",
      state: { running: false, ready: false, pending: 0, transport: "stopped" },
    }));
    for (let i = 0; i < 40 && unknown.stdinWrittenAll.length === 0; i++) await tick();
    unknown.stdout.emit("data", "shown\n");
    unknown.stdout.emit("data", '{"request":{"id":"r4","op":"format"}}\n');
    await tick();
    await tick();
    responses = unknown.stdinWrittenAll.filter((l) => l.includes('"response"'));
    expect(responses).toHaveLength(1);
    expect(JSON.parse(responses[0] ?? "").response).toMatchObject({ id: "r4", ok: false });
    unknown.finish('{"action":"cancel"}', 0);
    await tick();
  });

  it("refreshes the open form with a fresh snapshot on request", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const fake = new FakeChild();
    launchSettingsForm({
      paths,
      env: localEnv,
      platform: "win32",
      exe: "settings-test-fixture.exe",
      isGuiExecutable: () => true,
      tab: "audit",
      active: { current: null },
      pending: async () => [],
      decide: async () => {},
      report: () => {},
      spawnFn: (() => fake) as unknown as Exclude<
        Parameters<typeof launchSettingsForm>[0]["spawnFn"],
        undefined
      >,
      act: (async () => ({
        message: "",
        state: { running: true, ready: true, pending: 0 },
      })) as never,
    });
    for (let i = 0; i < 40 && fake.stdinWrittenAll.length === 0; i++) await tick();
    fake.stdout.emit("data", "shown\n");
    fake.stdout.emit("data", '{"request":{"id":"r5","op":"refresh"}}\n');
    await tick();
    await tick();
    await tick();
    const responses = fake.stdinWrittenAll.filter((l) => l.includes('"response"'));
    expect(responses).toHaveLength(1);
    const parsed = JSON.parse(responses[0] ?? "").response as {
      id: string;
      ok: boolean;
      snapshot: { rules: unknown[]; ui: { brand: string } };
    };
    expect(parsed.id).toBe("r5");
    expect(parsed.ok).toBe(true);
    expect(Array.isArray(parsed.snapshot.rules)).toBe(true);
    expect(parsed.snapshot.ui.brand).toBe("ACKit");
    fake.finish('{"action":"cancel"}', 0);
    await tick();
  });

  it("navigates the open form to the requested tab on second open", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const reports: string[] = [];
    const active: { current: ChildProcess | null } = { current: null };
    const first = new FakeChild();
    launchSettingsForm({
      paths,
      env: trEnv(),
      platform: "win32",
      exe: "settings-test-fixture.exe",
      isGuiExecutable: () => true,
      tab: "settings",
      active,
      pending: async () => [],
      decide: async () => {},
      report: (m) => void reports.push(m),
      spawnFn: (() => first) as unknown as Exclude<
        Parameters<typeof launchSettingsForm>[0]["spawnFn"],
        undefined
      >,
      focusFn: () => true,
    });
    const second = new FakeChild();
    expect(
      launchSettingsForm({
        paths,
        env: trEnv(),
        platform: "win32",
        exe: "settings-test-fixture.exe",
        isGuiExecutable: () => true,
        tab: "permissions",
        active,
        pending: async () => [],
        decide: async () => {},
        report: (m) => void reports.push(m),
        spawnFn: (() => second) as unknown as Exclude<
          Parameters<typeof launchSettingsForm>[0]["spawnFn"],
          undefined
        >,
        focusFn: () => true,
      }),
    ).toEqual({ opened: false });
    expect(second.stdinWrittenAll).toEqual([]);
    expect(first.stdinWrittenAll.filter((l) => l.includes('"navigate"'))).toEqual([
      '{"navigate":{"tab":"permissions"}}\n',
    ]);
    expect(reports.join("\n")).toMatch(/zaten açık/);
    first.finish('{"action":"cancel"}', 0);
    await tick();
  });

  it("ignores malformed request lines without breaking the result", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const reports: string[] = [];
    const fake = new FakeChild();
    launchSettingsForm({
      paths,
      env: localEnv,
      platform: "win32",
      exe: "settings-test-fixture.exe",
      isGuiExecutable: () => true,
      tab: "settings",
      active: { current: null },
      pending: async () => [],
      decide: async () => {},
      report: (m) => void reports.push(m),
      spawnFn: (() => fake) as unknown as Exclude<
        Parameters<typeof launchSettingsForm>[0]["spawnFn"],
        undefined
      >,
    });
    for (let i = 0; i < 40 && fake.stdinWrittenAll.length === 0; i++) await tick();
    fake.stdout.emit("data", "shown\n");
    fake.stdout.emit("data", '{"request":\n');
    await tick();
    fake.finish('{"action":"cancel"}', 0);
    await tick();
    expect(reports).toEqual([]);
  });

  it("dispatches tunnel-connect and tunnel-disconnect through the controller action", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const acted: string[] = [];
    const fake = new FakeChild();
    launchSettingsForm({
      paths,
      env: localEnv,
      platform: "win32",
      exe: "settings-test-fixture.exe",
      isGuiExecutable: () => true,
      tab: "settings",
      active: { current: null },
      pending: async () => [],
      decide: async () => {},
      report: () => {},
      spawnFn: (() => fake) as unknown as Exclude<
        Parameters<typeof launchSettingsForm>[0]["spawnFn"],
        undefined
      >,
      act: (async (op: string) => {
        acted.push(op);
        return {
          message: "",
          state: {
            running: true,
            ready: true,
            pending: 0,
            transport: op === "tunnel-connect" ? "running" : "stopped",
          },
        };
      }) as never,
    });
    for (let i = 0; i < 40 && fake.stdinWrittenAll.length === 0; i++) await tick();
    fake.stdout.emit("data", "shown\n");
    fake.stdout.emit("data", '{"request":{"id":"t1","op":"tunnel-connect"}}\n');
    await tick();
    await tick();
    fake.stdout.emit("data", '{"request":{"id":"t2","op":"tunnel-disconnect"}}\n');
    await tick();
    await tick();
    expect(acted).toEqual(["tunnel-connect", "tunnel-disconnect"]);
    const responses = fake.stdinWrittenAll.filter((l) => l.includes('"response"'));
    expect(responses).toHaveLength(2);
    expect(JSON.parse(responses[0] ?? "").response).toMatchObject({
      id: "t1",
      ok: true,
      state: { transport: "running" },
    });
    expect(JSON.parse(responses[1] ?? "").response).toMatchObject({
      id: "t2",
      ok: true,
      state: { transport: "stopped" },
    });
    fake.finish('{"action":"cancel"}', 0);
    await tick();
  });

  it("answers a failing tunnel action without breaking the result", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const paths = desktopPaths(stateDir);
    const fake = new FakeChild();
    launchSettingsForm({
      paths,
      env: localEnv,
      platform: "win32",
      exe: "settings-test-fixture.exe",
      isGuiExecutable: () => true,
      tab: "settings",
      active: { current: null },
      pending: async () => [],
      decide: async () => {},
      report: () => {},
      spawnFn: (() => fake) as unknown as Exclude<
        Parameters<typeof launchSettingsForm>[0]["spawnFn"],
        undefined
      >,
      act: (async () => {
        throw new Error("no profile");
      }) as never,
    });
    for (let i = 0; i < 40 && fake.stdinWrittenAll.length === 0; i++) await tick();
    fake.stdout.emit("data", "shown\n");
    fake.stdout.emit("data", '{"request":{"id":"t3","op":"tunnel-connect"}}\n');
    await tick();
    await tick();
    const responses = fake.stdinWrittenAll.filter((l) => l.includes('"response"'));
    expect(responses).toHaveLength(1);
    const parsed = JSON.parse(responses[0] ?? "").response as {
      id: string;
      ok: boolean;
      message: string;
    };
    expect(parsed).toMatchObject({ id: "t3", ok: false });
    expect(parsed.message).toMatch(/no profile/);
    fake.finish('{"action":"cancel"}', 0);
    await tick();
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
        exe: "C:\\tools\\node.exe",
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

  it("dispatches revoke ops with target and answers with a fresh snapshot", async () => {
    const { desktopPaths } = await import("../../../packages/desktop/src/lifecycle.js");
    const { addPersistentReadGrant } = await import("@cynrath/ackit-local-tools");
    const paths = desktopPaths(stateDir);
    const root = path.join(dir, "ws2");
    await mkdir(root, { recursive: true });
    const pref = await addPersistentReadGrant(localEnv, root);
    const fake = new FakeChild();
    const acted: Array<{ op: string; target?: string }> = [];
    launchSettingsForm({
      paths,
      env: localEnv,
      platform: "win32",
      exe: "settings-test-fixture.exe",
      isGuiExecutable: () => true,
      tab: "permissions",
      active: { current: null },
      pending: async () => [],
      decide: async () => {},
      report: () => {},
      spawnFn: (() => fake) as unknown as Exclude<
        Parameters<typeof launchSettingsForm>[0]["spawnFn"],
        undefined
      >,
      act: (async (op: string, target?: string) => {
        acted.push({ op, target });
        return { message: "", state: { running: true, ready: true, pending: 0 } };
      }) as never,
    });
    for (let i = 0; i < 40 && fake.stdinWrittenAll.length === 0; i++) await tick();
    fake.stdout.emit("data", "shown\n");
    const send = async (id: string, op: string, target?: string) => {
      const req: Record<string, unknown> = { id, op };
      if (target !== undefined) req["target"] = target;
      fake.stdout.emit("data", `${JSON.stringify({ request: req })}\n`);
      for (let i = 0; i < 40; i++) {
        const line = fake.stdinWrittenAll.find((entry) => entry.includes(`"id":"${id}"`));
        if (line) return JSON.parse(line).response as { ok: boolean; snapshot?: unknown };
        await tick();
      }
      throw new Error(`No acknowledgement for ${id}`);
    };
    // Bad target fails closed without dispatching.
    expect(await send("rv-bad", "remove-read-consent", "persistent:zzz")).toMatchObject({
      ok: false,
    });
    expect(acted).toEqual([]);
    // Revoke-all dispatches and answers with a snapshot carrying consents.
    // (The act mock is a recorder: the stored preference is still present
    // in this form-level test; controller removal is covered in lifecycle.)
    const all = await send("rv-all", "revoke-all-read-grants");
    expect(all).toMatchObject({ ok: true });
    expect(acted).toEqual([{ op: "revoke-all-read-grants", target: undefined }]);
    expect(all.snapshot).toMatchObject({
      readConsents: { persistent: [{ id: pref.id }], blocked: [] },
    });
    // Per-item revoke carries the consent identity to the controller.
    const one = await send("rv-one", "remove-read-consent", `persistent:${pref.id}`);
    expect(one).toMatchObject({ ok: true });
    expect(acted[1]).toEqual({ op: "remove-read-consent", target: `persistent:${pref.id}` });
    expect(one.snapshot).toBeDefined();
    fake.finish('{"action":"cancel"}', 0);
    await tick();
  });
});
