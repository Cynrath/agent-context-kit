import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildContextPack, RANKING_WEIGHTS } from "../../../src/core/context/pack.js";

let repo: { rootPath: string; cleanup(): Promise<void> };

const SECRET_VALUE = "AKIAIOSFODNN7EXAMPLE";
const WIN_ABS = "C:\\Users\\fixture-user\\AppData\\Local\\Temp\\cache";

beforeAll(async () => {
  const rootPath = await mkdtemp(path.join(tmpdir(), "ackit-pack-"));
  repo = { rootPath, cleanup: () => rm(rootPath, { recursive: true, force: true }) };
  const r = rootPath;
  await writeFile(path.join(r, "README.md"), "# Project readme\n");
  await mkdir(path.join(r, "docs"), { recursive: true });
  await writeFile(path.join(r, "docs", "guide.md"), "Guide body with real content.\n");
  await mkdir(path.join(r, "src"), { recursive: true });
  await writeFile(path.join(r, "src", "app.ts"), "export const app = 1;\n");
  // Candidate with planted secret → must be excluded.
  await writeFile(path.join(r, "secrets.txt"), `token=${SECRET_VALUE}\n`);
  // Candidate with a machine-local Windows path → scrubbed.
  await writeFile(path.join(r, "notes.md"), `Cache lives at ${WIN_ABS} for local runs.\n`);
});

afterAll(async () => {
  await repo.cleanup();
});

async function pack(options: Parameters<typeof buildContextPack>[1] = {}) {
  return buildContextPack({ canonicalPath: repo.rootPath }, options);
}

