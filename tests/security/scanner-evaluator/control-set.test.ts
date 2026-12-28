import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { compareCase, describeDiff, type OracleCase, runOracleCase } from "./evaluator.js";

/**
 * TASK-0174 independent control set: expectations hand-labelled from rule
 * contracts BEFORE any engine run (see control-oracle.json note). This set
 * complements the regression oracle (oracle.json) — it exists to catch
 * generalisation failures the harvested expectations cannot.
 * `ambiguous` cases pin current behaviour for an undecided policy and are
 * excluded from accuracy denominators.
 */

const oracleUrl = new URL("./control-oracle.json", import.meta.url);
const data = JSON.parse(await readFile(oracleUrl, "utf8")) as {
  cases: Array<OracleCase & { status: "expect" | "ambiguous" }>;
};

describe("independent scanner control set (TASK-0174)", () => {
  it("covers every catalog rule with positives and negatives", () => {
    const ids = data.cases.map((c) => c.id);
    for (const rule of [
      "001",
      "002",
      "003",
      "004",
      "005",
      "010",
      "020",
      "040",
      "050",
      "070",
      "080",
    ]) {
      expect(
        ids.some((id) => id.includes(`-${rule}-pos`)),
        rule,
      ).toBe(true);
      expect(
        ids.some((id) => id.includes(`-${rule}-neg`)),
        rule,
      ).toBe(true);
    }
  });

  for (const oracleCase of data.cases) {
    it(`${oracleCase.id} [${oracleCase.status}] matches hand-labelled expectation`, async () => {
      const run = await runOracleCase(oracleCase);
      const diff = compareCase(oracleCase, run.streams, run.diagnostics);
      const failures = describeDiff(diff);
      expect(failures, `${oracleCase.id}: ${failures}`).toBe("");
    });
  }
});
