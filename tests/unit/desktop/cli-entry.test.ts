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

  it("writes a sample approval document without opening any window", async () => {
    const { runDesktopCli } = await import("../../../packages/desktop/src/cli.js");
    const { mkdtemp, readFile, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-dump-"));
    try {
      const target = path.join(dir, "sample.html");
      const lines: string[] = [];
      const out = (line: string): void => void lines.push(line);
      expect(await runDesktopCli(["approve-ui", "--dump-html", target], { out })).toBe(0);
      const html = await readFile(target, "utf8");
      expect(html).toContain("ACKit Approval");
      expect(html).toContain('data-choice="once"');
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("refuses --dump-html without a path or onto an existing path", async () => {
    const { runDesktopCli } = await import("../../../packages/desktop/src/cli.js");
    const { mkdtemp, rm, writeFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-dump-"));
    const errLines: string[] = [];
    const origError = console.error;
    console.error = (line: string) => void errLines.push(line);
    try {
      expect(await runDesktopCli(["approve-ui", "--dump-html"], { out: () => {} })).toBe(2);
      const target = path.join(dir, "exists.html");
      await writeFile(target, "x", "utf8");
      expect(await runDesktopCli(["approve-ui", "--dump-html", target], { out: () => {} })).toBe(1);
    } finally {
      console.error = origError;
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
    expect(errLines.join("\n")).toMatch(/needs a file path|refuses to overwrite/);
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
