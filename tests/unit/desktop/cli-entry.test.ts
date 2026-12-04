import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ENTRY = path.resolve("packages/desktop/dist/cli.js");

describe("ackit-desktop bin entrypoint", () => {
  it.runIf(existsSync(ENTRY))("prints help and exits 0 when invoked as a program", () => {
    const r = spawnSync(process.execPath, [ENTRY, "--help"], {
      encoding: "utf8",
      timeout: 30000,
      windowsHide: true,
    });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("Usage: ackit-desktop");
  });

  it("stays side-effect free on library import", async () => {
    const { runDesktopCli } = await import("../../../packages/desktop/src/cli.js");
    expect(typeof runDesktopCli).toBe("function");
  });

  it("documents approve-ui usage without opening any window", async () => {
    const { runDesktopCli } = await import("../../../packages/desktop/src/cli.js");
    const lines: string[] = [];
    const out = (line: string): void => void lines.push(line);
    expect(await runDesktopCli(["approve-ui", "--help"], { out })).toBe(0);
    expect(lines.join("\n")).toContain("approve-ui [--demo]");
  });

  it("rejects unknown commands with usage and exit 2", async () => {
    const { runDesktopCli } = await import("../../../packages/desktop/src/cli.js");
    const lines: string[] = [];
    const out = (line: string): void => void lines.push(line);
    expect(await runDesktopCli(["no-such-command"], { out })).toBe(2);
    expect(lines.join("\n")).toContain("Usage: ackit-desktop");
  });

  it("refuses malformed supervise-handoff argv without side effects", async () => {
    const { runDesktopCli } = await import("../../../packages/desktop/src/cli.js");
    const lines: string[] = [];
    const out = (line: string): void => void lines.push(line);
    // runDesktopCli reports errors to the console, not to `out`; every
    // malformed shape exits 2 before touching any state.
    expect(
      await runDesktopCli(["__supervise-handoff", "relative", "slot-1", "-", "123"], { out }),
    ).toBe(2);
    expect(
      await runDesktopCli(["__supervise-handoff", path.resolve("state"), "../evil", "-", "123"], {
        out,
      }),
    ).toBe(2);
    expect(
      await runDesktopCli(
        ["__supervise-handoff", path.resolve("state"), "slot-1", "-", String(process.pid)],
        { out },
      ),
    ).toBe(2);
    expect(
      await runDesktopCli(
        ["__supervise-handoff", path.resolve("state"), "slot-1", "-", "123", "--shell"],
        { out },
      ),
    ).toBe(2);
    expect(lines).toEqual([]);
  });
});
