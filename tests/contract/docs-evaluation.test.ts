/**
 * Local 100-question documentation evaluation (TASK-0160 area H) + dataset
 * integrity. The evaluator (`tests/eval/context7-model.ts`) is a LOCAL
 * retrieval model over the Context7-selected corpus: questions never contain
 * their expected path, only indexed documents are searched, and a question
 * passes only when the expected section is in the top 3 AND carries every
 * required fact (and no forbidden claim). This is not the official Context7
 * benchmark; it is a comparable before/after measure for this repository.
 */
import { promises as fsp } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  type Context7Config,
  collectIndexedFiles,
  type DocSection,
  type EvalQuestion,
  evaluateQuestion,
  splitSections,
} from "../eval/context7-model.js";
import questionsJson from "../eval/questions.json" with { type: "json" };

const repoRoot = path.resolve(process.cwd());
const questions = questionsJson as EvalQuestion[];

const EXPECTED_COUNTS: Record<string, number> = {
  install: 10,
  cli: 20,
  config: 10,
  context: 10,
  "agent-integration": 10,
  tasks: 10,
  "mcp-sdk": 10,
  "security-troubleshooting": 10,
  "evidence-verification": 10,
};

async function loadCorpus(): Promise<DocSection[]> {
  const config = JSON.parse(
    await fsp.readFile(path.join(repoRoot, "context7.json"), "utf8"),
  ) as Context7Config;
  const files = await collectIndexedFiles(repoRoot, config);
  const sections: DocSection[] = [];
  for (const file of files) {
    const content = await fsp.readFile(file.absPath, "utf8");
    sections.push(...splitSections(file.relPath, content));
  }
  return sections;
}

describe("docs evaluation dataset integrity", () => {
  it("contains exactly 100 unique questions with the fixed category distribution", () => {
    expect(questions).toHaveLength(100);
    const ids = new Set(questions.map((q) => q.id));
    expect(ids.size).toBe(100);
    const byCategory = new Map<string, number>();
    for (const q of questions) byCategory.set(q.category, (byCategory.get(q.category) ?? 0) + 1);
    expect(Object.fromEntries(byCategory)).toEqual(EXPECTED_COUNTS);
  });

  it("every question carries id, category, question, facts and an expected section", () => {
    for (const q of questions) {
      expect(q.id, q.id).toMatch(/^[A-Z]{3}-\d{2}$/);
      expect(q.question.length, q.id).toBeGreaterThan(10);
      expect(q.facts.length, q.id).toBeGreaterThan(0);
      expect(q.expect.file.length, q.id).toBeGreaterThan(0);
      expect(q.expect.headingContains.length, q.id).toBeGreaterThan(0);
      // The expected path must never leak into the retrieval query.
      expect(q.question.toLowerCase(), q.id).not.toContain(q.expect.file.toLowerCase());
    }
  });

  it("includes the three diagnostic questions verbatim", () => {
    const texts = new Set(questions.map((q) => q.question));
    expect(
      texts.has(
        "How do I install ACKit and initialize an existing Git repository without overwriting my AGENTS.md?",
      ),
    ).toBe(true);
    expect(
      texts.has(
        "How do I complete an ACKit task with fresh evidence and independent verification? Show exact CLI commands.",
      ),
    ).toBe(true);
    expect(
      texts.has(
        "How can I generate a token limited context pack for a task and inspect what was excluded?",
      ),
    ).toBe(true);
  });
});

describe("docs evaluation (local retrieval over the Context7 corpus)", () => {
  it("answers at least 96/100 with zero missing critical scenarios", async () => {
    const sections = await loadCorpus();
    const results = questions.map((q) => evaluateQuestion(q, sections));
    const passed = results.filter((r) => r.pass);
    const byCategory = new Map<string, { pass: number; total: number }>();
    for (const r of results) {
      const entry = byCategory.get(r.category) ?? { pass: 0, total: 0 };
      entry.total++;
      if (r.pass) entry.pass++;
      byCategory.set(r.category, entry);
    }
    const lines = [
      `[docs-eval] corpus sections: ${sections.length}`,
      `[docs-eval] score: ${passed.length}/100`,
      ...[...byCategory.entries()].sort().map(([c, v]) => `[docs-eval] ${c}: ${v.pass}/${v.total}`),
      ...results
        .filter((r) => !r.pass)
        .map(
          (r) =>
            `[docs-eval] FAIL ${r.id} inTop3=${r.inTop3} sectionInCorpus=${r.sectionInCorpus} missingFacts=${JSON.stringify(r.missingFacts)}`,
        ),
    ];
    console.log(lines.join("\n"));
    const criticalFailures = results.filter((r) => r.critical && !r.pass).map((r) => r.id);
    expect(criticalFailures, `critical failures: ${criticalFailures.join(", ")}`).toEqual([]);
    expect(passed.length).toBeGreaterThanOrEqual(96);
  }, 180_000);
});
