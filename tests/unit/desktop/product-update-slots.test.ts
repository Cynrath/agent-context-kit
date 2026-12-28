import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  activateSlot,
  activeSlotId,
  adoptSlotDir,
  listSlots,
  pendingActivationId,
  produceManifest,
  pruneSlots,
  restartIntoSlot,
  rollbackSlot,
  setPendingActivation,
  sha256Hex,
  stageArtifactSlot,
  verifySlot,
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

function tarGzMissingEntry(): Uint8Array {
  const parts = [record("index.js", new TextEncoder().encode("1"))];
  parts.push(Buffer.alloc(1024, 0));
  return gzipSync(Buffer.concat(parts));
}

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

describe("product-update managed slots (immutable, atomic pointer)", () => {
  let dir = "";
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ackit-slots-"));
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

  it("stages a verified artifact and lists it", async () => {
    const id = await stagedSlot();
    expect(id).toContain("0.5.6");
    const slots = await listSlots(dir);
    expect(slots.map((s) => s.id)).toContain(id);
    expect(
      await readFile(path.join(dir, "product-slots", "slots", id, "payload", "index.js"), "utf8"),
    ).toBe("1");
  });

  it("refuses digest mismatches and never leaves a half-written slot", async () => {
    const payload = tarGz([{ name: "index.js", data: "1" }]);
    const manifest = produceManifest({
      ...slotBase(),
      artifactFilename: "a.tar.gz",
      artifactSize: payload.length,
      artifactDigest: "0".repeat(64),
    });
    await expect(stageArtifactSlot(dir, payload, manifest)).rejects.toThrow(/does not match/);
    expect(await listSlots(dir)).toEqual([]);
  });

  it("activates atomically, retains previous-good, and rolls back", async () => {
    const first = await stagedSlot();
    const secondPayload = tarGz([{ name: "index.js", data: "2" }]);
    const secondManifest = produceManifest({
      ...slotBase({ version: "0.5.7", tag: "v0.5.7", commit: "b".repeat(40) }),
      artifactFilename: "a.tar.gz",
      artifactSize: secondPayload.length,
      artifactDigest: sha256Hex(secondPayload),
    });
    const second = await stageArtifactSlot(dir, secondPayload, secondManifest);
    expect((await activateSlot(dir, first)).previous).toBeNull();
    expect(await activeSlotId(dir)).toBe(first);
    const switched = await activateSlot(dir, second);
    expect(switched).toEqual({ active: second, previous: first });
    const back = await rollbackSlot(dir);
    expect(back.active).toBe(first);
  });

  it("refuses rollback without a previous-good slot and corrupt activations", async () => {
    await expect(rollbackSlot(dir)).rejects.toThrow(/No owned previous/);
    const id = await stagedSlot();
    await writeFile(
      path.join(dir, "product-slots", "slots", id, "payload", "index.js"),
      "tampered",
    );
    await expect(activateSlot(dir, id)).rejects.toThrow(/does not match/);
    expect(
      await verifySlot(dir, id).then(
        () => "ok",
        () => "bad",
      ),
    ).toBe("bad");
  });

  it("prunes only owned non-live slots and tracks pending activation", async () => {
    const first = await stagedSlot();
    await activateSlot(dir, first);
    const sparePayload = tarGz([{ name: "x.js", data: "x" }]);
    const spareManifest = produceManifest({
      ...slotBase({ version: "0.5.8", tag: "v0.5.8", commit: "c".repeat(40) }),
      artifactFilename: "a.tar.gz",
      artifactSize: sparePayload.length,
      artifactDigest: sha256Hex(sparePayload),
    });
    const spare = await stageArtifactSlot(dir, sparePayload, spareManifest);
    await setPendingActivation(dir, spare);
    expect(await pendingActivationId(dir)).toBe(spare);
    // Pending and active slots are never pruned.
    expect(await pruneSlots(dir, [])).toEqual([]);
    await setPendingActivation(dir, null);
    expect(await pruneSlots(dir, [])).toEqual([spare]);
    expect(await pendingActivationId(dir)).toBeNull();
  });

  it("adopts a built payload directory with a computed digest", async () => {
    const built = path.join(dir, "built");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(path.join(built, "packages", "desktop", "dist"), { recursive: true });
    await writeFile(path.join(built, "packages", "desktop", "dist", "cli.js"), "cli");
    const id = await adoptSlotDir(
      dir,
      slotBase({ tag: `dev-x-${"d".repeat(12)}`, channel: "development" }),
      built,
    );
    const manifest = await verifySlot(dir, id);
    expect(manifest.channel).toBe("development");
  });

  it("commits the pointer only after proven health (failed boot never activates)", async () => {
    const first = await stagedSlot();
    await activateSlot(dir, first);
    const second = await stagedSlot({ version: "0.5.7", commit: "b".repeat(40), data: "2" });
    let spawned: string | null = null;
    const ok = await restartIntoSlot(dir, second, {
      spawnDetached: async (entry) => {
        spawned = entry;
      },
      awaitReady: async () => {
        // Health is proven BEFORE the pointer moves: the failed candidate
        // must never be observable as active mid-handoff.
        expect(await activeSlotId(dir)).toBe(first);
      },
    });
    expect(ok).toEqual({ active: second, previous: first });
    expect(spawned).toContain("packages");
    expect(await activeSlotId(dir)).toBe(second);
    // Failed health check leaves the pointer untouched (no flip-flop).
    await expect(
      restartIntoSlot(dir, first, {
        spawnDetached: async () => {},
        awaitReady: async () => {
          expect(await activeSlotId(dir)).toBe(second);
          throw new Error("not ready");
        },
      }),
    ).rejects.toThrow(/not ready/);
    expect(await activeSlotId(dir)).toBe(second);
    // A failed first activation leaves no wrong pointer behind.
    await rm(path.join(dir, "product-slots", "active"), { force: true });
    await expect(
      restartIntoSlot(dir, first, {
        spawnDetached: async () => {},
        awaitReady: async () => {
          throw new Error("never boots");
        },
      }),
    ).rejects.toThrow(/never boots/);
    expect(await activeSlotId(dir)).toBeNull();
  });

  it("hands off with a real spawned process and file-based readiness", async () => {
    const { spawn } = await import("node:child_process");
    const first = await stagedSlot();
    await activateSlot(dir, first);
    const second = await stagedSlot({ version: "0.5.7", commit: "b".repeat(40), data: "2" });
    // Fixture entry: a real child process that signals readiness by writing
    // a marker file, then idles until killed. No mocks in the spawn path.
    const marker = path.join(dir, "fixture-ready");
    const script = path.join(dir, "fixture-entry.mjs");
    await writeFile(
      script,
      `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(marker)}, "ready");\nsetInterval(() => {}, 1000);\n`,
    );
    let child: ReturnType<typeof spawn> | null = null;
    try {
      const ok = await restartIntoSlot(dir, second, {
        spawnDetached: async () => {
          child = spawn(process.execPath, [script], { stdio: "ignore", windowsHide: true });
          child.unref();
        },
        awaitReady: async () => {
          const { readFile } = await import("node:fs/promises");
          const deadline = Date.now() + 15000;
          for (;;) {
            try {
              if ((await readFile(marker, "utf8")) === "ready") return;
            } catch {
              // Not written yet.
            }
            if (Date.now() >= deadline) throw new Error("fixture never became ready");
            await new Promise((r) => setTimeout(r, 50));
          }
        },
      });
      expect(ok).toEqual({ active: second, previous: first });
      expect(await activeSlotId(dir)).toBe(second);
    } finally {
      if (child) (child as ReturnType<typeof spawn>).kill();
    }
  });

  it("skips version-control internals when adopting a built tree", async () => {
    const built = path.join(dir, "built");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(path.join(built, ".git", "objects"), { recursive: true });
    await writeFile(path.join(built, ".git", "HEAD"), "ref: refs/heads/main\n");
    await mkdir(path.join(built, "packages", "desktop", "dist"), { recursive: true });
    await writeFile(path.join(built, "packages", "desktop", "dist", "cli.js"), "cli");
    const id = await adoptSlotDir(
      dir,
      slotBase({ tag: `dev-x-${"d".repeat(12)}`, channel: "development" }),
      built,
    );
    expect((await verifySlot(dir, id)).channel).toBe("development");
    const listed: string[] = [];
    const { readdir } = await import("node:fs/promises");
    async function walk(current: string): Promise<void> {
      for (const name of await readdir(current)) {
        const full = path.join(current, name);
        const { lstat } = await import("node:fs/promises");
        const st = await lstat(full);
        if (st.isDirectory()) await walk(full);
        else listed.push(path.relative(path.join(dir, "product-slots", "slots", id), full));
      }
    }
    await walk(path.join(dir, "product-slots", "slots", id));
    expect(listed.some((n) => n.includes(".git"))).toBe(false);
    expect(listed.some((n) => n.endsWith("cli.js"))).toBe(true);
  });

  it("refuses payloads without the v1 product entry", async () => {
    const missing = tarGzMissingEntry();
    const manifest = produceManifest({
      ...slotBase(),
      artifactFilename: "a.tar.gz",
      artifactSize: missing.length,
      artifactDigest: sha256Hex(missing),
    });
    await expect(stageArtifactSlot(dir, missing, manifest)).rejects.toThrow(/entry/);
  });
});
