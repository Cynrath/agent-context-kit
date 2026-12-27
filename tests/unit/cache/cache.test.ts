import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  cacheGet,
  cacheSet,
  cleanCache,
  computeCacheKey,
  listRepoShippedCacheKeys,
  RULE_SCHEMA_VERSION,
} from "../../../src/core/cache/cache.js";
import type { RepositoryRoot } from "../../../src/core/filesystem/root.js";

let repo: { root: RepositoryRoot; cleanup(): Promise<void> };

beforeAll(async () => {
  const rootPath = await mkdtemp(path.join(tmpdir(), "ackit-cache-"));
  repo = {
    root: { canonicalPath: rootPath },
    cleanup: () => rm(rootPath, { recursive: true, force: true }),
  };
});

afterAll(async () => {
  await repo.cleanup();
});

describe("cache (REQ-BASE-004)", () => {
  it("key binds content hash, file path, rule version, engine version and digests", () => {
    const base = {
      contentHash: "aaa",
      configDigest: "cfg",
      policyDigest: "pol",
      relativePath: "a.js",
    };
    const k1 = computeCacheKey(base);
    expect(k1).toBe(computeCacheKey({ ...base }));
    expect(computeCacheKey({ ...base, contentHash: "bbb" })).not.toBe(k1);
    expect(computeCacheKey({ ...base, configDigest: "other" })).not.toBe(k1);
    expect(computeCacheKey({ ...base, policyDigest: "other" })).not.toBe(k1);
    expect(computeCacheKey({ ...base, relativePath: "b.js" })).not.toBe(k1);
  });

  it("clean removes only the ACKit cache subtree; siblings untouched", async () => {
    const r = repo.root.canonicalPath;
    await mkdir(path.join(r, ".ackit", "cache", "scan"), { recursive: true });
    await writeFile(path.join(r, ".ackit", "cache", "scan", "entry.json"), "{}", "utf8");
    await mkdir(path.join(r, ".ackit", "skills"), { recursive: true });
    await writeFile(path.join(r, ".ackit", "skills.lock.json"), "{}", "utf8");
    await writeFile(path.join(r, "user-file.txt"), "precious\n", "utf8");

    const { removedBytes } = await cleanCache(repo.root);
    expect(removedBytes).toBeGreaterThan(0);
    await expect(readFile(path.join(r, ".ackit", "cache", "scan", "entry.json"))).rejects.toThrow();
    // Sibling ACKit state and user files survive.
    await expect(readFile(path.join(r, ".ackit", "skills.lock.json"))).resolves.toBeTruthy();
    await expect(readFile(path.join(r, "user-file.txt"))).resolves.toEqual(
      Buffer.from("precious\n"),
    );
  });

  it("round-trips entries and invalidates on rule-schema change", async () => {
    const key = computeCacheKey({ contentHash: "x", configDigest: "c", policyDigest: "p" });
    const { getPackageIdentity } = await import("../../../src/shared/version.js");
    const engineVersion = getPackageIdentity().version;
    const current = {
      key,
      ruleSchemaVersion: RULE_SCHEMA_VERSION,
      engineVersion,
      configDigest: "c",
      policyDigest: "p",
      findings: [],
    };
    const expected = { configDigest: "c", policyDigest: "p" };
    const untracked = new Set<string>();
    await cacheSet(repo.root, current);
    expect(await cacheGet(repo.root, key, expected, untracked)).toEqual(current);
    await cacheSet(repo.root, { ...current, ruleSchemaVersion: RULE_SCHEMA_VERSION - 1 });
    expect(await cacheGet(repo.root, key, expected, untracked)).toBeNull();
  });

  it("rejects planted entries whose digests or engine version do not match the caller", async () => {
    const key = computeCacheKey({ contentHash: "y", configDigest: "c", policyDigest: "p" });
    const { getPackageIdentity } = await import("../../../src/shared/version.js");
    const engineVersion = getPackageIdentity().version;
    const expected = { configDigest: "c", policyDigest: "p" };
    await cacheSet(repo.root, {
      key,
      ruleSchemaVersion: RULE_SCHEMA_VERSION,
      engineVersion,
      configDigest: "c",
      policyDigest: "p",
      findings: [],
    });
    // Attacker precomputes the key but cannot know (or match) the caller's digests.
    const untracked = new Set<string>();
    expect(
      await cacheGet(repo.root, key, { configDigest: "other", policyDigest: "p" }, untracked),
    ).toBeNull();
    expect(
      await cacheGet(repo.root, key, { configDigest: "c", policyDigest: "other" }, untracked),
    ).toBeNull();
    await cacheSet(repo.root, {
      key,
      ruleSchemaVersion: RULE_SCHEMA_VERSION,
      engineVersion: "0.0.0-forged",
      configDigest: "c",
      policyDigest: "p",
      findings: [],
    });
    expect(await cacheGet(repo.root, key, expected, untracked)).toBeNull();
  });

  it("rejects repo-shipped (tracked) entries even with matching digests", async () => {
    const key = computeCacheKey({ contentHash: "z", configDigest: "c", policyDigest: "p" });
    const { getPackageIdentity } = await import("../../../src/shared/version.js");
    const entry = {
      key,
      ruleSchemaVersion: RULE_SCHEMA_VERSION,
      engineVersion: getPackageIdentity().version,
      configDigest: "c",
      policyDigest: "p",
      findings: [],
    };
    const expected = { configDigest: "c", policyDigest: "p" };
    await cacheSet(repo.root, entry);
    expect(await cacheGet(repo.root, key, expected, new Set())).toEqual(entry);
    // The same bytes become untrusted the moment they are version-controlled.
    expect(
      await cacheGet(repo.root, key, expected, new Set([`.ackit/cache/scan/${key}.json`])),
    ).toBeNull();
    // Unknown git state fails closed as well.
    expect(await cacheGet(repo.root, key, expected, null)).toBeNull();
  });

  // TASK-0174: absent cache tree needs no git spawn to prove nothing is
  // shipped; present tree + unanswerable git still fails closed (null).
  it("missing cache dir resolves to an empty shipped set without git", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-cache-nodir-"));
    try {
      const keys = await listRepoShippedCacheKeys({ canonicalPath: dir });
      expect(keys).toEqual(new Set());
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("present cache dir with unanswerable git still fails closed (null)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-cache-failclosed-"));
    try {
      await mkdir(path.join(dir, ".ackit/cache/scan"), { recursive: true });
      const keys = await listRepoShippedCacheKeys({ canonicalPath: dir });
      expect(keys).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
