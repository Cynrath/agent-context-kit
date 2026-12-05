import { assessRepositoryReadiness } from "../core/readiness/orchestrate.js";
import type { ScoreReport } from "../core/readiness/types.js";
import { groupScanFindings } from "../core/scanner/classify-findings.js";
import { executeConfiguredScan } from "../core/scanner/orchestrate.js";
import type { ScanResult } from "../core/scanner/types.js";

export interface RepositoryInspection {
  scan: ScanResult;
  findings: ReturnType<typeof groupScanFindings>;
  readiness: ScoreReport | null;
}

/** Inspect with the same repository config, policy and evidence as the CLI. */
export async function inspectRepository(
  root: string,
  options: { configPath?: string | undefined; signal?: AbortSignal | undefined } = {},
): Promise<RepositoryInspection> {
  const { signal } = options;
  signal?.throwIfAborted();
  const executed = await executeConfiguredScan(root, { ...options, cache: false });
  const readiness = await assessRepositoryReadiness(executed, { signal }).catch(() => null);
  signal?.throwIfAborted();
  return { scan: executed.result, findings: groupScanFindings(executed.findings), readiness };
}
