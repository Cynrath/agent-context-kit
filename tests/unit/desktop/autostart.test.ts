import { describe, expect, it } from "vitest";
import { autostartStatus, startupSpec } from "../../../packages/desktop/src/autostart.js";

describe("ackit desktop login startup (owned entries only)", () => {
  it("builds an ACKit-owned entry per platform without touching live state", () => {
    const win = startupSpec("win32", "C:\\Users\\fixture", "C:\\node.exe", "C:\\cli.js");
    expect(win).toEqual({
      registry: true,
      value: '"C:\\node.exe" "C:\\cli.js" "launch" "--no-tray"',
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
});
