# Managed tool mapping: source capabilities vs integrated profile

Status: working record for TASK-0112. Counts are observed via `tools/list`
over the real SDK transport (InMemoryTransport pair, same protocol as stdio):
direct profile **22 tools**, managed profile **37 tools**
(22 project + 3 workflow/task + 7 document/text + 5 file/search).

Source reference: `chatgpt-local-mcp` isolated baseline — 26 advertised
capabilities (25 static `allTools` + 1 legacy policy-driven slot), exercised
by 22 backend + 44 operator preparation tests with one opt-in visible modal
skip. The live standalone installation remains the fallback for hosted
connections; nothing here claims remote ChatGPT compatibility.

Observed 2026-11-27 (Windows x64, Node 26.13.1, `pnpm build` 0, disposable
fixtures, isolated approval/state dirs): built `dist/mcp/stdio.js` child
process over real stdio (`ACKIT_ROOT` + managed env) lists **37 tools** and
`ackit_task_doctor` returns without error; without managed env the same entry
lists the 22 project tools (existing `stdio-smoke` suite).

## Retained with permission gating (10 full, 2 partial)

| Source capability | Integrated managed tool(s) | Deliberate difference |
|---|---|---|
| `read_file` | `ackit_text_read`, `ackit_fs_read_many` | `READ_EXT` allowlist, approval per call, digest recheck |
| `read_multiple_files` | `ackit_fs_read_many` | max 16 files, same gates |
| `write_file` (text) | `ackit_text_write` | expected SHA-256 digest, atomic staging, original preserved on failure |
| `write_file` (docx/xlsx) | `ackit_doc_write_docx`, `ackit_doc_write_xlsx` | format-specific integrity re-open before publication |
| `write_pdf` | `ackit_doc_write_pdf` | self-contained `pdf-lib` output only; no Chromium/`md-to-pdf` renderer download by design (ADR-0036) |
| `create_directory` | `ackit_fs_mkdir` | parent must exist; `examples/` reserved for flat fixtures |
| `list_directory` | `ackit_fs_list` | paginated, cost-budgeted, approval-bound even for reads |
| `move_file` | `ackit_fs_move` | same extension, link-then-unlink atomicity, digest recheck |
| `start_search` | `ackit_search` | one-shot bounded literal search; no persistent search sessions |
| `get_file_info` | `ackit_doc_read` | metadata for txt/xlsx/docx/pdf; other extensions refused by `READ_EXT` |
| `edit_block` (text) | `ackit_text_write` | full-content digest gate instead of substring sessions |
| `edit_block` (docx) | `ackit_doc_edit_docx` | exhausts **all** header/footer parts incl. `header4+` (regression covered) |
| legacy `ackit` bridge | `ackit_workflow_advance`, `ackit_workflow_verify`, `ackit_task_doctor` | typed canonical transitions only; no `force`, no generic CLI bridge |
| `get_config` (read) | `ackit_doctor` (config health subset) | no live operator config surface |

## Excluded by design (7)

`set_config_value` (live operator mutation), `get_usage_stats`,
`get_recent_tool_calls` (usage telemetry/operator history — ACKit evidence and
audit logs are the project equivalent), `give_feedback_to_desktop_commander`
(upstream widget), `get_more_search_results` / `stop_search` / `list_searches`
(no persistent search sessions; `ackit_search` is one-shot).

## Pending terminal-manager port (7)

`start_process`, `read_process_output`, `interact_with_process`,
`force_terminate`, `list_sessions`, `list_processes`, `kill_process` share one
process-lifecycle dependency (`terminal-manager` + exact-argv authorization +
session ownership). Policy (`authorizeCommand`, `sessionPolicy`, exact argv,
deny/ask/allow precedence, controlled environment, timeout/output bounds) is
ported and unit-tested; the lifecycle runtime and its MCP exposure land next.
No write capability is advertised without its enforcement.

## ACKit-native additions (no source equivalent)

22 project tools: scan/doctor/pack/instruction-graph/skills/tasks/policy-check,
6 compact queries (scan/readiness/pack/scope/evidence summaries), workflow
status/intent/checkpoint/verification/drift/roles/task-status. These are the
preferred agent surface; the CLI remains the fallback.
