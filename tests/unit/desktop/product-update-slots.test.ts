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
    await rm(dir, { recursive: true, force: true });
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

  it("hands off to the new slot entry and rolls back when health fails", async () => {
    const first = await stagedSlot();
    await activateSlot(dir, first);
    const second = await stagedSlot({ version: "0.5.7", commit: "b".repeat(40), data: "2" });
    let spawned: string | null = null;
    const ok = await restartIntoSlot(dir, second, {
      spawnDetached: async (entry) => {
        spawned = entry;
      },
      awaitReady: async () => {},
    });
    expect(ok).toEqual({ active: second, previous: first });
    expect(spawned).toContain("packages");
    expect(await activeSlotId(dir)).toBe(second);
    // Failed health check restores the previous pointer.
    await expect(
      restartIntoSlot(dir, first, {
        spawnDetached: async () => {},
        awaitReady: async () => {
          throw new Error("not ready");
        },
      }),
    ).rejects.toThrow(/not ready/);
    expect(await activeSlotId(dir)).toBe(second);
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
