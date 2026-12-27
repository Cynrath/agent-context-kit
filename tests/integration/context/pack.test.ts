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

  // TASK-0173: dedupe must never let an excluded candidate claim the hash,
  // and the documented single `changed` weight must be applied exactly once.
  async function packFixture(
    files: Record<string, string>,
    options: Parameters<typeof buildContextPack>[1],
  ) {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-pack-dedupe-"));
    try {
      for (const [name, body] of Object.entries(files)) {
        const full = path.join(dir, name);
        await mkdir(path.dirname(full), { recursive: true });
        await writeFile(full, body, "utf8");
      }
      return await buildContextPack({ canonicalPath: dir }, { format: "json", ...options });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  function entryOf(
    result: Awaited<ReturnType<typeof packFixture>>,
    relativePath: string,
  ): { action: string; reason: string } {
    const entry = result.manifest.find((item) => item.relativePath === relativePath);
    if (!entry) throw new Error(`missing manifest entry for ${relativePath}`);
    return entry;
  }

  function scoreOf(entry: { reason: string }): number {
    const match = /score (-?\d+)/.exec(entry.reason);
    if (!match?.[1]) throw new Error(`no score in reason: ${entry.reason}`);
    return Number.parseInt(match[1], 10);
  }

  const DUP_BODY = "identical content for dedupe experiments 0123456789\n";

  it("changed-mode: out-of-scope duplicate visited first must not exclude the changed file", async () => {
    const result = await packFixture(
      { "aaa-out.txt": DUP_BODY, "zzz-changed.txt": DUP_BODY },
      { maxTokens: 100000, restrictToFiles: ["zzz-changed.txt"] },
    );
    expect(entryOf(result, "aaa-out.txt").reason).toBe("outside requested changed-file set");
    expect(entryOf(result, "zzz-changed.txt").action).toBe("included");
  });

  it("changed-mode: reverse order keeps the changed file and marks the other duplicate", async () => {
    const result = await packFixture(
      { "aaa-out.txt": DUP_BODY, "zzz-changed.txt": DUP_BODY },
      { maxTokens: 100000, restrictToFiles: ["aaa-out.txt"] },
    );
    expect(entryOf(result, "aaa-out.txt").action).toBe("included");
    // Out-of-scope files are eligibility-excluded before dedupe, so the
    // reason names the restriction — never "duplicate of" an excluded owner.
    expect(entryOf(result, "zzz-changed.txt").reason).toBe("outside requested changed-file set");
  });

  it("changed-mode: two out-of-scope duplicates are both outside-set, never duplicate-of-excluded", async () => {
    const result = await packFixture(
      { "aaa-out.txt": DUP_BODY, "bbb-out.txt": DUP_BODY, "ccc-in.txt": "unique in-scope body\n" },
      { maxTokens: 100000, restrictToFiles: ["ccc-in.txt"] },
    );
    expect(entryOf(result, "aaa-out.txt").reason).toBe("outside requested changed-file set");
    expect(entryOf(result, "bbb-out.txt").reason).toBe("outside requested changed-file set");
    expect(entryOf(result, "ccc-in.txt").action).toBe("included");
  });

  it("changed weight is applied exactly once in restrict mode (documented +60)", async () => {
    const result = await packFixture(
      { "only.txt": "unique body for single changed-weight check\n" },
      { maxTokens: 100000, restrictToFiles: ["only.txt"] },
    );
    // .txt type weight (2) + changed (60) = 62; double-counting would give 122.
    expect(scoreOf(entryOf(result, "only.txt"))).toBe(62);
  });

  it("changed weight is applied exactly once when restrict and task-changed coincide", async () => {
    const result = await packFixture(
      { "only.txt": "unique body for single changed-weight check\n" },
      {
        maxTokens: 100000,
        restrictToFiles: ["only.txt"],
        taskContext: {
          declaredScopeGlobs: [],
          referencePaths: [],
          changedFiles: ["only.txt"],
        },
      },
    );
    expect(scoreOf(entryOf(result, "only.txt"))).toBe(62);
  });

  it("changed weight is applied exactly once via task context alone", async () => {
    const result = await packFixture(
      { "only.txt": "unique body for single changed-weight check\n" },
      {
        maxTokens: 100000,
        taskContext: { declaredScopeGlobs: [], referencePaths: [], changedFiles: ["only.txt"] },
      },
    );
    expect(scoreOf(entryOf(result, "only.txt"))).toBe(62);
  });

  it("explicit include wins dedupe over an earlier plain duplicate", async () => {
    const result = await packFixture(
      { "aaa-plain.txt": DUP_BODY, "zzz-inc.txt": DUP_BODY },
      { maxTokens: 100000, includeGlobs: ["zzz-inc.txt"] },
    );
    expect(entryOf(result, "zzz-inc.txt").action).toBe("included");
    expect(entryOf(result, "aaa-plain.txt").reason).toBe("duplicate of zzz-inc.txt");
  });

  it("active file wins dedupe over same-content archived history", async () => {
    // AGENTS.md carries instruction-scope weight; the archived twin carries
    // the same scope weights minus the archived-history penalty, so the
    // active file must win regardless of discovery order.
    const result = await packFixture(
      {
        "docs/tasks/archive/old.md": DUP_BODY,
        "AGENTS.md": DUP_BODY,
      },
      { maxTokens: 100000 },
    );
    expect(entryOf(result, "AGENTS.md").action).toBe("included");
    expect(entryOf(result, "docs/tasks/archive/old.md").reason).toBe("duplicate of AGENTS.md");
  });

  it("equal-score duplicates resolve deterministically by path order", async () => {
    const result = await packFixture(
      { "bbb.txt": DUP_BODY, "aaa.txt": DUP_BODY },
      { maxTokens: 100000 },
    );
    expect(entryOf(result, "aaa.txt").action).toBe("included");
    expect(entryOf(result, "bbb.txt").reason).toBe("duplicate of aaa.txt");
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
