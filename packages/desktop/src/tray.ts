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

import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { refreshSystemUi, t } from "./locale.js";
import { loadUiPrefs } from "./ui-prefs.js";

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

export type TrayUiState = "starting" | "ready" | "failed" | "unavailable";

export type TrayHandle = {
  stop: () => Promise<void>;
  /** Resolves when the helper handshake settles; never rejects. */
  whenReady: Promise<TrayUiState>;
  /** Current UI liveness, distinct from broker readiness. */
  uiState: () => TrayUiState;
};

/** Test seam: override process spawn in unit tests. Defaults to child_process.spawn. */
export type TraySpawnFn = (
  exe: string,
  args: string[],
  options: { env: NodeJS.ProcessEnv; windowsHide: boolean; stdio: ["ignore", "pipe", "pipe"] },
) => ChildProcess;

export async function startTray(options: {
  dir: string;
  status: () => Promise<TrayState> | TrayState;
  action: (action: TrayAction) => Promise<void> | void;
  report?: (message: string) => void;
  platform?: string;
  /** Bounded helper-startup wait before the UI is reported failed. Defaults to 30000. */
  startupTimeoutMs?: number;
  spawnFn?: TraySpawnFn;
}): Promise<TrayHandle | null> {
  const {
    dir,
    status,
    action,
    report = () => {},
    platform = process.platform,
    startupTimeoutMs = 30000,
    spawnFn = (exe, args, spawnOptions) => spawn(exe, args, spawnOptions),
  } = options;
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
  let uiState: TrayUiState = "starting";
  let publishFailures = 0;
  let stderrTail = "";
  // Last pre-ready helper line (e.g. `tray-boot`): attached to the startup
  // timeout report so a silent helper can be localized without guessing.
  let startupNote = "";
  let settle: (state: TrayUiState) => void = () => {};
  const whenReady = new Promise<TrayUiState>((resolve) => {
    settle = resolve;
  });
  const setUiState = (next: TrayUiState) => {
    if (uiState === "starting") {
      uiState = next;
      settle(next);
    } else {
      uiState = next;
    }
  };
  const env: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(process.env).filter(([k]) =>
      /^(SYSTEMROOT|WINDIR|SYSTEMDRIVE|PATH|PATHEXT|TEMP|TMP|LOCALAPPDATA|APPDATA|USERPROFILE|HOMEDRIVE|HOMEPATH|HOME|COMSPEC|PROGRAMDATA|LANG|LC_ALL|DISPLAY|WAYLAND_DISPLAY|XDG_RUNTIME_DIR|XDG_DATA_DIRS|XDG_CURRENT_DESKTOP|DBUS_SESSION_BUS_ADDRESS|XAUTHORITY|TMPDIR)$/i.test(
        k,
      ),
    ),
  );
  env["ACKIT_DESKTOP_UI_LANGUAGE"] = refreshSystemUi(loadUiPrefs(dir)).language;
  env["ACKIT_DESKTOP_UI_CATALOG"] = path.resolve(here, "..", "assets", "locales", "catalog.json");
  const child = spawnFn(spec.exe, spec.args, {
    env,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const stop = async () => {
    if (closed) return;
    closed = true;
    if (uiState === "starting") setUiState("failed");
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
    let op = "write";
    try {
      const payload = JSON.stringify(trayStatus(await status()));
      // Bounded retries for transient Windows sharing/AV/indexer races; the
      // PowerShell reader may hold the file while we rename over it. 4
      // attempts with 25→100ms backoff keep the writer fail-closed but
      // tolerant of loaded-runner contention. Same atomic tmp+rename, same
      // 0o600, same bounded messages. (The CI windows soak failure surfaced
      // at helper startup, not here; the soak test now uses the production
      // 30 s startup budget instead of a tighter 15 s.)
      for (let attempt = 0; ; attempt += 1) {
        try {
          op = "write";
          await fs.writeFile(tmp, payload, { mode: 0o600 });
          if (!closed) {
            op = "rename";
            await fs.rename(tmp, file);
          }
          break;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code ?? "";
          const transient =
            code === "EPERM" || code === "EBUSY" || code === "EACCES" || code === "EMFILE";
          if (transient && attempt < 4 && !closed) {
            op = "retry-write";
            await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
            continue;
          }
          (error as { publishOp?: string }).publishOp = op;
          throw error;
        }
      }
      if (publishFailures > 0) {
        // Recovery is recorded once, like the first failure: a silent reset
        // would hide flapping between failing and healthy states.
        publishFailures = 0;
        report(t("Tray state publication recovered"));
      }
    } catch (error) {
      publishFailures += 1;
      if (publishFailures === 1) {
        const err = error as NodeJS.ErrnoException & { publishOp?: unknown };
        const code = typeof err.code === "string" ? err.code : "unknown";
        const opTag = typeof err.publishOp === "string" && err.publishOp ? err.publishOp : op;
        const msg = (err.message ?? "").replace(/\s+/g, " ").slice(0, 120);
        report(
          `${t("Tray state publication failing; use the CLI")} (${opTag}:${code})${msg ? ` ${msg}` : ""}`.slice(
            0,
            300,
          ),
        );
      }
    } finally {
      await fs.unlink(tmp).catch(() => {});
      updating = false;
    }
  };
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    buffer += chunk;
    if (buffer.length > 4096) {
      report(t("Tray output overflow; use the CLI"));
      void stop();
      return;
    }
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line === "ready") {
        setUiState("ready");
        report(t("System tray ready"));
      } else if (line === "tray-error") {
        report(t("Tray helper reported an error; use the CLI for details"));
      } else if (uiState === "starting" && line !== "") {
        // Pre-ready progress (e.g. `tray-boot`): not user-facing, but kept
        // for the startup-timeout diagnostic below.
        startupNote = line.slice(0, 80);
      } else if (uiState === "ready" && isTrayAction(line) && !closed) {
        Promise.resolve(action(line)).catch(() => report(t("Tray action failed; use the CLI")));
      }
      newline = buffer.indexOf("\n");
    }
  });
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    stderrTail = `${stderrTail}${chunk}`.slice(-2048);
  });
  const finishWithError = (message: string) => {
    if (stderrTail.trim() !== "") report(`${message}: ${stderrTail.trim().slice(0, 500)}`);
    else report(message);
    setUiState("failed");
    void stop();
  };
  child.on("error", () => {
    finishWithError(t("System tray unavailable; use the CLI"));
  });
  child.on("exit", () => {
    if (!closed) {
      finishWithError(t("System tray closed; use the CLI"));
    }
  });
  const timer = setInterval(() => void update(), 1000);
  timer.unref();
  const startup = setTimeout(() => {
    if (uiState === "starting") {
      const note = startupNote !== "" ? ` (last: ${startupNote})` : " (no helper output)";
      finishWithError(`${t("System tray startup timed out; use the CLI")}${note}`);
    }
  }, startupTimeoutMs);
  startup.unref();
  await update();
  return { stop, whenReady, uiState: () => uiState };
}
