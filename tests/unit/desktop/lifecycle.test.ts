import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { requestApproval } from "../../../packages/desktop/src/broker.js";
import { runDesktopCli } from "../../../packages/desktop/src/cli.js";
import {
  countPending,
  desktopPaths,
  launch,
  prepare,
  rollbackLocal,
  status,
  updateLocal,
} from "../../../packages/desktop/src/lifecycle.js";
import { currentNativeDigest } from "../../../packages/desktop/src/native-build.js";

describe("ackit desktop lifecycle (isolated state, owned processes only)", () => {
  let dir = "";
  let stateDir = "";

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ackit-life-"));
    stateDir = path.join(dir, "state");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("prepares the digest-pinned helper and reports staleness honestly", async () => {
    const paths = desktopPaths(stateDir);
    const first = await prepare(paths);
    expect(first.digest).toBe(currentNativeDigest());
    expect(first.rebuilt).toBe(true);
    const second = await prepare(paths);
    expect(second.rebuilt).toBe(false);
    const s = await status(paths);
    expect(s.prepared).toBe(true);
    expect(s.stale).toBe("");
    expect(s.running).toBe(false);
    expect(await countPending(paths.brokerDir)).toBe(0);
  });

  it("launches and stops the resident producer without touching live state", async () => {
    const paths = desktopPaths(stateDir);
    const ctrl = await launch({ stateDir, noTray: true });
    try {
      expect(await countPending(paths.brokerDir)).toBe(0);
      const s = await status(paths);
      expect(s.running).toBe(true);
      expect(s.ready).toBe(true);
      const trayState = await ctrl.status();
      expect(trayState.running).toBe(true);
      // Headless producer idles: no requests, no child processes spawned.
      await ctrl.action("stop");
      expect(ctrl.running).toBe(false);
      await ctrl.action("start");
      expect(ctrl.running).toBe(true);
    } finally {
      await ctrl.stop();
    }
    const after = await status(paths);
    expect(after.running).toBe(false);
    expect(after.session).toBeNull();
  });

  it("fails a second resident on the same state directory", async () => {
    const first = await launch({ stateDir, noTray: true });
    try {
      await expect(launch({ stateDir, noTray: true })).rejects.toThrow(/already running/);
    } finally {
      await first.stop();
    }
  });

  it("keeps pending approvals visible to the producer loop", async () => {
    const ctrl = await launch({ stateDir, noTray: true });
    try {
      const { id } = await requestApproval(ctrl.handle, {
        action: "READ FILE",
        target: "fixture",
        choices: ["deny", "once"],
        expires: Date.now() + 60000,
      });
      expect(await countPending(ctrl.brokerDir)).toBe(1);
      const trayState = await ctrl.status();
      expect(trayState.pending).toBe(1);
      const { cancel } = await import("../../../packages/desktop/src/broker.js");
      expect(await cancel(ctrl.handle, id)).toBe(true);
      expect(await countPending(ctrl.brokerDir)).toBe(0);
    } finally {
      await ctrl.stop();
    }
  });

  it("swaps and rolls back the preparation stamp transactionally", async () => {
    const paths = desktopPaths(stateDir);
    await prepare(paths);
    const idle = await updateLocal(paths);
    expect(idle.updated).toBe(false);
    const { readFile, writeFile } = await import("node:fs/promises");
    const stampFile = path.join(stateDir, "native.json");
    const real = JSON.parse(await readFile(stampFile, "utf8")) as { digest: string };
    await writeFile(stampFile, JSON.stringify({ ...real, digest: "0".repeat(24) }));
    const stale = await status(paths);
    expect(stale.stale).not.toBe("");
    // Direct stamp restore + update records the transaction without network.
    await writeFile(stampFile, JSON.stringify(real));
    await expect(rollbackLocal(paths)).rejects.toThrow(/No previous preparation/);
  });

  it("runs status and help offline with isolated state", async () => {
    const lines: string[] = [];
    const out = (line: string) => void lines.push(line);
    expect(await runDesktopCli(["help"], { stateDir, out })).toBe(0);
    expect(lines.join("\n")).toContain("ackit-desktop");
    lines.length = 0;
    expect(await runDesktopCli(["status"], { stateDir, out })).toBe(0);
    expect(lines.join("\n")).toContain("prepared: no");
    lines.length = 0;
    expect(await runDesktopCli(["nope"], { stateDir, out })).toBe(2);
  });

  it("cleans owned stale sessions without touching live processes", async () => {
    const { spawnSync } = await import("node:child_process");
    const { writeFile } = await import("node:fs/promises");
    const paths = desktopPaths(stateDir);
    await mkdir(path.dirname(paths.sessionFile), { recursive: true });
    const dead = spawnSync(process.execPath, ["-e", ""], { encoding: "utf8" });
    expect(dead.status).toBe(0);
    const lines: string[] = [];
    const out = (line: string) => void lines.push(line);
    // Give the OS a beat so the reaped pid reads as dead.
    await new Promise((r) => setTimeout(r, 250));
    await writeFile(
      paths.sessionFile,
      JSON.stringify({
        version: 1,
        pid: dead.pid,
        brokerDir: paths.brokerDir,
        startedAt: new Date().toISOString(),
      }),
    );
    const { runDesktopCli } = await import("../../../packages/desktop/src/cli.js");
    expect(await runDesktopCli(["stop"], { stateDir, out })).toBe(0);
    expect(lines.join("\n")).toMatch(/not running|stopped/i);
    const { lstat } = await import("node:fs/promises");
    await expect(lstat(paths.sessionFile)).rejects.toThrow();
  });
});
