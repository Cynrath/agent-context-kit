# TASK-0150 verification on v0.6.0 branch (no state change)

Date: 2026-12-09 (day precision only). Branch: `feat/v0.6.0-finalization`.
HEAD at check: `eaa1f38` (+`master ba10541` merge content).

## Purpose

Confirm the three TASK-0150 fixes survived the PR #47 squash merge into
`master` and still hold on this branch. No AC box ticked here; AC-004
(full required set incl. exact-head CI) stays pending for the v0.6.0 PR run.

## Findings

- AC-001 (ACKIT003 FP): type-annotation distinction present with TASK-0150
  comment (`src/core/scanner/rules/secret-rules.ts:122,155,212`).
  `scan --ci` on this branch: Security 100/100, readiness 98/100 PASS.
  Secrets suites: acceptance-matrix 11/11 + secrets 11/11 PASS.
- AC-002 (offline-egress ADR-0042 exception): narrow exception present
  (`scripts/check-offline-egress.mjs:321-327`, src+dist tunnel-client only).
  Script on this branch: scanned 365 files, PASS. Contract suite 9/9 PASS.
- AC-003 (macOS canonical realpath): present with TASK-0150 comment
  (`scripts/package-smoke.mjs:419-426`). macOS execution not possible on
  this Windows host; ubuntu/windows legs plus macOS real-runner proof come
  from the v0.6.0 PR CI (pending remote observation).

## Counts

- `tests/security/secrets/*` + `tests/security/offline-egress-contract.test.ts`: 31/31 PASS (2.20 s).
- `node scripts/check-offline-egress.mjs`: PASS (365 files).
- `node dist/cli/index.js scan --ci`: exit 0, readiness 98/100.
