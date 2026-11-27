import { describe, expect, it } from "vitest";
import {
  isTrayAction,
  startTray,
  TRAY_ACTIONS,
  trayCommand,
  trayStatus,
} from "../../../packages/desktop/src/tray.js";

describe("ackit desktop tray host", () => {
  it("builds platform commands with ACKit helpers and catalog", () => {
    const win = trayCommand("win32", 1234, "C:\\state\\tray.json", { SystemRoot: "C:\\Windows" });
    expect(win?.exe.endsWith("powershell.exe")).toBe(true);
    expect(win?.args.some((a) => a.endsWith("tray-windows.ps1"))).toBe(true);
    const mac = trayCommand("darwin", 1234, "/tmp/tray.json");
    expect(mac).toEqual({
      exe: "/usr/bin/swift",
      args: [expect.stringContaining("tray-macos.swift"), "1234", "/tmp/tray.json"],
    });
    const linux = trayCommand("linux", 1234, "/tmp/tray.json");
    expect(linux?.exe).toBe("gjs");
    expect(linux?.args[0]).toContain("tray-linux.js");
    expect(trayCommand("sunos", 1234, "/tmp/tray.json")).toBeNull();
  });

  it("advertises only ACKit actions", () => {
    expect([...TRAY_ACTIONS]).toEqual([
      "open",
      "start",
      "stop",
      "restart",
      "approvals",
      "permissions",
      "audit",
      "autostart",
      "update",
      "auto-update",
      "quit",
    ]);
    expect(isTrayAction("quit")).toBe(true);
    expect(isTrayAction("tunnel-start")).toBe(false);
    expect(isTrayAction("open")).toBe(true);
  });

  it("shapes status with bounded messages", () => {
    const shaped = trayStatus({
      ready: true,
      running: true,
      busy: false,
      canRestart: true,
      autostart: true,
      updateEnabled: false,
      updateBusy: false,
      pending: 3,
      trayMessage: { id: "x", text: "y".repeat(500) },
    }) as { pending: number; message: { text: string }; busy: boolean };
    expect(shaped.pending).toBe(3);
    expect(shaped.message.text).toHaveLength(180);
    expect(shaped.busy).toBe(false);
    const busy = trayStatus({
      ready: false,
      running: false,
      busy: false,
      trayActionBusy: true,
    }) as {
      busy: boolean;
    };
    expect(busy.busy).toBe(true);
  });

  it("stays down on unsupported platforms without spawning", async () => {
    const stopped = await startTray({
      dir: "/tmp/ackit-nope",
      status: async () => ({ ready: false, running: false, busy: false }),
      action: () => {},
      platform: "sunos",
    });
    expect(stopped).toBeNull();
  });

  it.runIf(process.platform === "win32")("validates the Windows tray menu headless", async () => {
    const { spawnSync } = await import("node:child_process");
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync((await import("node:path")).join(tmpdir(), "ackit-tray-"));
    try {
      const script = (await import("node:path")).resolve("packages/desktop/tray/tray-windows.ps1");
      const r = spawnSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          script,
          "-ParentPid",
          String(process.pid),
          "-StateFile",
          (await import("node:path")).join(dir, "state.json"),
          "-ValidateOnly",
        ],
        { encoding: "utf8", timeout: 60000, windowsHide: true },
      );
      expect(`${r.stdout}`.trim()).toBe("validated");
      expect(r.status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
