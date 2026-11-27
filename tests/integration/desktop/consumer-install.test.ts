import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const repoRoot = path.resolve(".");

function pnpmCli(): string | null {
  const candidates: string[] = [];
  const direct = process.env["npm_execpath"];
  if (typeof direct === "string" && direct.length > 0) candidates.push(direct);
  // Vitest workers do not inherit npm_execpath; resolve the launcher from PATH.
  try {
    const probe = process.platform === "win32" ? "where" : "which";
    const r = spawnSync(probe, ["pnpm"], { encoding: "utf8", windowsHide: true, timeout: 15000 });
    for (const line of (r.stdout ?? "").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed) candidates.push(trimmed);
    }
  } catch {
    // Fall through to the candidates collected so far.
  }
  for (const candidate of candidates) {
    // Extensionless/.cmd/.ps1 entries are shell shims; prefer the real CLI.
    for (const real of [
      path.join(path.dirname(candidate), "..", "pnpm", "bin", "pnpm.cjs"),
      path.join(path.dirname(candidate), "pnpm.cjs"),
      candidate,
    ]) {
      try {
        if (existsSync(real) && !real.endsWith(".ps1")) return real;
      } catch {
        // Keep looking.
      }
    }
  }
  return null;
}

function runPnpm(args: string[], cwd: string): { status: number | null; output: string } {
  const cli = pnpmCli();
  if (!cli) throw new Error("pnpm launcher unavailable");
  const r = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 300000,
    windowsHide: true,
    env: { ...process.env },
  });
  return { status: r.status, output: `${r.stdout ?? ""}\n${r.stderr ?? ""}` };
}

describe("optional desktop distribution from local packed tarballs", () => {
  let work = "";
  let consumer = "";
  let stateDir = "";

  beforeEach(async () => {
    work = await mkdtemp(path.join(tmpdir(), "ackit-distproof-"));
    consumer = path.join(work, "consumer");
    stateDir = path.join(work, "state");
    await mkdir(consumer, { recursive: true });
  });

  afterEach(async () => {
    await rm(work, { recursive: true, force: true });
  });

  it("packs, installs offline, launches and stops with isolated state", {
    timeout: 300000,
  }, async () => {
    if (!pnpmCli()) {
      console.warn("skip: run through the pinned pnpm launcher");
      return;
    }
    if (!existsSync(path.join(repoRoot, "packages", "desktop", "dist", "cli.js"))) {
      console.warn("skip: build the workspace first (pnpm build)");
      return;
    }
    // Pack the optional distribution from the exact working tree.
    for (const pkg of ["@cynrath/ackit-local-tools", "@cynrath/ackit-desktop"]) {
      const r = runPnpm(["--filter", pkg, "pack", "--pack-destination", work], repoRoot);
      expect(`${r.status}\n${r.output}`).toContain("Tarball Details");
    }
    const { readdir } = await import("node:fs/promises");
    const tarballs = (await readdir(work)).filter((n) => n.endsWith(".tgz"));
    expect(tarballs).toHaveLength(2);
    const byPrefix = (p: string) => tarballs.find((n) => n.startsWith(p)) as string;

    // Isolated consumer: no workspace symlinks, no source-tree paths.
    await writeFile(
      path.join(consumer, "package.json"),
      JSON.stringify(
        {
          name: "ackit-desktop-consumer",
          version: "1.0.0",
          type: "module",
          packageManager: "pnpm@11.22.0",
          dependencies: {
            "@cynrath/ackit-desktop": `file:../${byPrefix("cynrath-ackit-desktop")}`,
          },
        },
        null,
        2,
      ),
    );
    await writeFile(
      path.join(consumer, "pnpm-workspace.yaml"),
      `overrides:\n  '@cynrath/ackit-local-tools': 'file:../${byPrefix("cynrath-ackit-local-tools")}'\n`,
    );
    const installed = runPnpm(["install", "--offline"], consumer);
    if (/NO_OFFLINE_(TARBALL|META)/.test(installed.output)) {
      console.warn(
        "skip: offline store lacks seeded tarballs; seed once with network, then rerun offline",
      );
      return;
    }
    expect(installed.status).toBe(0);

    const entry = path.join(
      consumer,
      "node_modules",
      "@cynrath",
      "ackit-desktop",
      "dist",
      "cli.js",
    );
    expect(existsSync(entry)).toBe(true);
    // The packed artifact loads and runs with isolated state (no live writes).
    const indexEntry = path.join(
      consumer,
      "node_modules",
      "@cynrath",
      "ackit-desktop",
      "dist",
      "index.js",
    );
    const desktop = (await import(
      indexEntry
    )) as typeof import("../../../packages/desktop/src/index.js");
    const prepared = await desktop.prepare(desktop.desktopPaths(stateDir));
    expect(prepared.digest).toBe(desktop.currentNativeDigest());
    const status = await desktop.status(desktop.desktopPaths(stateDir));
    expect(status.prepared).toBe(true);
    // Bin entrypoint works through the consumer's symlinked layout.
    const help = spawnSync(process.execPath, [entry, "--help"], {
      encoding: "utf8",
      timeout: 30000,
      windowsHide: true,
    });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("Usage: ackit-desktop");
    // Resident launch + stop with only test-owned processes.
    const ctrl = await desktop.launch({ stateDir, noTray: true });
    try {
      const running = await desktop.status(desktop.desktopPaths(stateDir));
      expect(running.running).toBe(true);
      expect(running.ready).toBe(true);
    } finally {
      await ctrl.stop();
    }
    const stopped = await desktop.status(desktop.desktopPaths(stateDir));
    expect(stopped.running).toBe(false);
  });
});
