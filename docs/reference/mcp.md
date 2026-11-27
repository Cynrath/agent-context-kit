# MCP Reference

`ackit mcp serve` runs the ACKit Model Context Protocol server over **stdio**
using the official TypeScript SDK (`@modelcontextprotocol/sdk`, pinned per
ADR-0008). Stdout is protocol-pure; diagnostics go to stderr.

Server identity: name `ackit`, version from package.json (single source of
truth).

## Tools (read-only)

| Tool | Arguments | Returns |
|---|---|---|
| ackit_capabilities | — | Version, workspace identity, tool count and inventory location |
| ackit_scan | changed?, ci? | canonical scan report JSON + exit_code_hint |
| ackit_scan_summary | changed?, ci?, group?, severity?, offset?, limit? | Counts, optional severity and Readiness gates, and a page of finding locations |
| ackit_doctor | — | config ok/errors + task-doctor integrity |
| ackit_pack | maxTokens?, format? | pack markdown or JSON |
| ackit_pack_summary | maxTokens?, offset?, limit? | Context budget usage and a page of manifest entries |
| ackit_readiness | details? | Score and category summary, or canonical Readiness report |
| ackit_instruction_graph | — | instruction graph nodes |
| ackit_scope_instructions | provider, path?, offset?, limit? | Effective instruction stack for the relative path |
| ackit_list_skills | — | skill records |
| ackit_validate_skills | — | tiered issues |
| ackit_list_tasks | all? | task rows (id/status/title) |
| ackit_get_task | id | full task doc or unknown-task error |
| ackit_policy_check | — | policy chain + digest + diagnostics |
| ackit_workflow_status | taskId | workflow profile/stage/required artifacts + effective evidence/verdict requirements (null for legacy tasks) |
| ackit_evidence_status | taskId, offset?, limit? | Evidence coverage and criteria with reference counts |
| ackit_get_intent | id | intent document + fingerprint |
| ackit_get_checkpoint | taskId | latest checkpoint + resume context |
| ackit_verification_bundle | taskId | deterministic verification bundle (markdown) |
| ackit_drift_check | taskId | deterministic drift findings (same canonical evaluator as CLI `drift check`) |
| ackit_status | taskId? | canonical read-only task status snapshot (same `ackit.status.v1` contract as CLI `status`) |
| ackit_list_roles | — | portable role contracts |

The launch root comes from `--root` (or the SDK's `createAckitMcpServer(root)`),
then `ACKIT_ROOT`, then a project-specific working directory. The fallback
requires a Git, ACKit configuration or `AGENTS.md` marker at that directory.
Launches from the ACKit installation or an unrelated directory require an
explicit project root. Home and protected system roots are refused.

`ackit --root ./workspaces mcp serve --workspace ./project/src` selects the
closest project marker at or above the hint, within the authorized
`./workspaces` directory. Absolute local paths or local file URIs also work.
UNC paths, drive-relative paths and hints that resolve outside the launch root
are rejected. Select one project per process; tools never accept a per-call
root or pack `includeGlobs`. If the bound directory is replaced or removed,
the workspace is revoked and the client must start a new session.

Clients that advertise MCP Roots can send workspace hints and change
notifications. ACKit reports the count of valid hints within its selected
workspace without returning their paths. Roots confer no authority and
cannot redirect a running tool or select another repository.

Scans and context discovery skip regular files with multiple hard links.
The filesystem cannot establish that all paths to those files are within
the selected repository.

`ackit_scan.changed` defaults to `false`; `true` restricts the scan to Git changes.
`ci` defaults to `false`: report-only scans append `exit_code_hint=0` even when
findings exist. With `ci: true`, the hint is `1` only when an unsuppressed finding
meets the configured policy severity threshold; otherwise it is `0`. This hint
does not terminate the MCP server or turn findings into a protocol error. CLI
readiness gates are separate from this severity hint.

Use `ackit_scan_summary` for an agent's first scan. The default group is
`active`. Pass `suppressed` or `audit` to inspect suppression evidence and
an exact `severity` to filter a group. With `ci: true`, the summary evaluates
both gates. Compact tool pages return up to 10 rows by default, accept
limits from 1 to 100, and return `nextOffset` or `null`. Each page reads
current repository state. Repeat from offset zero after changing the project.
Use `ackit_scan` and `ackit_pack` when full canonical data is needed.

Write tools are intentionally absent (state mutation stays CLI-only by
explicit decision). Any future write tool requires a new ADR with an explicit
capability/permission gate design before registration.

## Resources

`repo://summary` · `repo://instructions-graph` · `repo://skills-catalog` ·
`repo://tasks-active` · `repo://policy`

`repo://workspace` reports the active project profile, opaque workspace ID,
root source, root-discovery status, revocation and read-only tool inventory.

## Prompts

onboarding · task-execution(taskId?) · scan-remediation ·
context-optimization(maxTokens?)

All templates are deterministic: identical arguments ⇒ byte-identical prompt.
