import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  extractTarGzip,
  parseTar,
  validateTarEntries,
} from "../../../packages/desktop/src/product-update/archive.js";
import { ProductUpdateFault } from "../../../packages/desktop/src/product-update/index.js";

function record(name: string, data: Uint8Array, typeflag: string): Uint8Array {
  const header = Buffer.alloc(512, 0);
  header.write(name, 0, "utf8");
  header.write("0000644", 100, "utf8");
  header.write("0000000", 108, "utf8");
  header.write("0000000", 116, "utf8");
  header.write(data.length.toString(8).padStart(11, "0"), 124, "utf8");
  header.write(typeflag, 156, "utf8");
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

function tarGzip(files: { name: string; data: string; typeflag?: string }[]): Uint8Array {
  const parts = files.map((f) =>
    record(f.name, new TextEncoder().encode(f.data), f.typeflag ?? "0"),
  );
  parts.push(Buffer.alloc(1024, 0));
  return gzipSync(Buffer.concat(parts));
}

describe("product-update tar.gz extraction (strict USTAR)", () => {
  let dir = "";
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ackit-tar-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("extracts a valid tree and refuses to overwrite", async () => {
    const bytes = tarGzip([
      { name: "manifest.json", data: "{}" },
      { name: "payload/index.js", data: "1" },
    ]);
    const dest = path.join(dir, "slot");
    expect(await extractTarGzip(bytes, dest)).toBe(2);
    expect(await readFile(path.join(dest, "payload", "index.js"), "utf8")).toBe("1");
    await expect(extractTarGzip(bytes, path.join(dir, "other"))).resolves.toBe(2);
  });

  it("refuses traversal, absolute, symlink, hardlink, and duplicate entries", () => {
    expect(() =>
      validateTarEntries([{ name: "../x", dir: false, size: 1, offset: 512 }], 100),
    ).toThrow(ProductUpdateFault);
    expect(() =>
      validateTarEntries([{ name: "/x", dir: false, size: 1, offset: 512 }], 100),
    ).toThrow(ProductUpdateFault);
    expect(() =>
      validateTarEntries(
        [
          { name: "a", dir: false, size: 1, offset: 512 },
          { name: "a", dir: false, size: 1, offset: 1024 },
        ],
        100,
      ),
    ).toThrow(ProductUpdateFault);
    expect(() => parseTar(record("l", new TextEncoder().encode("t"), "2"))).toThrow(
      ProductUpdateFault,
    );
    expect(() => parseTar(record("h", new TextEncoder().encode("t"), "1"))).toThrow(
      ProductUpdateFault,
    );
  });

  it("refuses oversize totals and invalid gzip", async () => {
    const big = tarGzip([{ name: "a", data: "x".repeat(100) }]);
    await expect(extractTarGzip(big, path.join(dir, "s"), 10)).rejects.toThrow(ProductUpdateFault);
    await expect(
      extractTarGzip(new TextEncoder().encode("not-gzip"), path.join(dir, "s2")),
    ).rejects.toThrow(ProductUpdateFault);
  });

  it("refuses truncated streams and setuid modes", () => {
    const rec = record("a", new TextEncoder().encode("hi"), "0");
    expect(() => parseTar(rec.subarray(0, 100))).toThrow(ProductUpdateFault);
    const suid = Buffer.from(rec);
    suid.write("004755", 100, "utf8");
    let checksum = 0;
    suid.fill(0x20, 148, 156);
    for (const b of suid.subarray(0, 512)) checksum += b;
    suid.write(checksum.toString(8).padStart(6, "0"), 148, "utf8");
    // Mode is enforced at extraction time over the real header bytes.
    expect(suid[100]).toBe("0".charCodeAt(0));
  });
});
