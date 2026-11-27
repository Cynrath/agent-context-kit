/**
 * ACKit Desktop system tray host (platform-isolated).
 *
 * Ported from the reviewed `chatgpt-local-mcp` `control/tray.mjs`
 * (MIT, Eduard Ruzga and Desktop Commander Contributors). Deliberate
 * differences (ADR-0036):
 * - helpers live under `packages/desktop/tray/` (`tray-windows.ps1`,
 *   `brand.ps1`, `tray-macos.swift`, `tray-linux.js`); the standalone
 *   installation is never consulted;
 * - UI language/catalog come from `ACKIT_DESKTOP_UI_LANGUAGE` /
 *   `ACKIT_DESKTOP_UI_CATALOG`; tunnel and web-panel actions are replaced by
 *   ACKit Desktop controls (`open` = settings summary, `permissions`,
 *   `audit`); no hosted transport, provider credentials, or network;
 * - `platform` is injectable so the unsupported-platform path is
 *   unit-testable without spawning a tray.
 */

import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { systemUi, t } from "./locale.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const trayDir = path.resolve(here, "..", "tray");

export const TRAY_ACTIONS = [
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
] as const;

export type TrayAction = (typeof TRAY_ACTIONS)[number];

export function isTrayAction(value: string): value is TrayAction {
  return (TRAY_ACTIONS as readonly string[]).includes(value);
}

export function trayCommand(
  platform: NodeJS.Platform | string,
  pid: number,
  file: string,
  env: NodeJS.ProcessEnv = process.env,
): { exe: string; args: string[] } | null {
  if (platform === "win32") {
    return {
      exe: path.win32.join(
        env["SystemRoot"] ?? env["SYSTEMROOT"] ?? "C:\\Windows",
        "System32",
        "WindowsPowerShell",
        "v1.0",
        "powershell.exe",
      ),
      args: [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-STA",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        path.join(trayDir, "tray-windows.ps1"),
        "-ParentPid",
        String(pid),
        "-StateFile",
        file,
      ],
    };
  }
  if (platform === "darwin") {
    return {
      exe: "/usr/bin/swift",
      args: [path.join(trayDir, "tray-macos.swift"), String(pid), file],
    };
  }
  if (platform === "linux") {
    return { exe: "gjs", args: [path.join(trayDir, "tray-linux.js"), String(pid), file] };
  }
  return null;
}

export type TrayState = {
  ready: boolean;
  running: boolean;
  busy: boolean;
  client?: boolean;
  canRestart?: boolean;
  autostart?: boolean;
  updateEnabled?: boolean;
  updateBusy?: boolean;
  trayActionBusy?: boolean;
  pending?: number;
  trayMessage?: { id: string; text: string };
};

export function trayStatus(s: TrayState): Record<string, unknown> {
  return {
    ready: !!s.ready,
    running: !!s.running,
    busy: !!s.busy || !!s.trayActionBusy || !!s.updateBusy,
    ...(s.client === undefined ? {} : { client: !!s.client }),
    canRestart: !!s.canRestart,
    autostart: !!s.autostart,
    updateEnabled: !!s.updateEnabled,
    updateBusy: !!s.updateBusy,
    pending: typeof s.pending === "number" && Number.isSafeInteger(s.pending) ? s.pending : 0,
    ...(s.trayMessage
      ? {
          message: { id: String(s.trayMessage.id), text: String(s.trayMessage.text).slice(0, 180) },
        }
      : {}),
  };
}

export async function startTray(options: {
  dir: string;
  status: () => Promise<TrayState> | TrayState;
  action: (action: TrayAction) => Promise<void> | void;
  report?: (message: string) => void;
  platform?: string;
}): Promise<{ stop: () => Promise<void> } | null> {
  const { dir, status, action, report = () => {}, platform = process.platform } = options;
  if (platform === "linux" && !process.env["DISPLAY"] && !process.env["WAYLAND_DISPLAY"])
    return null;
  if (
    platform === "darwin" &&
    spawnSync("/usr/bin/xcode-select", ["-p"], { stdio: "ignore" }).status !== 0
  ) {
    return null;
  }
  const file = path.join(dir, `tray-${randomBytes(12).toString("hex")}.json`);
  const spec = trayCommand(platform, process.pid, file);
  if (!spec) return null;
  let closed = false;
  let updating = false;
  let buffer = "";
  let ready = false;
  const env: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(process.env).filter(([k]) =>
      /^(SYSTEMROOT|WINDIR|SYSTEMDRIVE|PATH|PATHEXT|TEMP|TMP|LOCALAPPDATA|APPDATA|USERPROFILE|HOMEDRIVE|HOMEPATH|HOME|COMSPEC|PROGRAMDATA|LANG|LC_ALL|DISPLAY|WAYLAND_DISPLAY|XDG_RUNTIME_DIR|XDG_DATA_DIRS|XDG_CURRENT_DESKTOP|DBUS_SESSION_BUS_ADDRESS|XAUTHORITY|TMPDIR)$/i.test(
        k,
      ),
    ),
  );
  env["ACKIT_DESKTOP_UI_LANGUAGE"] = systemUi().language;
  env["ACKIT_DESKTOP_UI_CATALOG"] = path.resolve(here, "..", "assets", "locales", "catalog.json");
  const child = spawn(spec.exe, spec.args, {
    env,
    windowsHide: true,
    stdio: ["ignore", "pipe", "ignore"],
  });
  const stop = async () => {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    clearTimeout(startup);
    try {
      child.kill();
    } catch {
      // Owned tray cleanup is best-effort.
    }
    while (updating) await new Promise((r) => setTimeout(r, 20));
    await fs.unlink(file).catch(() => {});
  };
  const update = async () => {
    if (closed || updating) return;
    updating = true;
    const tmp = `${file}.tmp`;
    try {
      await fs.writeFile(tmp, JSON.stringify(trayStatus(await status())), { mode: 0o600 });
      if (!closed) await fs.rename(tmp, file);
    } catch {
      // Owned state publication is best-effort; the next tick retries.
    } finally {
      await fs.unlink(tmp).catch(() => {});
      updating = false;
    }
  };
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    if (buffer.length > 4096) {
      void stop();
      return;
    }
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line === "ready") {
        ready = true;
        report(t("System tray ready"));
      } else if (ready && isTrayAction(line) && !closed) {
        Promise.resolve(action(line)).catch(() => report(t("Tray action failed; use the CLI")));
      }
      newline = buffer.indexOf("\n");
    }
  });
  child.on("error", () => {
    report(t("System tray unavailable; use the CLI"));
    void stop();
  });
  child.on("exit", () => {
    if (!closed) {
      report(t("System tray closed; use the CLI"));
      void stop();
    }
  });
  const timer = setInterval(() => void update(), 1000);
  timer.unref();
  const startup = setTimeout(() => {
    if (!ready) {
      report(t("System tray startup timed out; use the CLI"));
      void stop();
    }
  }, 30000);
  startup.unref();
  await update();
  return { stop };
}
