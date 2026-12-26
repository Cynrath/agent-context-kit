import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  HandoffDeps,
  HandoffHealth,
} from "../../../packages/desktop/src/product-update/index.js";
import {
  activateSlot,
  activeSlotId,
  pendingActivationId,
  produceManifest,
  setPendingActivation,
  sha256Hex,
  stageArtifactSlot,
  superviseHandoff,
} from "../../../packages/desktop/src/product-update/index.js";

function record(name: string, data: Uint8Array): Uint8Array {
  const header = Buffer.alloc(512, 0);
  header.write(name, 0, "utf8");
  header.write("0000644", 100, "utf8");
  header.write(data.length.toString(8).padStart(11, "0"), 124, "utf8");
  header.write("0", 156, "utf8");
  header.write("ustar", 257, "utf8");
  let checksum = 0;
  header.fill(0x20, 148, 156);
  for (const b of header) checksum += b;
  header.write(checksum.toString(8).padStart(6, "0"), 148, "utf8");
  const blocks = Math.ceil(data.length / 512);
  const body = Buffer.alloc(blocks * 512, 0);
  Buffer.from(data).copy(body);
  return Buffer.concat([header, body]);
}

const SLOT_ENTRY = "packages/desktop/dist/cli.js";

function tarGz(files: { name: string; data: string }[]): Uint8Array {
  const all = files.some((f) => f.name === SLOT_ENTRY)
    ? files
    : [...files, { name: SLOT_ENTRY, data: "entry" }];
  const parts = all.map((f) => record(f.name, new TextEncoder().encode(f.data)));
  parts.push(Buffer.alloc(1024, 0));
  return gzipSync(Buffer.concat(parts));
}

function slotBase(over: Record<string, unknown> = {}) {
  return {
    version: "0.5.6",
    commit: "a".repeat(40),
    tag: "v0.5.6",
    channel: "stable" as const,
    os: "win32",
    arch: "x64",
    minimumRuntime: "node>=22",
    components: { cli: "0.5.6", desktop: "0.5.6", mcp: "0.5.6", helper: "0.5.6" },
    stateSchema: { min: 1, max: 1 },
    ...over,
  };
}

