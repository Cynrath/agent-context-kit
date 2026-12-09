import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildCanonicalContextSections,
  buildContextPack,
  PACK_SCHEMA_VERSION,
} from "../../../src/core/context/index.js";

let rootPath: string;

beforeAll(async () => {
  rootPath = await mkdtemp(path.join(tmpdir(), "ackit-pack-compact-"));
  await writeFile(
    path.join(rootPath, "AGENTS.md"),
    "# compact fixture\nAlways use pnpm as the package manager.\n",
  );
  await writeFile(path.join(rootPath, "README.md"), "# compact\n");
  await mkdir(path.join(rootPath, "src"), { recursive: true });
  for (let i = 0; i < 30; i++) {
    await writeFile(
      path.join(rootPath, "src", `mod-${i}.ts`),
      `export const v${i} = ${i};\n// filler line to give the manifest entries weight\n`,
    );
  }
});

afterAll(async () => {
  await rm(rootPath, { recursive: true, force: true });
});

describe("pack manifest compact mode (TASK-0118)", () => {
  it("defaults to the exact full contract", async () => {
    const sections = await buildCanonicalContextSections({ canonicalPath: rootPath });
    const pack = await buildContextPack(
      { canonicalPath: rootPath },
      { maxTokens: 50_000, format: "json", contextSections: sections },
    );
    const parsed = JSON.parse(pack.json) as {
      schemaVersion: string;
      manifest: Array<{ relativePath: string; action: string; reason: string; sha256: string }>;
    };
    expect(parsed.schemaVersion).toBe(PACK_SCHEMA_VERSION);
    expect(Array.isArray(parsed.manifest)).toBe(true);
    expect(parsed.manifest.length).toBeGreaterThan(0);
    expect(parsed.manifest[0]).toHaveProperty("reason");
    expect(parsed.manifest[0]).toHaveProperty("sha256");
  });

  it("compacts identity-only entries with a verifiable digest and smaller bytes", async () => {
    const sections = await buildCanonicalContextSections({ canonicalPath: rootPath });
    const full = await buildContextPack(
      { canonicalPath: rootPath },
      { maxTokens: 50_000, format: "json", contextSections: sections },
    );
    const compact = await buildContextPack(
      { canonicalPath: rootPath },
      { maxTokens: 50_000, format: "json", contextSections: sections, manifest: "compact" },
    );
    const fullJson = JSON.parse(full.json) as {
      budget: { totalIncludedTokens: number };
      manifest: Array<{ relativePath: string }>;
    };
    const slim = JSON.parse(compact.json) as {
      schemaVersion: string;
      budget: { totalIncludedTokens: number };
      manifest: {
        mode: string;
        digest: string;
        counts: Record<"included" | "excluded" | "scrubbed" | "contextSection", number>;
        entries: Array<{
          relativePath: string;
          action: string;
          estimatedTokens: number;
          bytes: number;
        }>;
      };
    };
    // Same budget, same coverage, digest-bound to the full canonical manifest.
    expect(slim.schemaVersion).toBe(PACK_SCHEMA_VERSION);
    expect(slim.budget.totalIncludedTokens).toBe(fullJson.budget.totalIncludedTokens);
    expect(slim.manifest.entries).toHaveLength(fullJson.manifest.length);
    const canon = JSON.stringify((JSON.parse(full.json) as { manifest: unknown }).manifest);
    expect(createHash("sha256").update(canon).digest("hex")).toBe(slim.manifest.digest);
    for (const entry of slim.manifest.entries) {
      expect(Object.keys(entry).sort()).toEqual([
        "action",
        "bytes",
        "estimatedTokens",
        "relativePath",
      ]);
    }
    const counted =
      slim.manifest.counts.included +
      slim.manifest.counts.excluded +
      slim.manifest.counts.scrubbed +
      slim.manifest.counts.contextSection;
    expect(counted).toBe(slim.manifest.entries.length);
    // Materially smaller envelope for the same token budget.
    expect(Buffer.byteLength(compact.json, "utf8")).toBeLessThan(
      Buffer.byteLength(full.json, "utf8"),
    );
  });

  it("is deterministic across runs", async () => {
    const sections = await buildCanonicalContextSections({ canonicalPath: rootPath });
    const options = {
      maxTokens: 50_000,
      format: "json" as const,
      contextSections: sections,
      manifest: "compact" as const,
    };
    const a = await buildContextPack({ canonicalPath: rootPath }, options);
    const b = await buildContextPack({ canonicalPath: rootPath }, options);
    expect(a.json).toBe(b.json);
  });
});
