import path from "node:path";
import process from "node:process";
import {
  diffAgainstBaseline,
  readReadinessBaseline,
  writeReadinessBaseline,
} from "../../core/readiness/baseline.js";
import {
  assessRepositoryReadiness,
  parseReadinessThreshold,
} from "../../core/readiness/orchestrate.js";
import { renderReadinessTerminal } from "../../core/readiness/terminal.js";
import type { ScoreReport } from "../../core/readiness/types.js";
import { executeConfiguredScan } from "../../core/scanner/index.js";
import { emitDiagnostic } from "../../shared/diagnostics.js";
import { EXIT_CODES, type ExitCodeValue } from "../../shared/exit-codes.js";

export interface ReadinessCommandOptions {
  root?: string;
  config?: string;
  json: boolean;
  quiet: boolean;
  debug: boolean;
  failBelow?: string | undefined;
  strict?: boolean | undefined;
  ci?: boolean | undefined;
  baseline?: string | undefined;
  compare?: string | undefined;
  writeBaseline?: string | undefined;
}

export async function runReadinessCommand(
  options: ReadinessCommandOptions,
): Promise<ExitCodeValue> {
  const rootRequested = path.resolve(options.root ?? process.cwd());
  let threshold: number | undefined;
  try {
    threshold = parseReadinessThreshold(options.failBelow);
  } catch {
    emitDiagnostic(
      { code: "CLI-READINESS-THRESHOLD", message: "error: --fail-below must be integer 0..100" },
      { quiet: options.quiet, debug: options.debug },
    );
    return EXIT_CODES.usage;
  }
  let executed: Awaited<ReturnType<typeof executeConfiguredScan>>;
  let report: ScoreReport;
  try {
    executed = await executeConfiguredScan(rootRequested, { configPath: options.config });
    report = await assessRepositoryReadiness(executed, {
      failBelow: threshold,
      strict: options.strict || options.ci,
    });
  } catch {
    emitDiagnostic(
      { code: "readiness-error", message: "Could not calculate repository readiness." },
      { quiet: options.quiet, debug: options.debug },
    );
    return EXIT_CODES.environment;
  }
  const root = executed.root;
  threshold = report.threshold?.requested;

  // Baseline write
  const baselinePath = options.baseline ?? options.writeBaseline;
  if (baselinePath !== undefined) {
    try {
      await writeReadinessBaseline(root.canonicalPath, report, baselinePath);
      if (!options.json && !options.quiet)
        process.stdout.write(
          `readiness baseline written to ${baselinePath} (overall ${report.overall})\n`,
        );
    } catch (e) {
      emitDiagnostic(
        { code: "READINESS-BASELINE-PATH", message: (e as Error).message },
        { quiet: options.quiet, debug: options.debug },
      );
      return EXIT_CODES.usage;
    }
  }

  // Compare
  if (options.compare !== undefined) {
    const baseline = await readReadinessBaseline(root.canonicalPath, options.compare).catch(
      () => null,
    );
    if (baseline === null) {
      emitDiagnostic(
        { code: "baseline-error", message: `cannot read/validate baseline '${options.compare}'` },
        { quiet: options.quiet, debug: options.debug },
      );
      return EXIT_CODES.usage;
    }
    const diff = diffAgainstBaseline(report, baseline);
    report.baseline = diff;
  }

  if (options.json) {
    // pure JSON to stdout
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(renderReadinessTerminal(report));
    if (threshold !== undefined) {
      const passed = report.overall >= threshold;
      if (!passed) {
        process.stderr.write(`readiness: ${report.overall} < threshold ${threshold} — failing\n`);
      } else if (!options.quiet) {
        process.stderr.write(`readiness: ${report.overall} >= threshold ${threshold} — pass\n`);
      }
    }
  }

  if (threshold !== undefined && report.overall < threshold) {
    return EXIT_CODES.thresholdExceeded;
  }
  return EXIT_CODES.ok;
}
