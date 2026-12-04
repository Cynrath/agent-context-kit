import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  ObservedRelease,
  ReleaseTransport,
} from "../../../packages/desktop/src/product-update/index.js";
import {
  ProductController,
  produceManifest,
  sha256Hex,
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

function tarGz(data: string): Uint8Array {
  return gzipSync(
    Buffer.concat([
      record("index.js", new TextEncoder().encode(data)),
      record("packages/desktop/dist/cli.js", new TextEncoder().encode("entry")),
      Buffer.alloc(1024, 0),
    ]),
  );
}

function release(over: Partial<ObservedRelease> = {}): ObservedRelease {
  return {
    tag: "v0.5.6",
    draft: false,
    prerelease: false,
    commit: "a".repeat(40),
    assets: [],
    notes: "notes",
    publishedAt: "2026-12-01T00:00:00.000Z",
    ...over,
  };
}

function fakeTransport(
  releases: ObservedRelease[],
  files: Record<string, Uint8Array> = {},
): ReleaseTransport {
  return {
    listReleases: async () => releases,
    resolveTagCommit: async (tag) => releases.find((r) => r.tag === tag)?.commit ?? null,
    fetchBytes: async (url) => {
      const found = files[url];
      if (!found) throw new Error(`no fixture for ${url}`);
      return found;
    },
    fetchNpmVersion: async () => "0.5.6",
    checkCi: async () => ({ status: "success", rateLimited: false }),
  };
}

// Fixture artifacts must name the HOST platform: the engine resolves
// candidates for process.platform/process.arch, so hardcoded win32/x64
// fixtures can never match on Linux/macOS runners.
const HOST_OS = process.platform;
const HOST_ARCH = process.arch;
function hostAsset(version: string): { name: string; os: string; arch: string } {
  return { name: `ackit-${version}-${HOST_OS}-${HOST_ARCH}.tar.gz`, os: HOST_OS, arch: HOST_ARCH };
}

describe("product-update controller (one lock, journaled, fail-closed)", () => {
  let dir = "";
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ackit-ctrl-"));
  });
  afterEach(async () => {
    // Windows file locking (pending handles under parallel load) can race
    // teardown with ENOTEMPTY; bounded retries per repo precedent
    // (tests/e2e/core-product-test.test.ts, settings-ui.test.ts).
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("resolves a stable candidate from release metadata", async () => {
    const transport = fakeTransport([
      release({
        assets: [{ ...hostAsset("0.5.6"), size: 10, url: "u" }],
      }),
    ]);
    const ctrl = new ProductController({ stateDir: dir, version: "0.5.5", transport });
    const result = await ctrl.check();
    expect(result.noGo).toBeNull();
    expect(result.candidate?.tag).toBe("v0.5.6");
    expect(result.downgrade).toBe(false);
  });

  it("resolves a development branch and refuses a non-green exact commit", async () => {
    const sha = "a".repeat(40);
    const branch = "feat/fixture";
    const checked: string[] = [];
    const transport = fakeTransport([]);
    transport.checkCi = async (commit) => {
      checked.push(commit);
      return { status: "failure", rateLimited: false };
    };
    const ctrl = new ProductController({ stateDir: dir, version: "0.5.5", transport });
    await ctrl.setChannel("development", branch);
    const result = await ctrl.check({
      git: async () => ({
        code: 0,
        stdout: `${sha}\trefs/heads/${branch}\n`,
        stderr: "",
      }),
    });
    expect(result.noGo).toBe("development-ci-not-green");
    expect(result.candidate).toBeNull();
    expect(result.developmentObservation).toEqual({
      branch,
      commit: sha,
      ciStatus: "failure",
      rateLimited: false,
    });
    expect(checked).toEqual([sha]);
    expect((await ctrl.status()).state.lastCheck?.result).toContain(sha.slice(0, 12));
  });

  it("reports NO-GO without a transport and never egresses", async () => {
    const ctrl = new ProductController({ stateDir: dir, version: "0.5.5", transport: null });
    const result = await ctrl.check();
    expect(result.candidate).toBeNull();
    expect(result.noGo).toBe("distribution-pending");
  });

  it("defers downgrades without explicit consent", async () => {
    const transport = fakeTransport([
      release({
        tag: "v0.5.4",
        commit: "b".repeat(40),
        assets: [{ ...hostAsset("0.5.4"), size: 10, url: "u" }],
      }),
    ]);
    const ctrl = new ProductController({ stateDir: dir, version: "0.5.5", transport });
    const deferred = await ctrl.check();
    expect(deferred.noGo).toBe("downgrade-needs-consent");
    const allowed = await ctrl.check({ allowDowngrade: true });
    expect(allowed.noGo).toBeNull();
  });

  it("stages a verified release into an immutable slot", async () => {
    const payload = tarGz("staged");
    const manifest = produceManifest({
      version: "0.5.6",
      commit: "a".repeat(40),
      tag: "v0.5.6",
      channel: "stable",
      os: HOST_OS,
      arch: HOST_ARCH,
      minimumRuntime: "node>=22",
      artifactFilename: `ackit-0.5.6-${HOST_OS}-${HOST_ARCH}.tar.gz`,
      artifactSize: payload.length,
      artifactDigest: sha256Hex(payload),
      components: { cli: "0.5.6", desktop: "0.5.6", mcp: "0.5.6", helper: "0.5.6" },
      stateSchema: { min: 1, max: 1 },
    });
    const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
    const rel = release({
      assets: [
        {
          name: "ackit-manifest.json",
          os: HOST_OS,
          arch: HOST_ARCH,
          size: manifestBytes.length,
          url: "manifest-url",
        },
        {
          name: `ackit-0.5.6-${HOST_OS}-${HOST_ARCH}.tar.gz`,
          os: HOST_OS,
          arch: HOST_ARCH,
          size: payload.length,
          url: "payload-url",
        },
      ],
    });
    const transport = fakeTransport([rel], {
      "manifest-url": manifestBytes,
      "payload-url": payload,
    });
    const ctrl = new ProductController({ stateDir: dir, version: "0.5.5", transport });
    const candidate = {
      channel: "stable" as const,
      version: "0.5.6",
      tag: "v0.5.6",
      commit: "a".repeat(40),
      draft: false,
      prerelease: false,
      os: process.platform,
      arch: process.arch,
    };
    const slotId = await ctrl.stageRelease(rel, candidate, transport);
    expect(slotId).toContain("0.5.6");
    const status = await ctrl.status();
    expect(status.pendingActivation).toBeNull();
    await ctrl.setPending(slotId);
    expect((await ctrl.status()).pendingActivation).toBe(slotId);
  });

  it("refuses staging when the manifest identity mismatches", async () => {
    const payload = tarGz("x");
    const manifest = produceManifest({
      version: "9.9.9",
      commit: "a".repeat(40),
      tag: "v9.9.9",
      channel: "stable",
      os: "win32",
      arch: "x64",
      minimumRuntime: "node>=22",
      artifactFilename: "ackit-9.9.9-win32-x64.tar.gz",
      artifactSize: payload.length,
      artifactDigest: sha256Hex(payload),
      components: { cli: "9.9.9", desktop: "9.9.9", mcp: "9.9.9", helper: "9.9.9" },
      stateSchema: { min: 1, max: 1 },
    });
    const rel = release({
      assets: [{ name: "ackit-manifest.json", os: "win32", arch: "x64", size: 10, url: "m" }],
    });
    const transport = fakeTransport([rel], {
      m: new TextEncoder().encode(JSON.stringify(manifest)),
    });
    const ctrl = new ProductController({ stateDir: dir, version: "0.5.5", transport });
    await expect(
      ctrl.stageRelease(
        rel,
        { ...rel, version: "0.5.6", channel: "stable", os: "x", arch: "y" },
        transport,
      ),
    ).rejects.toThrow(/tag does not match/);
  });

  it("rolls back only to an owned previous slot", async () => {
    const ctrl = new ProductController({ stateDir: dir, version: "0.5.5", transport: null });
    await expect(ctrl.rollback()).rejects.toThrow(/No owned previous/);
  });
});
