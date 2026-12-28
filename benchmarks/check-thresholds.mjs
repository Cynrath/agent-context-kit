#!/usr/bin/env node
// Advisory benchmark threshold check (TASK-0173).
//
// Compares a results file produced by benchmarks/run.mjs against a
// committed baseline using the multipliers in benchmarks/thresholds.json.
// Durations and peak RSS are lower-is-better: a breach is
//   actual > baseline * multiplier
// (per-class overrides in thresholds.json win over defaultMultiplier).
// filesPerSec is higher-is-better and is checked inversely. All other
// fields are reported as unchecked.
//
// This is deliberately ADVISORY: timing noise on shared machines makes
// hard CI gates flaky, so no CI job runs this as a required check. Exit 1
// means "investigate", exit 2 means usage/IO error, exit 0 means clean.
//
// Usage:
//   node benchmarks/check-thresholds.mjs --results <baseline-*.json> --baseline <baseline-*.json>
//   node benchmarks/check-thresholds.mjs <results.json> <baseline.json>
import { readFileSync } from "node:fs";
import path from "node:path";

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));

function argValue(flag) {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

const positional = process.argv.slice(2).filter((a, i, arr) => !a.startsWith("--") && arr[i - 1] !== "--results" && arr[i - 1] !== "--baseline");
const resultsPath = argValue("--results") ?? positional[0];
const baselinePath = argValue("--baseline") ?? positional[1];

if (!resultsPath || !baselinePath) {
  process.stderr.write(
    "usage: node benchmarks/check-thresholds.mjs --results <file> --baseline <file>\n",
  );
  process.exit(2);
}

function loadJson(file) {
  try {
    return JSON.parse(readFileSync(path.resolve(file), "utf8"));
  } catch (error) {
    process.stderr.write(`cannot read ${file}: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(2);
  }
}

const thresholds = loadJson(path.join(here, "thresholds.json"));
const results = loadJson(resultsPath);
const baseline = loadJson(baselinePath);

const defaultMultiplier = thresholds.defaultMultiplier ?? 3;
const perClass = thresholds.perClass ?? {};
const LOWER_IS_BETTER = ["coldScanMs", "warmScanMs", "incrementalMs", "peakRssMb", "packMs", "graphMs", "taskPackMs", "checkpointCreateMs", "checkpointLoadMs", "evidenceValidateMs", "bundleMs", "driftMs", "policyEvalMs"];
const HIGHER_IS_BETTER = ["filesPerSec"];

function multiplierFor(className, metric) {
  return perClass[className]?.[metric] ?? defaultMultiplier;
}

const breaches = [];
const checked = [];
for (const [className, actual] of Object.entries(results.results ?? {})) {
  const base = baseline.results?.[className];
  if (!base) continue;
  for (const metric of [...LOWER_IS_BETTER, ...HIGHER_IS_BETTER]) {
    const actualValue = actual[metric];
    const baseValue = base[metric];
    if (typeof actualValue !== "number" || typeof baseValue !== "number" || baseValue <= 0) continue;
    const multiplier = multiplierFor(className, metric);
    checked.push(`${className}.${metric}`);
    if (LOWER_IS_BETTER.includes(metric) && actualValue > baseValue * multiplier) {
      breaches.push(
        `${className}.${metric}: ${actualValue} > baseline ${baseValue} x${multiplier} (${(actualValue / baseValue).toFixed(2)}x)`,
      );
    }
    if (HIGHER_IS_BETTER.includes(metric) && actualValue < baseValue / multiplier) {
      breaches.push(
        `${className}.${metric}: ${actualValue} < baseline ${baseValue} /${multiplier} (${(baseValue / actualValue).toFixed(2)}x slower)`,
      );
    }
  }
}

console.log(
  `advisory threshold check: ${checked.length} metric(s) compared ` +
    `(${path.basename(resultsPath)} vs ${path.basename(baselinePath)})`,
);
if (breaches.length === 0) {
  console.log("PASS: no metric exceeds its advisory multiplier");
  process.exit(0);
}
console.log(`FAIL (advisory): ${breaches.length} breach(es)`);
for (const breach of breaches) console.log(`  ${breach}`);
process.exit(1);
