# Benchmarks

Measured performance baselines (REQ-PERF-001). Numbers come exclusively from
`run.mjs` executions; nothing here is marketing copy.

## Metric definitions

| Metric | Meaning |
|---|---|
| coldScanMs | first full scan of the class fixture in this process |
| warmScanMs | second scan, modules + fs cache hot |
| incrementalMs | discovery + filter to one changed file + evaluation |
| peakRssMb | max RSS observed across phases (process-wide) |
| filesPerSec | warm throughput = files / warmScanMs·1000 |
| packMs | `buildContextPack(format json, budget 200k)` |
| graphMs | `buildInstructionGraph` |
| incrementalSkipRatio | proxy only: 1 − 1/totalFiles for the single-file incremental pass (no cache hit/miss counters exist; older baselines call this `cacheHitRatio`) |

## Fixture classes

small · medium · large · monorepo (pnpm) · instruction-heavy · skill-heavy ·
binary-heavy — all generated deterministically by `generate-fixtures.mjs`
(seeded PRNG); two generations are byte-identical (contract-tested).

## Running

```bash
pnpm build
node benchmarks/generate-fixtures.mjs   # optional; run.mjs regenerates per class
node benchmarks/run.mjs                 # all classes → benchmarks/results/baseline-<date>.json
node benchmarks/run.mjs --classes small,medium
```

## Regression thresholds

`thresholds.json` holds advisory multipliers vs a committed baseline.
Compare explicitly (no CI job runs this; timing noise makes hard gates
flaky, so breaches mean "investigate", not "block"):

```bash
node benchmarks/check-thresholds.mjs \
  --results benchmarks/results/baseline-<new-date>.json \
  --baseline benchmarks/results/baseline-<committed-date>.json
```

Exit 0 = clean, 1 = breach(es) listed, 2 = usage/IO error.
The headline scan/pack/graph metrics are single-run samples; only the
workflow-expansion metrics (taskPackMs, checkpoint*, evidenceValidateMs,
bundleMs, driftMs, policyEvalMs) are median-of-3.

## Machine context for the committed baseline

See the `machine` block inside each `results/baseline-*.json` file (the
committed baselines were recorded on a Windows 11 / AMD Ryzen 5 6600H /
Node 24 development machine). New runs also record `commit` (source SHA).
Treat cross-machine comparisons as directional only.
