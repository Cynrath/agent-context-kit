import { describe, expect, it } from "vitest";
import {
  assertDigest,
  assertNoDuplicateEntries,
  assertSafeArchiveEntry,
  assertTotalSizeWithin,
  ProductUpdateFault,
  sha256Hex,
  validateManifest,
} from "../../../packages/desktop/src/product-update/index.js";

function manifest(over: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    product: "agent-context-kit",
    version: "0.5.6",
    commit: "e".repeat(40),
    tag: "v0.5.6",
    channel: "stable",
    os: "win32",
    arch: "x64",
    minimumRuntime: "node>=22",
    artifact: { filename: "ackit-0.5.6-win32-x64.zip", size: 1024, digest: "f".repeat(64) },
    components: { cli: "0.5.6", desktop: "0.5.6", mcp: "0.5.6", helper: "0.5.6" },
    stateSchema: { min: 1, max: 1 },
    ...over,
  };
}

describe("product-update manifest validation (offline import gates)", () => {
  it("accepts a valid manifest", () => {
    expect(validateManifest(manifest()).version).toBe("0.5.6");
  });

  it("rejects wrong product, schema, commit, digest, and component identity", () => {
    expect(() => validateManifest(manifest({ product: "other" }))).toThrow(ProductUpdateFault);
    expect(() => validateManifest(manifest({ schemaVersion: 2 }))).toThrow(ProductUpdateFault);
    expect(() => validateManifest(manifest({ commit: "HEAD" }))).toThrow(ProductUpdateFault);
    expect(() =>
      validateManifest(manifest({ artifact: { filename: "a.zip", size: 1, digest: "zz" } })),
    ).toThrow(ProductUpdateFault);
    expect(() =>
      validateManifest({ ...manifest(), components: { cli: "x", desktop: "x", mcp: "x" } }),
    ).toThrow(ProductUpdateFault);
  });

  it("rejects oversized artifacts", () => {
    expect(() =>
      validateManifest(
        manifest({ artifact: { filename: "a.zip", size: 0, digest: "f".repeat(64) } }),
      ),
    ).toThrow(ProductUpdateFault);
  });
});

describe("product-update digest verification (integrity, not authenticity)", () => {
  it("accepts matching bytes and rejects mismatches", () => {
    const bytes = new TextEncoder().encode("hello ackit");
    const digest = sha256Hex(bytes);
    expect(() => assertDigest(bytes, digest)).not.toThrow();
    expect(() => assertDigest(bytes, "0".repeat(64))).toThrow(/does not match/);
  });
});

describe("product-update archive hardening", () => {
  it("accepts a safe relative entry", () => {
    expect(() => assertSafeArchiveEntry("dist/cli/index.js")).not.toThrow();
  });

  it("refuses traversal, absolute, drive, and backslash entries", () => {
    for (const name of [
      "../escape.js",
      "a/../../b.js",
      "/abs/path.js",
      "C:/win/path.js",
      "a\\b.js",
      "",
      "a/./b.js",
    ]) {
      expect(() => assertSafeArchiveEntry(name)).toThrow(ProductUpdateFault);
    }
  });

  it("refuses duplicates and oversized totals, including interrupted downloads", () => {
    expect(() => assertNoDuplicateEntries(["a.js", "b.js"])).not.toThrow();
    expect(() => assertNoDuplicateEntries(["a.js", "a.js"])).toThrow(/Duplicate/);
    expect(() => assertTotalSizeWithin(100, 1000)).not.toThrow();
    expect(() => assertTotalSizeWithin(1001, 1000)).toThrow(ProductUpdateFault);
    expect(() => assertDigest(new Uint8Array([1, 2, 3]), "0".repeat(64))).toThrow(/does not match/);
  });
});
