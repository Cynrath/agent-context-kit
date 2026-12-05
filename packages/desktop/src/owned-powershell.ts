import { type ChildProcess, spawn } from "node:child_process";
import path from "node:path";

/**
 * Owned Windows PowerShell launcher (no C# toolchain, no build step).
 *
 * `powershell.exe` ships with Windows; scripts run from an exact argv with
 * `shell: false`, `windowsHide: true` and a restricted environment, so there
 * is no shell interpolation, no console window, and no inherited secrets.
 * Used for narrow OS-only jobs (DPAPI vault, global hotkey registration)
 * that have no cross-platform Node.js equivalent.
 */
export function ownedPowerShellExe(env: NodeJS.ProcessEnv = process.env): string {
  const root = env["SystemRoot"] ?? env["SYSTEMROOT"] ?? "C:\\Windows";
  return path.win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

/**
 * Restricted child environment: only inert system lookup variables pass.
 * Never carries tokens, credentials, paths, or repo state.
 */
export function restrictedEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(([k]) =>
      /^(SYSTEMROOT|WINDIR|PATH|PATHEXT|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|SYSTEMDRIVE|HOMEDRIVE|HOMEPATH|COMSPEC)$/i.test(
        k,
      ),
    ),
  );
}

export type OwnedPowerShellChild = {
  child: ChildProcess;
  /** Resolves once, when the child exits or errors. Never rejects. */
  closed: Promise<{ code: number | null }>;
};

/** Spawn an owned hidden PowerShell with a fixed script (no interpolation). */
export function spawnOwnedPowerShell(
  scriptLines: string[],
  opts: { report?: (line: string) => void } = {},
): OwnedPowerShellChild {
  const report = opts.report ?? (() => {});
  const child = spawn(
    ownedPowerShellExe(),
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", scriptLines.join("\r\n")],
    {
      env: restrictedEnv(),
      windowsHide: true,
      shell: false,
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  let settled = false;
  const closed = new Promise<{ code: number | null }>((resolve) => {
    const done = (code: number | null) => {
      if (settled) return;
      settled = true;
      resolve({ code });
    };
    child.on("error", () => {
      report("Owned PowerShell child failed to start.");
      done(null);
    });
    child.on("close", (code) => done(code ?? null));
  });
  return { child, closed };
}
