/**
 * ACKit Desktop login startup (opt-in, owned entries only).
 *
 * Ported from the reviewed `chatgpt-local-mcp` `control/autostart.mjs`
 * (MIT, Eduard Ruzga and Desktop Commander Contributors). Deliberate
 * differences (ADR-0036):
 * - identity is ACKit (`com.ackit.desktop`, `ACKitDesktop`,
 *   `ackit-desktop.desktop`, `ACKit Desktop`); the entry launches
 *   the usable tray app detached (`ackit-desktop start`, tray enabled,
 *   no visible console), never headless `--no-tray`;
 * - a foreign pre-existing entry is never overwritten or removed.
 *
 * Status reads never block the event loop: the Windows `reg.exe` query runs
 * as an async child with a bounded timeout and a short TTL cache, so the
 * per-tick `autostartStatus()` call from the tray/status path stays
 * non-blocking. Timeouts and errors return a defined fallback (`false`, or
 * the fresh cached value) without throwing; callers already treat a
 * rejection as disabled.
 */

import { spawn } from "node:child_process";
import { lstat, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LABEL = "com.ackit.desktop";
const REG_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const REG_NAME = "ACKitDesktop";

/** Bounded `reg.exe` read: async so tray/status ticks never block. */
export const REG_TIMEOUT_MS = 5000;
/** Short TTL so repeated tray ticks share one query result. */
export const REG_CACHE_TTL_MS = 8000;

export function cliEntry(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "cli.js");
}

export function startupSpec(
  platform: NodeJS.Platform | string = process.platform,
  home: string = os.homedir(),
  nodeExe: string = process.execPath,
  entry: string = cliEntry(),
): { registry: true; value: string } | { registry?: undefined; file: string; content: string } {
  const args = [nodeExe, entry, "start"];
  if (platform === "win32") {
    return { registry: true, value: args.map((x) => `"${x.replaceAll('"', "")}"`).join(" ") };
  }
  if (platform === "darwin") {
    const xml = (s: string) =>
      s
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&apos;");
    return {
      // POSIX separators: this entry is consumed on macOS regardless of the authoring host.
      file: path.posix.join(home, "Library", "LaunchAgents", `${LABEL}.plist`),
      content:
        '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>Label</key><string>' +
        LABEL +
        "</string><key>ProgramArguments</key><array>" +
        args.map((x) => `<string>${xml(x)}</string>`).join("") +
        "</array><key>RunAtLoad</key><true/></dict></plist>\n",
    };
  }
  if (platform === "linux") {
    const desktop = (s: string) =>
      `"${s.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("$", "\\$").replaceAll("`", "\\`").replaceAll("%", "%%")}"`;
    return {
      // POSIX separators: this entry is consumed on Linux regardless of the authoring host.
      file: path.posix.join(home, ".config", "autostart", "ackit-desktop.desktop"),
      content: `[Desktop Entry]\nType=Application\nName=ACKit Desktop\nExec=${args.map(desktop).join(" ")}\nTerminal=false\nX-GNOME-Autostart-enabled=true\n`,
    };
  }
  throw new Error("Unsupported OS");
}

export type RegResult = { status: number | null; stdout: string };

function regExePath(): string {
  return path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "reg.exe");
}

/**
 * Run `reg.exe` with exact argv, `windowsHide: true`, and a bounded timeout.
 * Never rejects: timeouts and spawn errors resolve with `status: null` so the
 * caller can fall back to the cache or `false` without throwing.
 */
function runRegQuery(args: string[], timeoutMs: number = REG_TIMEOUT_MS): Promise<RegResult> {
  return new Promise((resolve) => {
    let stdout = "";
    let settled = false;
    let child: ReturnType<typeof spawn>;
    try {
      // Exact argv, no shell; GUI-subsystem callers must never flash a console.
      child = spawn(regExePath(), args, {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      resolve({ status: null, stdout: "" });
      return;
    }
    const timer = setTimeout(
      () => {
        if (settled) return;
        settled = true;
        try {
          child.kill();
        } catch {
          // Owned child cleanup is best-effort on timeout.
        }
        resolve({ status: null, stdout });
      },
      Math.max(1, timeoutMs),
    );
    if (typeof timer.unref === "function") timer.unref();
    const done = (status: number | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ status, stdout });
    };
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
      if (stdout.length > 65536) stdout = stdout.slice(0, 65536);
    });
    // Drain stderr so a verbose helper cannot backpressure the pipe.
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", () => {});
    child.on("error", () => {
      done(null);
    });
    child.on("close", (code) => {
      done(typeof code === "number" ? code : null);
    });
  });
}

type StatusCache = { value: boolean; at: number; spec: string };
let statusCache: StatusCache | null = null;
let inflight: Promise<boolean> | null = null;

/** Test seam: reset the TTL cache and any shared in-flight read. */
export function _clearAutostartCacheForTest(): void {
  statusCache = null;
  inflight = null;
}

