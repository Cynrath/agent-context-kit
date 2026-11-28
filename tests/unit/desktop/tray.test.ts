import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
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

  it("ships Windows tray hosts as UTF-8 with BOM for PowerShell 5.1", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const trayDir = path.resolve(here, "../../../packages/desktop/tray");
    for (const name of ["tray-windows.ps1", "brand.ps1"]) {
      const bytes = readFileSync(path.join(trayDir, name));
      expect(bytes[0]).toBe(0xef);
      expect(bytes[1]).toBe(0xbb);
      expect(bytes[2]).toBe(0xbf);
      const text = bytes.subarray(3).toString("utf8");
      expect(text).not.toContain("�");
    }
  });

  it("resolves every WinForms Turkish literal through the offline catalog", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const trayDir = path.resolve(here, "../../../packages/desktop/tray");
    const script = readFileSync(path.join(trayDir, "tray-windows.ps1"), "utf8");
    const catalog = JSON.parse(
      readFileSync(path.resolve(trayDir, "../assets/locales/catalog.json"), "utf8"),
    ) as { strings: Record<string, Record<string, string>> };
    // Literals passed to T '…' / Add-Action '…' must exist as catalog keys,
    // otherwise PowerShell 5.1 falls back to the (mojibake) key itself.
    const literals = [
      ...script.matchAll(/T\s+'([^']+)'/g),
      ...script.matchAll(/Add-Action\s+'([^']+)'/g),
    ].map((m) => m[1] as string);
    expect(literals.length).toBeGreaterThan(10);
    for (const key of new Set(literals)) {
      expect(catalog.strings["tr"]?.[key], `missing tr catalog key: ${key}`).toBeDefined();
      expect(catalog.strings["en"]?.[key], `missing en catalog key: ${key}`).toBeDefined();
      expect(catalog.strings["de"]?.[key], `missing de catalog key: ${key}`).toBeDefined();
    }
    for (const expected of [
      "Bağlantı",
      "Hazır",
      "Başlat",
      "İzinler",
      "Güncelle",
      "Tamamen çık",
      "Bekleyen onaylar",
    ]) {
      expect(script).toContain(expected);
    }
    // The host must honor the catalog override instead of a fixed relative path only.
    expect(script).toContain("ACKIT_DESKTOP_UI_CATALOG");
    expect(script).toContain("-Encoding UTF8");
    // Double-click must dispatch the same verified open path as the menu.
    expect(script).toContain("Add_DoubleClick");
    expect(script).toContain("[Console]::WriteLine('open')");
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
