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
});