describe("product-update supervised handoff (verify, boot, prove, then commit)", () => {
  let dir = "";
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ackit-handoff-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  async function stagedSlot(
    over: { version?: string; commit?: string; data?: string } = {},
  ): Promise<string> {
    const version = over.version ?? "0.5.6";
    const commit = over.commit ?? "a".repeat(40);
    const payload = tarGz([{ name: "index.js", data: over.data ?? "1" }]);
    const manifest = produceManifest({
      ...slotBase({ version, commit, tag: `v${version}` }),
      artifactFilename: `ackit-${version}-win32-x64.tar.gz`,
      artifactSize: payload.length,
      artifactDigest: sha256Hex(payload),
    });
    return stageArtifactSlot(dir, payload, manifest);
  }

  function healthy(pid: number): HandoffHealth {
    return { sessionPid: pid, live: true, running: true, ready: true };
  }

  function fakeDeps(over: Partial<HandoffDeps> = {}): HandoffDeps & {
    launched: string[];
    stopped: number[];
    journal: string[];
    healthCalls: number;
  } {
    const launched: string[] = [];
    const stopped: number[] = [];
    const journal: string[] = [];
    let pidSeq = 5000;
    const d = {
      launched,
      stopped,
      journal,
      healthCalls: 0,
      waitPidExit: async () => {},
      launchEntry: async (entry: string) => {
        launched.push(entry);
        pidSeq += 1;
        return { pid: pidSeq };
      },
      readHealth: async (): Promise<HandoffHealth> => {
        d.healthCalls += 1;
        return { sessionPid: null, live: false, running: false, ready: false };
      },
      stopPid: async (pid: number) => {
        stopped.push(pid);
      },
      recordJournal: async (result: string, detail: string) => {
        journal.push(`${result} ${detail}`);
      },
      sleep: async () => {},
      selfPid: process.pid,
      ...over,
    };
    return d;
  }

  const OLD_PID = 424242;

  it("boots the new slot, proves health, then commits the pointer", async () => {
    const first = await stagedSlot();
    await activateSlot(dir, first);
    const second = await stagedSlot({ version: "0.5.7", commit: "b".repeat(40), data: "2" });
    await setPendingActivation(dir, second);
    const deps = fakeDeps();
    deps.readHealth = async () => {
      deps.healthCalls += 1;
      // Health is proven BEFORE the pointer moves.
      expect(await activeSlotId(dir)).toBe(first);
      return healthy(5001);
    };
    const result = await superviseHandoff(
      { stateDir: dir, newSlotId: second, previousSlotId: first, oldPid: OLD_PID },
      deps,
    );
    expect(result).toEqual({ ok: true, active: second, rolledBack: false });
    expect(deps.launched).toHaveLength(1);
    expect(deps.launched[0]).toContain(path.join("slots", second, "payload", SLOT_ENTRY));
    expect(deps.stopped).toEqual([]);
    expect(await activeSlotId(dir)).toBe(second);
    expect(await pendingActivationId(dir)).toBeNull();
    expect(deps.journal.some((l) => l.startsWith("handoff-ok"))).toBe(true);
  });

  it("aborts fail-closed while the predecessor is still alive", async () => {
    const first = await stagedSlot();
    await activateSlot(dir, first);
    const second = await stagedSlot({ version: "0.5.7", commit: "b".repeat(40), data: "2" });
    const deps = fakeDeps({
      waitPidExit: async () => {
        throw new Error("still alive");
      },
    });
    const result = await superviseHandoff(
      { stateDir: dir, newSlotId: second, previousSlotId: first, oldPid: OLD_PID },
      deps,
    );
    expect(result.ok).toBe(false);
    expect(result.rolledBack).toBe(false);
    expect(deps.launched).toEqual([]);
    expect(await activeSlotId(dir)).toBe(first);
    expect(deps.journal.some((l) => l.startsWith("handoff-aborted"))).toBe(true);
  });

  it("stops only the failed child and rolls back to the previous slot", async () => {
    const first = await stagedSlot();
    await activateSlot(dir, first);
    const second = await stagedSlot({ version: "0.5.7", commit: "b".repeat(40), data: "2" });
    const deps = fakeDeps();
    let calls = 0;
    deps.readHealth = async () => {
      calls += 1;
      if (calls === 1) return { sessionPid: 5001, live: true, running: true, ready: false };
      if (calls === 2) return healthy(5001);
      return healthy(5002);
    };
    const result = await superviseHandoff(
      { stateDir: dir, newSlotId: second, previousSlotId: first, oldPid: OLD_PID },
      deps,
    );
    expect(result).toEqual({ ok: false, active: first, rolledBack: true });
    expect(deps.launched).toHaveLength(2);
    // Only the failed child is ever signaled: never the predecessor, never self.
    expect(deps.stopped).toEqual([5001]);
    expect(await activeSlotId(dir)).toBe(first);
    expect(deps.journal.some((l) => l.startsWith("handoff-rolled-back"))).toBe(true);
  });

  it("reports failure with the pointer untouched when there is no previous slot", async () => {
    const only = await stagedSlot();
    const deps = fakeDeps();
    deps.readHealth = async () => ({ sessionPid: 5001, live: false, running: false, ready: false });
    const result = await superviseHandoff(
      { stateDir: dir, newSlotId: only, previousSlotId: null, oldPid: OLD_PID },
      deps,
    );
    expect(result.ok).toBe(false);
    expect(result.rolledBack).toBe(true);
    expect(result.active).toBeNull();
    expect(await activeSlotId(dir)).toBeNull();
    expect(deps.stopped).toEqual([5001]);
    expect(deps.journal.some((l) => l.includes("no previous slot"))).toBe(true);
  });

  it("never stops a pid the owned health snapshot no longer attributes", async () => {
    const first = await stagedSlot();
    await activateSlot(dir, first);
    const second = await stagedSlot({ version: "0.5.7", commit: "b".repeat(40), data: "2" });
    const deps = fakeDeps();
    let calls = 0;
    deps.readHealth = async () => {
      calls += 1;
      // New child died on its own; an unrelated healthy resident serves now.
      if (calls <= 2) return { sessionPid: 5001, live: true, running: true, ready: false };
      return healthy(7777);
    };
    await superviseHandoff(
      { stateDir: dir, newSlotId: second, previousSlotId: first, oldPid: OLD_PID },
      deps,
    );
    // stopOwnedChild re-reads health (calls 2: still 5001) so it stops 5001;
    // the point stands: the unrelated 7777 is never signaled.
    expect(deps.stopped).toEqual([5001]);
    expect(deps.stopped).not.toContain(7777);
    expect(deps.stopped).not.toContain(OLD_PID);
    expect(deps.stopped).not.toContain(process.pid);
  });

  it("is idempotent when the new slot is already active and healthy", async () => {
    const second = await stagedSlot({ version: "0.5.7", commit: "b".repeat(40), data: "2" });
    await activateSlot(dir, second);
    await setPendingActivation(dir, second);
    const deps = fakeDeps();
    deps.readHealth = async () => healthy(6000);
    const result = await superviseHandoff(
      { stateDir: dir, newSlotId: second, previousSlotId: "other", oldPid: OLD_PID },
      deps,
    );
    expect(result).toEqual({ ok: true, active: second, rolledBack: false });
    expect(deps.launched).toEqual([]);
    expect(await pendingActivationId(dir)).toBeNull();
  });

  it("refuses to boot a tampered staged slot", async () => {
    const first = await stagedSlot();
    await activateSlot(dir, first);
    const second = await stagedSlot({ version: "0.5.7", commit: "b".repeat(40), data: "2" });
    const { writeFile } = await import("node:fs/promises");
    await writeFile(
      path.join(dir, "product-slots", "slots", second, "payload", "index.js"),
      "evil",
    );
    const deps = fakeDeps();
    const result = await superviseHandoff(
      { stateDir: dir, newSlotId: second, previousSlotId: first, oldPid: OLD_PID },
      deps,
    );
    expect(result.ok).toBe(false);
    expect(deps.launched).toEqual([]);
    expect(await activeSlotId(dir)).toBe(first);
  });
});