describe("context pack engine (REQ-CTX-001..004)", () => {
  it("is byte-identical across consecutive runs (no timestamps in contract)", async () => {
    const first = await pack({ format: "json" });
    const second = await pack({ format: "json" });
    expect(second.json).toBe(first.json);
    const firstMd = await pack();
    const secondMd = await pack();
    expect(secondMd.markdown).toBe(firstMd.markdown);
  });

  it("excludes secret-bearing files; raw value absent from markdown and json", async () => {
    const result = await pack({ format: "json" });
    const entry = result.manifest.find((item) => item.relativePath === "secrets.txt");
    expect(entry?.action).toBe("excluded");
    expect(entry?.reason).toContain("secret");
    expect(result.json).not.toContain(SECRET_VALUE);
    const md = await pack();
    expect(md.markdown).not.toContain(SECRET_VALUE);
  });

  it("scrubs machine-local absolute paths out of emitted content (Windows-style)", async () => {
    const result = await pack();
    expect(result.markdown).not.toContain("C:\\Users\\fixture-user");
    expect(result.markdown).toContain("<local-path>");
    const scrubbedEntry = result.manifest.find((item) => item.relativePath === "notes.md");
    expect(scrubbedEntry?.action).toBe("scrubbed");
    void WIN_ABS;
  });

  it("emits exactly one manifest entry per file, scrubbed-included files keep the scrubbed action", async () => {
    const result = await pack({ format: "json" });
    const paths = result.manifest.map((item) => item.relativePath);
    expect(new Set(paths).size).toBe(paths.length);
    const notesEntries = result.manifest.filter((item) => item.relativePath === "notes.md");
    expect(notesEntries).toHaveLength(1);
    expect(notesEntries[0]?.action).toBe("scrubbed");
    expect(notesEntries[0]?.reason).toContain("machine-local absolute path");
    expect(notesEntries[0]?.reason).toContain("score ");
  });

  it("archived task history does not crowd out active material at constrained budgets", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-pack-archive-"));
    try {
      const agents = `# Agents\n${"follow the repository rules carefully\n".repeat(72)}`;
      const source = "export const value = 1;\n// source line with enough body\n".repeat(45);
      const history = `# Completed\n${"historical filler text from a finished task\n".repeat(130)}`;
      await writeFile(path.join(dir, "AGENTS.md"), agents);
      await mkdir(path.join(dir, "src"), { recursive: true });
      await writeFile(path.join(dir, "src", "main.ts"), source);
      await mkdir(path.join(dir, "docs", "tasks", "archive"), { recursive: true });
      await writeFile(path.join(dir, "docs", "tasks", "archive", "history.md"), history);
      const result = await buildContextPack(
        { canonicalPath: dir },
        { format: "json", maxTokens: 1600 },
      );
      const included = result.manifest
        .filter((entry) => entry.action === "included" || entry.action === "scrubbed")
        .map((entry) => entry.relativePath);
      expect(included).toContain("AGENTS.md");
      expect(included).toContain("src/main.ts");
      expect(included).not.toContain("docs/tasks/archive/history.md");
      const historyEntry = result.manifest.find(
        (entry) => entry.relativePath === "docs/tasks/archive/history.md",
      );
      expect(historyEntry?.action).toBe("excluded");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("budget-exhausted scrubbed candidates get a single excluded entry (no contradictory scrubbed entry)", async () => {
    const result = await pack({ format: "json", maxTokens: 1 });
    const notesEntries = result.manifest.filter((item) => item.relativePath === "notes.md");
    expect(notesEntries).toHaveLength(1);
    expect(notesEntries[0]?.action).toBe("excluded");
    expect(notesEntries[0]?.reason.startsWith("budget exhausted")).toBe(true);
    expect(notesEntries[0]?.reason).toContain("machine-local absolute path");
  });

  it("ranking order matches the documented weight table for a golden fixture", async () => {
    // Explicit include + changed + instruction scope beats plain docs file.
    const result = await pack({ format: "json", includeGlobs: ["src/**"], maxTokens: 100000 });
    const includedOrder = result.manifest
      .filter((entry) => entry.action === "included")
      .map((entry) => entry.relativePath);
    expect(includedOrder.indexOf("src/app.ts")).toBeGreaterThanOrEqual(0);
    const guideReason =
      result.manifest.find((entry) => entry.relativePath === "docs/guide.md")?.reason ?? "";
    const appReason =
      result.manifest.find((entry) => entry.relativePath === "src/app.ts")?.reason ?? "";
    const scoreOf = (reason: string): number => Number.parseInt(reason.replace("score ", ""), 10);
    expect(scoreOf(appReason)).toBeGreaterThan(scoreOf(guideReason));
    expect(RANKING_WEIGHTS.explicitInclude).toBe(100);
  });

  it("budget exhaustion excludes remaining files with explained reasons", async () => {
    const result = await pack({ format: "json", maxTokens: 1 });
    const excluded = result.manifest.filter(
      (entry) => entry.action === "excluded" && entry.reason.startsWith("budget exhausted"),
    );
    expect(excluded.length).toBeGreaterThan(0);
    expect(result.totalIncludedTokens).toBeLessThanOrEqual(30);
  });

  it("--changed mode restricts candidates to the changed set (REQ-CTX-001)", async () => {
    const result = await pack({ format: "json", restrictToFiles: ["README.md"] });
    const included = result.manifest
      .filter((entry) => entry.action === "included")
      .map((entry) => entry.relativePath);
    expect(included).toEqual(["README.md"]);
    const others = result.manifest.filter(
      (entry) =>
        entry.action === "excluded" && entry.reason.includes("outside requested changed-file set"),
    );
    expect(others.length).toBeGreaterThan(0);
  });

  it("deduplicates identical content by hash", async () => {
    await mkdir(path.join(repo.rootPath, "copy"), { recursive: true });
    await writeFile(path.join(repo.rootPath, "copy", "same.txt"), "identical bytes\n");
    await writeFile(path.join(repo.rootPath, "original.txt"), "identical bytes\n");
    const result = await pack({ format: "json" });
    const dupes = result.manifest.filter(
      (entry) => entry.action === "excluded" && entry.reason.startsWith("duplicate of"),
    );
    expect(dupes.length).toBeGreaterThanOrEqual(1);
  });

  it("honors traversal limits during discovery (audit run-1 fix 3)", async () => {
    const unlimited = await pack({ format: "json", maxTokens: 100_000 });
    const unlimitedIncluded = unlimited.manifest.filter((item) => item.action === "included");
    expect(unlimitedIncluded.length).toBeGreaterThan(2);
    const limited = await pack({ format: "json", maxTokens: 100_000, limits: { maxFiles: 2 } });
    const limitedIncluded = limited.manifest.filter((item) => item.action === "included");
    expect(limitedIncluded.length).toBeLessThanOrEqual(2);
    expect(limitedIncluded.length).toBeLessThan(unlimitedIncluded.length);
  });
});
