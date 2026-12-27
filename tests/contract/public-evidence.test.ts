import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * TASK-0173: the committed public-evidence record is internally
 * inconsistent (header totals 668/31,100 vs per-repo row sums
 * 581/31,350). The rows are the preserved record and must not be silently
 * rewritten; the docs must carry the discrepancy annotation instead. This
 * test pins both facts so neither can drift unnoticed. If the evidence is
 * ever regenerated with `benchmarks/run-public.mjs`, update the pins and
 * the annotation together.
 */

const root = path.resolve(import.meta.dirname, "../..");

describe("public benchmark evidence consistency (TASK-0173)", () => {
  it("preserved per-repo rows sum to the recorded 581 / 31,350", async () => {
    const data = JSON.parse(
      await readFile(path.join(root, "benchmarks/public-evidence.json"), "utf8"),
    ) as {
      repoCount: number;
      totalFiles: number;
      totalFindings: number;
      repos: Array<{ filesScanned: number; findings: number }>;
    };
    expect(data.repoCount).toBe(20);
    expect(data.repos).toHaveLength(20);
    const findings = data.repos.reduce((sum, repo) => sum + repo.findings, 0);
    const files = data.repos.reduce((sum, repo) => sum + repo.filesScanned, 0);
    expect(findings).toBe(581);
    expect(files).toBe(31350);
    // Header still carries the historical (disagreeing) totals — pinned so
    // any future regeneration is a deliberate, reviewed change.
    expect(data.totalFindings).toBe(668);
    expect(data.totalFiles).toBe(31100);
  });

  it("docs annotate the discrepancy instead of presenting header totals as sums", async () => {
    const md = await readFile(path.join(root, "docs/benchmarks/public-evidence.md"), "utf8");
    expect(md).toContain("581 findings");
    expect(md).toContain("31,350 files");
    expect(md).toContain("6 ecosystems");
    expect(md).toContain("incrementalSkipRatio");
    expect(md).toContain("not a measured cache hit ratio");
    expect(md).toContain("check-thresholds.mjs");
  });

  it("benchmark README names the proxy honestly", async () => {
    const md = await readFile(path.join(root, "benchmarks/README.md"), "utf8");
    expect(md).toContain("incrementalSkipRatio");
    expect(md).toContain("no cache hit/miss counters exist");
    expect(md).toContain("check-thresholds.mjs");
  });
});
