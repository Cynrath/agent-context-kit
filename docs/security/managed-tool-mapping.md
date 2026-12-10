# Managed tool mapping: source capabilities vs integrated profile

Status: working record for TASK-0112. Counts are observed via `tools/list`
over the real SDK transport (InMemoryTransport pair, same protocol as stdio):
direct profile **22 tools**, managed profile **45 tools**
(22 project + 3 workflow/task + 9 document/text + 5 file/search + 6 process).

Source reference: `chatgpt-local-mcp` isolated baseline — 26 advertised
capabilities (25 static `allTools` + 1 legacy policy-driven slot), exercised
by 22 backend + 44 operator preparation tests with one opt-in visible modal
skip. The live standalone installation remains the fallback for hosted
connections; nothing here claims remote ChatGPT compatibility.

Observed 2026-11-27 (Windows x64, Node 26.13.1, `pnpm build` 0, disposable
fixtures, isolated approval/state dirs): built `dist/mcp/stdio.js` child
process over real stdio (`ACKIT_ROOT` + managed env) lists **43 tools** and
`ackit_task_doctor` returns without error; without managed env the same entry
lists the 22 project tools (existing `stdio-smoke` suite).
Round-04 (2026-12-02): PPTX capability added (`ackit_doc_write_pptx`,
`ackit_doc_edit_pptx`; `ackit_doc_read`/`write_file`/`edit_block`/`read_file`
handle `.pptx`) — managed profile now lists **45 tools**. TASK-0137
(2026-12-03): creation moved to a real 16:9 Office-compatible producer —
slide size, masters, layouts, themes, valid relationships, measured
text/shape/table layouts, typed bounded bullets, columns, cards, tables,
sections and flow steps with pagination instead of silent clipping
(TASK-0144: `pizzip`-based, no image pipeline). Rich DOCX creation via
`docx` (real styles, A4 section/page size, header/footer with page numbers,
lists, headed tables); XLSX keeps professional styling via local `pizzip`
workbooks (header fills, banded rows, bounded widths, freeze/filter);
PDF keeps `pdf-lib` with vendored Unicode
fonts embedded via `@pdf-lib/fontkit` (no slice loss, real layout/header/
footer/page numbers). Typed and connected reads share one authorize-read
contract; timed/session grant choices are offered only for eligible
managed-tunnel reads.

## Retained with permission gating (16 full, 2 partial)

| Source capability | Integrated managed tool(s) | Deliberate difference |
|---|---|---|
| `read_file` | `ackit_text_read`, `ackit_fs_read_many` | `READ_EXT` allowlist, approval per call, digest recheck |
| `read_multiple_files` | `ackit_fs_read_many` | max 16 files, same gates |
| `write_file` (text) | `ackit_text_write` | expected SHA-256 digest, atomic staging, original preserved on failure |
| `write_file` (docx/xlsx) | `ackit_doc_write_docx`, `ackit_doc_write_xlsx` | format-specific integrity re-open before publication |
| `write_file` (pptx) | `ackit_doc_write_pptx` | real 16:9 package (masters/layouts/themes/size, typed bounded layouts); media/embeddings unsupported by explicit error |
| `write_pdf` | `ackit_doc_write_pdf` | self-contained `pdf-lib` output only; no Chromium/`md-to-pdf` renderer download by design (ADR-0036) |
| `create_directory` | `ackit_fs_mkdir` | parent must exist; `examples/` reserved for flat fixtures |
| `list_directory` | `ackit_fs_list` | paginated, cost-budgeted, approval-bound even for reads |
| `move_file` | `ackit_fs_move` | same extension, link-then-unlink atomicity, digest recheck |
| `delete_path` | `ackit_fs_delete` | single file or empty dir by default; recursive only with explicit intent; no links/root/protected/escape; no grant coverage; irreversible |
| `start_search` | `ackit_search` | one-shot bounded literal search; no persistent search sessions |
| `get_file_info` | `ackit_doc_read` | metadata for txt/xlsx/docx/pdf; other extensions refused by `READ_EXT` |
| `edit_block` (text) | `ackit_text_write` | full-content digest gate instead of substring sessions |
| `edit_block` (docx) | `ackit_doc_edit_docx` | exhausts **all** header/footer parts incl. `header4+` (regression covered) |
| `edit_block` (pptx) | `ackit_doc_edit_pptx` | exhausts **all** slide parts in numeric order with expected-count enforcement |
| `start_process` | `ackit_process_start` | exact argv tokens (`shell: false`), PATH-resolved program, controlled env, wait ceiling |
| `read_process_output` | `ackit_process_read` | owned sessions only, paginated, origin revalidated |
| `interact_with_process` | `ackit_process_interact` | bounded input, origin + permission rechecked, no shell |
| `force_terminate` | `ackit_process_terminate` | owned tree kill (taskkill /T /F, POSIX SIGTERM→SIGKILL), revoke disposes |
| `kill_process` | `ackit_process_kill` | owned sessions only; arbitrary-PID kill excluded as DoS surface |
| `list_sessions` | `ackit_process_list` | owned sessions only; system-wide `list_processes` excluded (enumeration risk) |
| legacy `ackit` bridge | `ackit_workflow_advance`, `ackit_workflow_verify`, `ackit_task_doctor` | typed canonical transitions only; no `force`, no generic CLI bridge |
| `get_config` (read) | `ackit_doctor` (config health subset) | no live operator config surface |

## Excluded by design (8)

`set_config_value` (live operator mutation), `get_usage_stats`,
`get_recent_tool_calls` (usage telemetry/operator history — ACKit evidence and
audit logs are the project equivalent), `give_feedback_to_desktop_commander`
(upstream widget), `get_more_search_results` / `stop_search` / `list_searches`
(no persistent search sessions; `ackit_search` is one-shot), `list_processes`
(system-wide enumeration; owned `ackit_process_list` covers the retained need).

Shell REPLs, shell discovery, process-state heuristics and telemetry from the
source lifecycle are not ported (ADR-0036: exact argv only).

## ACKit-native additions (no source equivalent)

22 project tools: scan/doctor/pack/instruction-graph/skills/tasks/policy-check,
6 compact queries (scan/readiness/pack/scope/evidence summaries), workflow
status/intent/checkpoint/verification/drift/roles/task-status. These are the
preferred agent surface; the CLI remains the fallback.
