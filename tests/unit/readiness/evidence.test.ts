import { describe, expect, it } from "vitest";
import { InstructionNodeSchema } from "../../../src/core/instructions/types.js";
import { scoreRepository } from "../../../src/core/readiness/index.js";
import type { ReadinessInputs } from "../../../src/core/readiness/types.js";
import type { Finding } from "../../../src/core/scanner/types.js";

const candidate: Finding = {
  ruleId: "ACKIT002",
  severity: "critical",
  category: "secrets",
  message: "private key",
  relativePath: "fixtures/temporary.pem",
  line: 9,
  column: 1,
  fingerprint: "key-evidence",
  evidence: "redacted-key-shape",
  remediation: "Remove test shape.",
  documentationKey: "rules/ACKIT002",
  suppressed: false,
  suppressionReason: null,
};

function cleanInputs(): ReadinessInputs {
  return {
    graph: {
      schemaVersion: 2,
      diagnostics: [],
      nodes: Array.from({ length: 12 }, (_, n) =>
        InstructionNodeSchema.parse({
          id: String(n),
          provider: "copilot",
          kind: "instruction",
          relativePath: ["src", String(n), "AGENTS.md"].join("/"),
          scopeRoot: ["src", String(n)].join("/"),
          applyTo: ["src/**"],
          depth: 2,
          precedence: 100 + n,
          managed: false,
          checksum: String(n),
          tokenEstimate: 320,
          status: "ok",
          references: ["guide-a.md", "guide-b.md", "guide-c.md"],
        }),
      ),
    },
    pack: {
      maxTokens: 6000,
      totalIncludedTokens: 5990,
      manifest: Array.from({ length: 12 }, (_, n) => ({
        action: "included",
        relativePath: ["docs", `${String(n)}.md`].join("/"),
        estimatedTokens: 499,
        bytes: 1900,
        sha256: String(n),
        reason: "score 25",
      })),
    },
    scan: { findings: [], diagnostics: [], filesScanned: 12, aborted: false },
    skills: { skills: [], issues: [] },
    policy: null,
    tasks: { dirExists: false },
  };
}

describe("Readiness deductions rely on observed evidence", () => {
  it("does not fabricate evidence from normal scopes, references or a nearly full pack", () => {
    const report = scoreRepository(cleanInputs());
    expect(report.overall).toBe(100);
    expect(report.deductions).toEqual([]);
  });

  it("uses the actual path and severity of a key and ignores suppressed secrets and audits", () => {
    const input = cleanInputs();
    const suppressed = { ...candidate, suppressed: true, suppressionReason: "reviewed fixture" };
    const advisory: Finding = {
      ...candidate,
      ruleId: "ACKIT099",
      severity: "low",
      category: "hygiene",
    };
    const entropy: Finding = {
      ...candidate,
      ruleId: "ACKIT005",
      severity: "medium",
      category: "hygiene",
    };
    input.scan.findings.push(suppressed, advisory, entropy);
    expect(scoreRepository(input).deductions).toEqual([]);
    input.scan.findings.push(candidate);
    const report = scoreRepository(input);
    expect(report.deductions).toEqual([
      expect.objectContaining({
        id: "READINESS-SEC-PRIVATE-KEY-001",
        severity: "critical",
        evidence: expect.objectContaining({ relativePath: candidate.relativePath, line: 9 }),
      }),
    ]);
  });

  it("names actual duplicate, oversized and low-value manifest entries", () => {
    const input = cleanInputs();
    input.pack.manifest?.push(
      {
        action: "excluded",
        relativePath: "docs/copy.md",
        sha256: "0",
        bytes: 1900,
        estimatedTokens: 0,
        reason: "duplicate of docs/0.md",
      },
      {
        action: "excluded",
        relativePath: "notes/long.md",
        sha256: "long",
        bytes: 38000,
        estimatedTokens: 9500,
        reason: "budget exhausted (needs 9500, remaining 10)",
      },
      {
        action: "included",
        relativePath: "notes/low.txt",
        sha256: "low",
        bytes: 4100,
        estimatedTokens: 1025,
        reason: "score -3",
      },
    );
    const report = scoreRepository(input);
    expect(report.deductions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "READINESS-CTX-DUPLICATE-001",
          evidence: expect.objectContaining({ relativePath: "docs/copy.md" }),
        }),
        expect.objectContaining({
          id: "READINESS-CTX-OVERSIZE-001",
          evidence: expect.objectContaining({ relativePath: "notes/long.md" }),
        }),
        expect.objectContaining({
          id: "READINESS-CTX-LOW-VALUE-001",
          evidence: expect.objectContaining({ relativePath: "notes/low.txt" }),
        }),
      ]),
    );
    expect(scoreRepository(input)).toEqual(report);
  });
});