export type AutostartStatusOptions = {
  platform?: NodeJS.Platform | string;
  home?: string;
  nodeExe?: string;
  entry?: string;
  now?: () => number;
  timeoutMs?: number;
  /** Injected `reg.exe` query (exact argv still enforced by the caller). */
  queryReg?: (args: string[]) => Promise<RegResult>;
};

function withTimeout<T>(work: Promise<T>, timeoutMs: number, onTimeout: () => T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(
      () => {
        resolve(onTimeout());
      },
      Math.max(1, timeoutMs),
    );
    if (typeof (timer as unknown as { unref?: () => void }).unref === "function") {
      (timer as unknown as { unref: () => void }).unref();
    }
  });
  return Promise.race([work, timeout]).then(
    (value) => {
      if (timer) clearTimeout(timer);
      return value;
    },
    (error) => {
      if (timer) clearTimeout(timer);
      throw error;
    },
  );
}

/** Read-only: true when the owned ACKit entry is registered. Never writes. */
export async function autostartStatus(options: AutostartStatusOptions = {}): Promise<boolean> {
  const nowFn = options.now ?? Date.now;
  const spec = startupSpec(
    options.platform ?? process.platform,
    options.home ?? os.homedir(),
    options.nodeExe ?? process.execPath,
    options.entry ?? cliEntry(),
  );
  if (!("registry" in spec && spec.registry)) {
    try {
      return (await readFile(spec.file, "utf8")) === spec.content;
    } catch {
      return false;
    }
  }
  const now = nowFn();
  if (statusCache && statusCache.spec === spec.value && now - statusCache.at < REG_CACHE_TTL_MS) {
    return statusCache.value;
  }
  if (inflight) return inflight;
  const timeoutMs = options.timeoutMs ?? REG_TIMEOUT_MS;
  const query =
    options.queryReg ?? ((args: string[]): Promise<RegResult> => runRegQuery(args, timeoutMs));
  const work: Promise<boolean> = (async (): Promise<boolean> => {
    try {
      // The injected seam is still bounded so a slow fake cannot hang ticks.
      const r = await withTimeout(query(["query", REG_KEY, "/v", REG_NAME]), timeoutMs, () => ({
        status: null,
        stdout: "",
      }));
      if (r.status === null) {
        const at = nowFn();
        if (
          statusCache &&
          statusCache.spec === spec.value &&
          at - statusCache.at < REG_CACHE_TTL_MS
        ) {
          return statusCache.value;
        }
        return false;
      }
      const value = r.status === 0 && r.stdout.includes(spec.value);
      statusCache = { value, at: nowFn(), spec: spec.value };
      return value;
    } catch {
      const at = nowFn();
      if (
        statusCache &&
        statusCache.spec === spec.value &&
        at - statusCache.at < REG_CACHE_TTL_MS
      ) {
        return statusCache.value;
      }
      return false;
    } finally {
      inflight = null;
    }
  })();
  inflight = work;
  return work;
}

export type SetAutostartOptions = {
  timeoutMs?: number;
  queryReg?: (args: string[]) => Promise<RegResult>;
};

/** Enable/disable login startup. A foreign entry is never overwritten. */
export async function setAutostart(
  enabled: boolean,
  options: SetAutostartOptions = {},
): Promise<void> {
  const spec = startupSpec();
  if (!("registry" in spec && spec.registry)) {
    await mkdir(path.dirname(spec.file), { recursive: true, mode: 0o700 });
    try {
      const s = await lstat(spec.file);
      if (
        !s.isFile() ||
        s.isSymbolicLink() ||
        (await readFile(spec.file, "utf8")) !== spec.content
      ) {
        throw new Error("A different startup entry exists; not overwritten");
      }
      if (!enabled) await unlink(spec.file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      if (enabled) await writeFile(spec.file, spec.content, { flag: "wx", mode: 0o600 });
    }
    return;
  }
  const timeoutMs = options.timeoutMs ?? REG_TIMEOUT_MS;
  const query =
    options.queryReg ?? ((args: string[]): Promise<RegResult> => runRegQuery(args, timeoutMs));
  const bounded = (args: string[]): Promise<RegResult> =>
    withTimeout(query(args), timeoutMs, () => ({ status: null, stdout: "" }));
  const old = await bounded(["query", REG_KEY, "/v", REG_NAME]);
  if (old.status === null) throw new Error("Startup status check timed out");
  if (old.status === 0 && !old.stdout.includes(spec.value)) {
    throw new Error("A different startup entry exists; not overwritten");
  }
  if (enabled && old.status !== 0) {
    const added = await bounded([
      "add",
      REG_KEY,
      "/v",
      REG_NAME,
      "/t",
      "REG_SZ",
      "/d",
      spec.value,
      "/f",
    ]);
    if (added.status !== 0) {
      throw new Error("Startup registration failed");
    }
  }
  if (!enabled && old.status === 0) {
    const removed = await bounded(["delete", REG_KEY, "/v", REG_NAME, "/f"]);
    if (removed.status !== 0) {
      throw new Error("Startup removal failed");
    }
  }
}
