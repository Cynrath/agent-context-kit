import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawnPnpm } from "../../../scripts/pnpm-launcher.mjs";

const repoRoot = path.resolve(".");

function runPnpm(args: string[], cwd: string): { status: number | null; output: string } {
  // Verified shared launcher: native executables run directly, JS entrypoints
  // via Node, exact argv, no shell:true. Throws redacted error when no pinned
  // launcher is available (required gate — never a silent skip).
  const r = spawnPnpm(args, { cwd, timeout: 300_000 });
  return { status: r.status, output: r.output };
}

function listTarball(tarball: string): string[] {
  const out = execFileSync("tar", ["-tzf", tarball], { encoding: "utf8" });
  return out
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((line) => line.replace(/^package\//, ""));
}

describe("optional desktop distribution from local packed tarballs", () => {
  let work = "";
  let consumer = "";
  let offlineConsumer = "";
  let stateDir = "";

  beforeEach(async () => {
    work = await mkdtemp(path.join(tmpdir(), "ackit-distproof-"));
    consumer = path.join(work, "consumer-seed");
    offlineConsumer = path.join(work, "consumer");
    stateDir = path.join(work, "state");
    await mkdir(consumer, { recursive: true });
    await mkdir(offlineConsumer, { recursive: true });
  });

  // Heavy cleanup: the work tree holds packed tarballs plus a full offline
  // install (hundreds of MB). The global 10 s teardown budget is routinely
  // exceeded on loaded CI runners; the test's assertions already ran, so only
  // the cleanup gets the larger bound (no gate weakened).
  afterEach(async () => {
    await rm(work, { recursive: true, force: true });
  }, 60000);

  it("packs, installs offline, launches and stops with isolated state", {
    timeout: 300000,
  }, async () => {
    // Required gate: launcher and build must exist. No silent early return.
    let launcherInfo: Record<string, unknown>;
    try {
      const probed = spawnPnpm(["--version"], { cwd: repoRoot, timeout: 15000 });
      expect(probed.status).toBe(0);
      launcherInfo = { status: probed.status, ...probed.invocation };
    } catch (error) {
      throw new Error(
        `required pnpm launcher unavailable: ${(error as Error).message} (run through the repository's pinned pnpm)`,
      );
    }
    // Record launcher kind/version/platform without absolute paths.
    expect(String((launcherInfo as { version: string }).version)).toMatch(/^\d+\.\d+\.\d+$/);
    if (!existsSync(path.join(repoRoot, "packages", "desktop", "dist", "cli.js"))) {
      throw new Error("required Desktop build missing (run pnpm build first)");
    }
    // Pack the optional distribution from the exact working tree.
    // Exit status first; tarball existence/content second (not wording).
    for (const pkg of ["@cynrath/ackit-local-tools", "@cynrath/ackit-desktop"]) {
      const r = runPnpm(["--filter", pkg, "pack", "--pack-destination", work], repoRoot);
      expect(r.status).toBe(0);
    }
    const tarballs = (await readdir(work)).filter((n) => n.endsWith(".tgz"));
    expect(tarballs).toHaveLength(2);
    const byPrefix = (p: string) => tarballs.find((n) => n.startsWith(p)) as string;
    const desktopTarball = byPrefix("cynrath-ackit-desktop");
    const toolsTarball = byPrefix("cynrath-ackit-local-tools");
    expect(desktopTarball).toBeTruthy();
    expect(toolsTarball).toBeTruthy();
    // Inspect content: both tarballs carry their packed dist + manifests,
    // desktop carries native/tray/assets + licenses; no tests or internals.
    const desktopFiles = listTarball(path.join(work, desktopTarball));
    const toolsFiles = listTarball(path.join(work, toolsTarball));
    for (const required of ["package.json", "dist/cli.js", "dist/index.js"]) {
      expect(desktopFiles).toContain(required);
    }
    expect(desktopFiles.some((f) => f.startsWith("dist/"))).toBe(true);
    expect(desktopFiles.some((f) => f.startsWith("native/") || f.startsWith("tray/"))).toBe(true);
    expect(toolsFiles.some((f) => f.startsWith("dist/"))).toBe(true);
    for (const files of [desktopFiles, toolsFiles]) {
      expect(files.some((f) => f.startsWith("tests/"))).toBe(false);
      expect(files.some((f) => f.includes(".ackit/"))).toBe(false);
      expect(files.some((f) => f.startsWith("node_modules/"))).toBe(false);
    }

    async function writeConsumer(dir: string): Promise<void> {
      // Isolated consumer: no workspace symlinks, no source-tree paths.
      await writeFile(
        path.join(dir, "package.json"),
        JSON.stringify(
          {
            name: "ackit-desktop-consumer",
            version: "1.0.0",
            type: "module",
            packageManager: "pnpm@11.22.0",
            dependencies: {
              "@cynrath/ackit-desktop": `file:../${desktopTarball}`,
            },
          },
          null,
          2,
        ),
      );
      await writeFile(
        path.join(dir, "pnpm-workspace.yaml"),
        `overrides:\n  '@cynrath/ackit-local-tools': 'file:../${toolsTarball}'\n`,
      );
    }

    // Recorded seeding step (may use network for pinned deps) — distinct from
    // the offline proof below. Populates the isolated store with the pinned
    // registry metadata the offline install then reuses.
    await writeConsumer(consumer);
    const seeded = runPnpm(["install"], consumer);
    expect(seeded.status).toBe(0);

    // Fresh isolated consumer proves `--offline` without network.
    await writeConsumer(offlineConsumer);
    const installed = runPnpm(["install", "--offline"], offlineConsumer);
    expect(installed.status).toBe(0);
    expect(installed.output).not.toMatch(/NO_OFFLINE_(TARBALL|META)/);

    const entry = path.join(
      offlineConsumer,
      "node_modules",
      "@cynrath",
      "ackit-desktop",
      "dist",
      "cli.js",
    );
    expect(existsSync(entry)).toBe(true);
    // The packed artifact loads and runs with isolated state (no live writes).
    const indexEntry = path.join(
      offlineConsumer,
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
    // Resident launch + stop with only test-owned processes. Headless
    // `noTray: true` proves lifecycle/ready, not visible UI.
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
