import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import type { Finding } from "../../../src/core/scanner/types.js";
import {
  compareCase,
  compareStream,
  describeDiff,
  type FindingStreams,
  isExact,
  type OracleCase,
  runOracleCase,
  splitStreams,
} from "./evaluator.js";

/**
 * TASK-0173 strict scanner accuracy matrix. Every oracle case runs through
 * the real catalog in a fresh temp root and must match exactly — rule,
 * file, line, column, count, redacted evidence, and stream (active /
 * suppressed / ACKIT099 advisory). `known-gap` cases pin current behaviour
 * with a recorded reason; they fail loudly when behaviour drifts either
 * way, so a fix forces reclassification instead of silent absorption.
 */

const oracleUrl = new URL("./oracle.json", import.meta.url);
const oracle = JSON.parse(await readFile(oracleUrl, "utf8")) as { cases: OracleCase[] };

function fakeFinding(partial: Partial<Finding>): Finding {
  return {
    ruleId: "ACKIT003",
    severity: "high",
    category: "secrets",
    message: "synthetic",
    relativePath: "a.ts",
    line: 1,
    column: 1,
    fingerprint: "0000000000000000",
    evidence: "synt****ic",
    remediation: "synthetic",
    documentationKey: "rules/ACKIT003",
    suppressed: false,
    suppressionReason: null,
    ...partial,
  } as Finding;
}

function emptyStreams(): FindingStreams {
  return { active: [], suppressed: [], advisories: [] };
}

function oracleExpectation(partial: Partial<OracleCase["expect"]>): OracleCase["expect"] {
  return { active: [], suppressed: [], advisories: [], diagnostics: [], ...partial };
}

describe("strict evaluator self-tests (fabricated outputs must never pass)", () => {
  const twoExpected = [
    { ruleId: "ACKIT003", relativePath: "a.ts", line: 1, column: 7 },
    { ruleId: "ACKIT003", relativePath: "a.ts", line: 1, column: 28 },
  ];

  it("missing second expected finding is FN, never a pass", () => {
    const actual = [fakeFinding({ column: 7 })];
    const diff = compareStream(twoExpected, actual);
    expect(diff.missing).toEqual(["ACKIT003|a.ts|1|28"]);
    expect(diff.extra).toEqual([]);
  });

  it("extra wrong finding is FP, never a pass", () => {
    const actual = [
      fakeFinding({ column: 7 }),
      fakeFinding({ column: 28 }),
      fakeFinding({ column: 40 }),
    ];
    const diff = compareStream(twoExpected, actual);
    expect(diff.extra).toEqual(["ACKIT003|a.ts|1|40"]);
    expect(diff.missing).toEqual([]);
  });

  it("duplicated record (actual twice, expected once) fails", () => {
    const diff = compareStream(
      [twoExpected[0] as (typeof twoExpected)[number]],
      [fakeFinding({ column: 7 }), fakeFinding({ column: 7 })],
    );
    expect(diff.extra).toHaveLength(1);
  });

  it("wrong line or column fails", () => {
    expect(
      compareStream(twoExpected, [fakeFinding({ column: 7 }), fakeFinding({ column: 28, line: 2 })])
        .missing,
    ).toContain("ACKIT003|a.ts|1|28");
    expect(
      compareStream(twoExpected, [fakeFinding({ column: 8 }), fakeFinding({ column: 28 })]).extra,
    ).toContain("ACKIT003|a.ts|1|8");
  });

  it("suppression under the wrong rule fails in both streams", () => {
    const oracleCase: OracleCase = {
      id: "selftest-wrong-rule-suppression",
      status: "expect",
      files: {},
      expect: oracleExpectation({
        suppressed: [{ ruleId: "ACKIT003", relativePath: "a.ts", line: 2, column: 7 }],
      }),
    };
    const streams = splitStreams([
      fakeFinding({ ruleId: "ACKIT001", line: 2, column: 7, suppressed: true }),
    ]);
    const diff = compareCase(oracleCase, streams, []);
    expect(isExact(diff)).toBe(false);
    expect(diff.suppressed.missing).toEqual(["ACKIT003|a.ts|2|7"]);
    expect(diff.suppressed.extra).toEqual(["ACKIT001|a.ts|2|7"]);
  });

  it("active expected but actually suppressed (and vice versa) fails", () => {
    const oracleCase: OracleCase = {
      id: "selftest-stream-swap",
      status: "expect",
      files: {},
      expect: oracleExpectation({
        active: [{ ruleId: "ACKIT003", relativePath: "a.ts", line: 1, column: 7 }],
      }),
    };
    const diff = compareCase(oracleCase, splitStreams([fakeFinding({ suppressed: true })]), []);
    expect(isExact(diff)).toBe(false);
    expect(diff.active.missing).toHaveLength(1);
    expect(diff.suppressed.extra).toHaveLength(1);
  });

  it("empty actual output never satisfies a non-empty expectation", () => {
    const diff = compareStream(twoExpected, []);
    expect(diff.missing).toHaveLength(2);
  });

  it("ACKIT099 advisory is its own stream: advisory alone cannot satisfy an active expectation", () => {
    const oracleCase: OracleCase = {
      id: "selftest-advisory-stream",
      status: "expect",
      files: {},
      expect: oracleExpectation({
        active: [{ ruleId: "ACKIT003", relativePath: "a.ts", line: 1, column: 7 }],
      }),
    };
    const diff = compareCase(
      oracleCase,
      splitStreams([fakeFinding({ ruleId: "ACKIT099", category: "hygiene" })]),
      [],
    );
    expect(isExact(diff)).toBe(false);
    expect(diff.advisories.extra).toEqual(["ACKIT099|a.ts|1|1"]);
  });

  it("expected ACKIT099 advisory but actual active finding at same location fails both streams (TASK-0175)", () => {
    const oracleCase: OracleCase = {
      id: "selftest-advisory-to-active-swap",
      status: "expect",
      files: {},
      expect: oracleExpectation({
        advisories: [{ ruleId: "ACKIT099", relativePath: "a.ts", line: 1, column: 1 }],
      }),
    };
    const diff = compareCase(
      oracleCase,
      splitStreams([fakeFinding({ ruleId: "ACKIT003", line: 1, column: 1 })]),
      [],
    );
    expect(isExact(diff)).toBe(false);
    expect(diff.advisories.missing).toEqual(["ACKIT099|a.ts|1|1"]);
    expect(diff.active.extra).toEqual(["ACKIT003|a.ts|1|1"]);
  });

  it("duplicated ACKIT099 advisory (expected once, actual twice) fails (TASK-0175)", () => {
    const diff = compareStream(
      [{ ruleId: "ACKIT099", relativePath: "a.ts", line: 1, column: 1 }],
      [
        fakeFinding({ ruleId: "ACKIT099", category: "hygiene" }),
        fakeFinding({ ruleId: "ACKIT099", category: "hygiene" }),
      ],
    );
    expect(diff.extra).toEqual(["ACKIT099|a.ts|1|1"]);
    expect(diff.missing).toEqual([]);
  });

  it("evidence disagreement at the right location fails", () => {
    const diff = compareStream(
      [
        {
          ruleId: "ACKIT001",
          relativePath: "a.txt",
          line: 1,
          column: 5,
          evidence: "AKIA**************LE",
        },
      ],
      [
        fakeFinding({
          ruleId: "ACKIT001",
          relativePath: "a.txt",
          column: 5,
          evidence: "AKIA**************XX",
        }),
      ],
    );
    expect(diff.evidenceMismatch).toHaveLength(1);
    expect(diff.missing).toEqual([]);
    expect(diff.extra).toEqual([]);
  });

  it("exact match passes", () => {
    const diff = compareStream(twoExpected, [
      fakeFinding({ column: 7 }),
      fakeFinding({ column: 28 }),
    ]);
    expect(diff).toEqual({ missing: [], extra: [], evidenceMismatch: [] });
  });
});

