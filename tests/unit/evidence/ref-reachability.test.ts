import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  EVIDENCE_PROBLEM_CODES,
  type EvidenceRegistry,
  validateEvidence,
} from "../../../src/core/evidence/index.js";

/**
 * TASK-0174: path-like evidence refs must resolve (ADR-0026 §2 structural
 * completeness, same referential-integrity class as forged-criterion
 * rejection). The contract still never executes evidence or judges
 * semantic satisfaction — an existing-but-irrelevant ref passes, a
 * command-string ref is not a path and is never existence-checked.
 */

let rootPath = "";

beforeAll(async () => {
  rootPath = await mkdtemp(path.join(tmpdir(), "ackit-evidence-refs-"));
  await writeFile(path.join(rootPath, "present.md"), "# present\n");
});

afterAll(async () => {
  await rm(rootPath, { recursive: true, force: true });
});

function registryWithRef(ref: string, type: "test" | "benchmark" = "test"): EvidenceRegistry {
  return {
    schemaId: "ackit.evidence.v2",
    taskId: "TASK-0001",
    criteria: [
      {
        id: "AC-001",
        requirement: "probe criterion",
        status: "verified",
        evidence: [{ type, ref, recordedAt: "2026-12-27" }],
      },
    ],
    updatedAt: "2026-12-27",
  };
}

describe("evidence ref reachability (TASK-0174)", () => {
  it("missing relative path-like ref is EVIDENCE_REF_INVALID when root is known", () => {
    const result = validateEvidence(registryWithRef("tests/no-such-file.test.ts"), {
      rootPath,
    });
    expect(result.ok).toBe(false);
    expect(
      result.problems.some((p) => p.code === EVIDENCE_PROBLEM_CODES.evidenceRefInvalid),
    ).toBe(true);
  });

  it("existing relative ref passes", () => {
    const result = validateEvidence(registryWithRef("present.md"), { rootPath });
    expect(result.problems.filter((p) => p.code === EVIDENCE_PROBLEM_CODES.evidenceRefInvalid)).toEqual(
      [],
    );
    expect(result.ok).toBe(true);
  });

  it("missing absolute path-like ref is invalid; existing absolute passes", () => {
    const missing = validateEvidence(
      registryWithRef("C:/definitely/missing/results.json", "benchmark"),
      { rootPath },
    );
    expect(missing.problems.some((p) => p.code === EVIDENCE_PROBLEM_CODES.evidenceRefInvalid)).toBe(
      true,
    );
    const presentAbs = path.join(rootPath, "present.md");
    expect(existsSync(presentAbs)).toBe(true);
    const ok = validateEvidence(registryWithRef(presentAbs, "benchmark"), { rootPath });
    expect(ok.problems.filter((p) => p.code === EVIDENCE_PROBLEM_CODES.evidenceRefInvalid)).toEqual(
      [],
    );
  });

  it("command-string and prose refs are not path-checked", () => {
    for (const ref of [
      "pnpm test 1695 passed/4 skipped",
      "CI run 52104602764 exact-head all pass",
      "TEMP engines-samples-v2.ndjson interleaved comparison (local record)",
    ]) {
      const result = validateEvidence(registryWithRef(ref, "benchmark"), { rootPath });
      expect(
        result.problems.filter((p) => p.code === EVIDENCE_PROBLEM_CODES.evidenceRefInvalid),
        ref,
      ).toEqual([]);
    }
  });

  it("glob-like and line-anchored refs: glob skipped, anchor target checked", () => {
    const glob = validateEvidence(registryWithRef("tests/*.test.ts"), { rootPath });
    expect(glob.problems.filter((p) => p.code === EVIDENCE_PROBLEM_CODES.evidenceRefInvalid)).toEqual(
      [],
    );
    const anchoredMissing = validateEvidence(registryWithRef("nope.ts:42"), { rootPath });
    expect(
      anchoredMissing.problems.some((p) => p.code === EVIDENCE_PROBLEM_CODES.evidenceRefInvalid),
    ).toBe(true);
    const anchoredPresent = validateEvidence(registryWithRef("present.md:1"), { rootPath });
    expect(
      anchoredPresent.problems.filter((p) => p.code === EVIDENCE_PROBLEM_CODES.evidenceRefInvalid),
    ).toEqual([]);
  });

  it("without a known root the check is skipped (pure-structure callers unchanged)", () => {
    const result = validateEvidence(registryWithRef("tests/no-such-file.test.ts"), {});
    expect(result.problems.filter((p) => p.code === EVIDENCE_PROBLEM_CODES.evidenceRefInvalid)).toEqual(
      [],
    );
    expect(result.ok).toBe(true);
  });
});
