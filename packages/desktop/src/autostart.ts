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
 */

import { spawnSync } from "node:child_process";
import { lstat, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LABEL = "com.ackit.desktop";
const REG_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const REG_NAME = "ACKitDesktop";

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

function reg(args: string[]) {
  return spawnSync(
    path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "reg.exe"),
    args,
    { encoding: "utf8", windowsHide: true },
  );
}

/** Read-only: true when the owned ACKit entry is registered. Never writes. */
export async function autostartStatus(): Promise<boolean> {
  const spec = startupSpec();
  if ("registry" in spec && spec.registry) {
    const r = reg(["query", REG_KEY, "/v", REG_NAME]);
    return r.status === 0 && r.stdout.includes(spec.value);
  }
  try {
    return (await readFile(spec.file, "utf8")) === spec.content;
  } catch {
    return false;
  }
}

/** Enable/disable login startup. A foreign entry is never overwritten. */
export async function setAutostart(enabled: boolean): Promise<void> {
  const spec = startupSpec();
  if ("registry" in spec && spec.registry) {
    const old = reg(["query", REG_KEY, "/v", REG_NAME]);
    if (old.status === 0 && !old.stdout.includes(spec.value)) {
      throw new Error("A different startup entry exists; not overwritten");
    }
    if (enabled && old.status !== 0) {
      if (
        reg(["add", REG_KEY, "/v", REG_NAME, "/t", "REG_SZ", "/d", spec.value, "/f"]).status !== 0
      ) {
        throw new Error("Startup registration failed");
      }
    }
    if (!enabled && old.status === 0) {
      if (reg(["delete", REG_KEY, "/v", REG_NAME, "/f"]).status !== 0) {
        throw new Error("Startup removal failed");
      }
    }
    return;
  }
  await mkdir(path.dirname(spec.file), { recursive: true, mode: 0o700 });
  try {
    const s = await lstat(spec.file);
    if (!s.isFile() || s.isSymbolicLink() || (await readFile(spec.file, "utf8")) !== spec.content) {
      throw new Error("A different startup entry exists; not overwritten");
    }
    if (!enabled) await unlink(spec.file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    if (enabled) await writeFile(spec.file, spec.content, { flag: "wx", mode: 0o600 });
  }
}
