# TASK-0151 verification on v0.6.0 branch (no state change)

Date: 2026-12-09 (day precision only). Branch: `feat/v0.6.0-finalization`.
HEAD at check: `0312883` (+`master ba10541` merge content).

## Purpose

Confirm the TASK-0151 fix (GUI gate removed from the reporter only) survived
the PR #47 squash merge and holds on this branch. AC-002's CI half (Node 22
`verify` jobs green on exact-head CI) stays pending for the v0.6.0 PR run;
the local host runs Node 26, so Node 22 proof is delegated to CI (stated,
not faked).

## Findings

- `describeWebviewEnvironment()` (`webview-approval.ts:633-653`) carries no
  `checkNodeGuiSupported()` call; its doc comment states the reporter/GUI
  contract explicitly.
- Remaining `checkNodeGuiSupported` call sites: `showForBroker` (:857) and
  the demo path (:1194) — both real-window paths, untouched as required.
- Regression test present: "reports the environment without GUI support
  (Node 22 reporter contract)" — asserts the gate still rejects `22.14.0`
  while the reporter resolves.

## Test evidence (this branch, exact HEAD)

- `tests/unit/desktop/webview-approval.test.ts`: 21/21 PASS (2.6 s).
