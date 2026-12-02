import { spawn } from "node:child_process";
import { isGuiExecutable, safeNativeEnv, settingsExecutable } from "./native-build.js";

/** The browser cannot expose a real local path. Use the existing owned GUI helper. */
export async function pickWorkspaceFolder(start: string | null): Promise<string | null> {
  if (process.platform !== "win32") {
    throw new Error("Enter the absolute folder path on this platform");
  }
  const exe = settingsExecutable();
  if (!isGuiExecutable(exe)) throw new Error("Native folder picker unavailable");
  return new Promise<string | null>((resolve, reject) => {
    const child = spawn(exe, ["--pick-folder"], {
      env: safeNativeEnv(),
      windowsHide: false,
      shell: false,
      stdio: ["pipe", "pipe", "ignore"],
    });
    let output = "";
    let done = false;
    const finish = (error: Error | null, value: string | null = null): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
    const fail = () => finish(new Error("Native folder picker failed"));
    const timer = setTimeout(() => {
      child.kill();
      fail();
    }, 120000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      output += chunk;
      if (output.length > 32768) {
        child.kill();
        fail();
      }
    });
    child.stdin.on("error", fail);
    child.on("error", fail);
    child.on("close", (code) => {
      try {
        const value: unknown = JSON.parse(output);
        if (code !== 0 || (value !== null && typeof value !== "string")) throw new Error();
        finish(null, value);
      } catch {
        fail();
      }
    });
    child.stdin.end(
      `${JSON.stringify({ start }).replace(
        /[\u007f-\uffff]/g,
        (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
      )}\n`,
    );
  });
}
