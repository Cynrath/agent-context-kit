import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { resolveRepositoryRoot } from "../../../src/core/filesystem/root.js";
import { runScan } from "../../../src/core/scanner/pipeline.js";
import { builtinRegistry } from "../../../src/core/scanner/rules/catalog.js";
import type { Finding } from "../../../src/core/scanner/types.js";

/**
 * Strict per-finding evaluator for the scanner accuracy matrix (TASK-0173).
 *
 * The legacy matrix test asserted only file-level rule inclusion
 * (`toContain`), which passes with extra false positives, missing second
 * findings, and wrong locations. This evaluator instead compares three
 * separate streams — active findings, suppressed originals, and ACKIT099
 * advisories — as multisets keyed by rule + file + line + column (plus
 * redacted evidence when the oracle records it). An unexpected extra
 * finding is a failure (FP), a missing expected finding is a failure (FN),
 * and an empty actual result can never satisfy a non-empty expectation.
 */

export interface ExpectedFinding {
  ruleId: string;
  relativePath: string;
  line: number;
  column: number;
  /** Redacted evidence; omit only where the expectation was authored
   *  against intended (post-fix) behaviour with no measured sample. */
  evidence?: string;
}

export interface ExpectedDiagnostic {
  code: string;
  relativePath: string | null;
}

export interface OracleCase {
  id: string;
  status: "expect" | "known-gap";
  note?: string;
  files: Record<string, string>;
  expect: {
    active: ExpectedFinding[];
    suppressed: ExpectedFinding[];
    advisories: ExpectedFinding[];
    diagnostics: ExpectedDiagnostic[];
  };
  filterPaths?: string[] | null;
}

export interface FindingStreams {
  active: Finding[];
  suppressed: Finding[];
  advisories: Finding[];
}

export function splitStreams(findings: readonly Finding[]): FindingStreams {
  const streams: FindingStreams = { active: [], suppressed: [], advisories: [] };
  for (const finding of findings) {
    if (finding.ruleId === "ACKIT099") streams.advisories.push(finding);
    else if (finding.suppressed) streams.suppressed.push(finding);
    else streams.active.push(finding);
  }
  return streams;
}

function keyOf(f: { ruleId: string; relativePath: string; line: number; column: number }): string {
  return `${f.ruleId}|${f.relativePath}|${f.line}|${f.column}`;
}

export interface StreamDiff {
  /** Expected but absent (or present fewer times) — false negatives. */
  missing: string[];
  /** Present but not expected — false positives. */
  extra: string[];
  /** Location-matched pairs whose recorded evidence disagrees. */
  evidenceMismatch: string[];
}

export function compareStream(
  expected: readonly ExpectedFinding[],
  actual: readonly Finding[],
): StreamDiff {
  const missing: string[] = [];
  const extra: string[] = [];
  const evidenceMismatch: string[] = [];
  const actualByKey = new Map<string, Finding[]>();
  for (const finding of actual) {
    const key = keyOf(finding);
    const bucket = actualByKey.get(key);
    if (bucket) bucket.push(finding);
    else actualByKey.set(key, [finding]);
  }
  for (const want of expected) {
    const key = keyOf(want);
    const bucket = actualByKey.get(key);
    const got = bucket?.shift();
    if (!got) {
      missing.push(key);
      continue;
    }
    if (want.evidence !== undefined && want.evidence !== got.evidence) {
      evidenceMismatch.push(`${key} expected evidence ${want.evidence} got ${got.evidence}`);
    }
  }
  for (const bucket of actualByKey.values()) {
    for (const leftover of bucket) extra.push(keyOf(leftover));
  }
  return { missing, extra, evidenceMismatch };
}

export interface CaseDiff {
  active: StreamDiff;
  suppressed: StreamDiff;
  advisories: StreamDiff;
  diagnosticsMissing: string[];
  diagnosticsExtra: string[];
}

export function compareCase(
  oracleCase: OracleCase,
  streams: FindingStreams,
  diagnostics: readonly { code: string; relativePath?: string | null }[],
): CaseDiff {
  const diagKey = (d: { code: string; relativePath?: string | null }): string =>
    `${d.code}|${d.relativePath ?? ""}`;
  const expectedDiags = oracleCase.expect.diagnostics.map(diagKey).sort();
  const actualDiags = diagnostics.map(diagKey).sort();
  const diagnosticsMissing: string[] = [];
  const diagnosticsExtra: string[] = [];
  const remaining = [...actualDiags];
  for (const want of expectedDiags) {
    const idx = remaining.indexOf(want);
    if (idx < 0) diagnosticsMissing.push(want);
    else remaining.splice(idx, 1);
  }
  diagnosticsExtra.push(...remaining);
  return {
    active: compareStream(oracleCase.expect.active, streams.active),
    suppressed: compareStream(oracleCase.expect.suppressed, streams.suppressed),
    advisories: compareStream(oracleCase.expect.advisories, streams.advisories),
    diagnosticsMissing,
    diagnosticsExtra,
  };
}

export function isExact(diff: CaseDiff): boolean {
  const streams = [diff.active, diff.suppressed, diff.advisories];
  return (
    streams.every(
      (s) => s.missing.length === 0 && s.extra.length === 0 && s.evidenceMismatch.length === 0,
    ) &&
    diff.diagnosticsMissing.length === 0 &&
    diff.diagnosticsExtra.length === 0
  );
}

export function describeDiff(diff: CaseDiff): string {
  const parts: string[] = [];
  const named: Array<[string, StreamDiff]> = [
    ["active", diff.active],
    ["suppressed", diff.suppressed],
    ["advisories", diff.advisories],
  ];
  for (const [name, s] of named) {
    if (s.missing.length > 0) parts.push(`${name} missing(FN): ${s.missing.join(", ")}`);
    if (s.extra.length > 0) parts.push(`${name} extra(FP): ${s.extra.join(", ")}`);
    if (s.evidenceMismatch.length > 0)
      parts.push(`${name} evidence: ${s.evidenceMismatch.join("; ")}`);
  }
  if (diff.diagnosticsMissing.length > 0)
    parts.push(`diagnostics missing: ${diff.diagnosticsMissing.join(", ")}`);
  if (diff.diagnosticsExtra.length > 0)
    parts.push(`diagnostics extra: ${diff.diagnosticsExtra.join(", ")}`);
  return parts.join(" | ");
}

export interface CaseRun {
  streams: FindingStreams;
  diagnostics: Array<{ code: string; relativePath?: string | null }>;
  filesScanned: number;
}

/** Runs one oracle case in a fresh temp root through the real catalog. */
export async function runOracleCase(oracleCase: OracleCase): Promise<CaseRun> {
  const dir = await mkdtemp(path.join(tmpdir(), "ackit-strict-scan-"));
  try {
    for (const [name, body] of Object.entries(oracleCase.files)) {
      const full = path.join(dir, name);
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, body, "utf8");
    }
    const resolved = await resolveRepositoryRoot(dir);
    if (!resolved.ok) throw new Error(resolved.diagnostic.message);
    const options: {
      rules: ReturnType<ReturnType<typeof builtinRegistry>["getAll"]>;
      filterPaths?: Set<string>;
    } = {
      rules: builtinRegistry().getAll(),
    };
    if (oracleCase.filterPaths) options.filterPaths = new Set(oracleCase.filterPaths);
    const result = await runScan(resolved.root, options);
    return {
      streams: splitStreams(result.findings),
      diagnostics: result.diagnostics.map((d) => ({
        code: d.code,
        relativePath: d.relativePath ?? null,
      })),
      filesScanned: result.filesScanned,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
