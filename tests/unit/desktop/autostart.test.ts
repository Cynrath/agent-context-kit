import { describe, expect, it } from "vitest";
import {
  _clearAutostartCacheForTest,
  autostartStatus,
  startupSpec,
} from "../../../packages/desktop/src/autostart.js";

describe("ackit desktop login startup (owned entries only)", () => {
  it("builds an ACKit-owned entry per platform without touching live state", () => {
    const win = startupSpec("win32", "C:\\Users\\fixture", "C:\\node.exe", "C:\\cli.js");
    expect(win).toEqual({
      registry: true,
      value: '"C:\\node.exe" "C:\\cli.js" "start"',
    });
    const mac = startupSpec("darwin", "/Users/fixture", "/usr/local/bin/node", "/opt/cli.js");
    if ("registry" in mac) throw new Error("expected a file entry");
    expect(mac.file).toBe("/Users/fixture/Library/LaunchAgents/com.ackit.desktop.plist");
    expect(mac.content).toContain("com.ackit.desktop");
    expect(mac.content).not.toContain("chatgpt");
    const linux = startupSpec("linux", "/home/fixture", "/usr/bin/node", "/opt/cli.js");
    if ("registry" in linux) throw new Error("expected a file entry");
    expect(linux.file).toBe("/home/fixture/.config/autostart/ackit-desktop.desktop");
    expect(linux.content).toContain("Name=ACKit Desktop");
    expect(linux.content).not.toContain("ChatGPT");
    expect(() => startupSpec("sunos")).toThrow(/Unsupported OS/);
  });

  it("reads startup status without writing", async () => {
    expect(typeof (await autostartStatus())).toBe("boolean");
  });

  it("status path does not block the event loop while a slow reg query is in flight", async () => {
    _clearAutostartCacheForTest();
    const owned = '"C:\\node.exe" "C:\\cli.js" "start"';
    const slowQuery = () =>
      new Promise<{ status: number | null; stdout: string }>((resolve) => {
        setTimeout(() => resolve({ status: 0, stdout: owned }), 300);
      });
    let timerFired = false;
    const timer = setTimeout(() => {
      timerFired = true;
    }, 50);
    const result = await autostartStatus({
      platform: "win32",
      home: "C:\\Users\\fixture",
      nodeExe: "C:\\node.exe",
      entry: "C:\\cli.js",
      queryReg: slowQuery,
      timeoutMs: 5000,
    });
    clearTimeout(timer);
    // A blocking spawnSync status read would stall the timer; the bounded
    // async read lets it fire first.
    expect(timerFired).toBe(true);
    expect(result).toBe(true);
    _clearAutostartCacheForTest();
  });

  it("status timeout returns a defined fallback without throwing", async () => {
    _clearAutostartCacheForTest();
    const hangingQuery = () =>
      new Promise<{ status: number | null; stdout: string }>(() => {
        // Never settles: the injected timeout must bound it.
      });
    const start = Date.now();
    const result = await autostartStatus({
      platform: "win32",
      home: "C:\\Users\\fixture",
      nodeExe: "C:\\node.exe",
      entry: "C:\\cli.js",
      queryReg: hangingQuery,
      timeoutMs: 50,
    });
    const elapsed = Date.now() - start;
    expect(result).toBe(false);
    expect(elapsed).toBeLessThan(2000);
    _clearAutostartCacheForTest();
  });

  it("status caches a fresh result within the TTL window", async () => {
    _clearAutostartCacheForTest();
    const owned = '"C:\\node.exe" "C:\\cli.js" "start"';
    let calls = 0;
    const countingQuery = async (): Promise<{ status: number | null; stdout: string }> => {
      calls += 1;
      return { status: 0, stdout: owned };
    };
    const shared = {
      platform: "win32" as const,
      home: "C:\\Users\\fixture",
      nodeExe: "C:\\node.exe",
      entry: "C:\\cli.js",
      queryReg: countingQuery,
    };
    expect(await autostartStatus(shared)).toBe(true);
    expect(await autostartStatus(shared)).toBe(true);
    // The second read within the short TTL must reuse the cache.
    expect(calls).toBe(1);
    _clearAutostartCacheForTest();
  });
});