describe("strict scanner oracle matrix (TASK-0173)", () => {
  it("oracle covers the rebuilt 54-case crosswalk plus catalog extras", () => {
    expect(oracle.cases.length).toBeGreaterThanOrEqual(54);
    const ids = new Set(oracle.cases.map((c) => c.id));
    for (const required of [
      "01-aws",
      "50-valid-ts-suppression",
      "e1-050-missing-version",
      "47-pkg-pretty-latest",
    ]) {
      expect(ids.has(required)).toBe(true);
    }
  });

  for (const oracleCase of oracle.cases) {
    it(`${oracleCase.id} [${oracleCase.status}] matches exactly`, async () => {
      const run = await runOracleCase(oracleCase);
      const diff = compareCase(oracleCase, run.streams, run.diagnostics);
      const failures = describeDiff(diff);
      expect(failures, `${oracleCase.id}: ${failures}`).toBe("");
      if (oracleCase.status === "known-gap") {
        // Pinned current behaviour: the case must keep documenting the gap.
        expect(oracleCase.note, `${oracleCase.id} known-gap needs a reason`).toBeTruthy();
      }
    });
  }

  it("incremental (filterPaths) results agree with the full scan on the same root", async () => {
    const files = {
      "a.json": '{"password":"fixture-value-127"}\n',
      "b.txt": "TODO: later\nurl = postgres://appuser:fixture-123@db.internal:5432/app\n",
      "c.ts": "if (password === expected) {}\n",
    };
    const full = await runOracleCase({
      id: "incr-full",
      status: "expect",
      files,
      expect: oracleExpectation({}),
    });
    const subset = await runOracleCase({
      id: "incr-subset",
      status: "expect",
      files,
      filterPaths: ["a.json"],
      expect: oracleExpectation({}),
    });
    const expectedSubset = full.streams.active
      .filter((f) => f.relativePath === "a.json")
      .map((f) => ({
        ruleId: f.ruleId,
        relativePath: f.relativePath,
        line: f.line,
        column: f.column,
        evidence: f.evidence,
      }));
    const diff = compareStream(expectedSubset, subset.streams.active);
    expect(diff.missing).toEqual([]);
    expect(diff.extra).toEqual([]);
    // Empty incremental set: no files, no findings — never a vacuous pass
    // over the non-empty full result.
    const empty = await runOracleCase({
      id: "incr-empty",
      status: "expect",
      files,
      filterPaths: [],
      expect: oracleExpectation({}),
    });
    expect(empty.filesScanned).toBe(0);
    expect(empty.streams.active).toEqual([]);
    expect(emptyStreams().active).toEqual([]);
  });
});
