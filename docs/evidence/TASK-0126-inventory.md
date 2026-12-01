# TASK-0126 — Standalone state inventory (read-only, redacted)

Source: `chatgpt-local-mcp` reference revision (static reads only; never
executed, never modified). Machine-specific segments are replaced with
`%VAR%` placeholders; no secret, token, username, or absolute local path
appears in this file (REQ-GOV-004/005).

## Old state locations (Windows / POSIX fallback)

| Purpose | Old location | New equivalent |
|---|---|---|
| Policy + tool state base | `%LOCALAPPDATA%\ChatGPTLocalMCP` (`~/.config/ChatGPTLocalMCP` elsewhere) | `%ACKIT_LOCAL_STATE_DIR%` (else platform default) |
| Audit tail base | OS local-state variant of the above | ACKit state base, `audit.jsonl` analog via broker |
| Operator runtime | `<base>\ChatGPTLocalMCP\operator-runtime\session.json` (live only) | resident session file under ACKit state dir (never migrated) |

## Old stores → new stores

| Old file | Old shape | New file | New shape | Migration |
|---|---|---|---|---|
| `command-settings.json` | `{version:1, unknown, workspaces[≤24], external_approval?=true}` | `access.json` | `{version:1, unknown, workspaces[], external_approval}` (no 24-cap; deliberate) | validated roots imported; unknown/external tightening only |
| `command-rules.json` | `{version:1, rules[{id:32hex, pattern, decision, enabled}]}` (≤200) | `command-rules.json` | same shape, same cap | validated per rule, deduped by id and content |
| `command-categories.json` | `{version:1, categories}` or preset string | `categories.json` | **renamed**; same value shape | explicit `--include-categories`; no silent widen |
| `web-preferences.json` | `{root, search, write, powershell, ackit, ackitMode, ackitSelected}` | — (no equivalent) | legacy boolean switches have no rule/category equivalent | root → workspace candidate; switches reported, never invented |
| `preferences.ini` | legacy predecessor of web-preferences | — | superseded | never read |
| `tunnel-key.dpapi` | DPAPI-sealed blob, magic `CLMCP-DPAPI-1` | vault `*.dpapi` (magic `ACKDT-DPAPI-1`, named allowlist) | different magic + names | **NEVER migrated**; re-binding needs explicit consent |
| `update-settings.json` | `{enabled}` (control-side location) | `update-state` / `ui-prefs` owned files | offline local-artifact policy | not carried; user re-opts in |
| `audit.jsonl` (128 KiB tail) | append-only practice log | broker audit (bounded, redacted) | — | history is not imported; new trail starts on first run |
| `operator-runtime/session.json` | live session only | resident session file | — | never migrated (liveness, not settings) |

## Startup / registration dependencies (old product)

- Autostart: Windows registry Run value, macOS LaunchAgents plist
  (`com.chatgpt-local-mcp.operator`), Linux autostart `.desktop` entry.
  New product owns separate entries (`ackit-desktop`); old entries are
  listed, never touched, never removed by the agent.
- Connector: ChatGPT-side connector registration points at the provider
  tunnel endpoint for a profile; the registration lives in the user's
  ChatGPT account, not in local files. There is no local file to migrate;
  the user re-links after the new tunnel connects (user-gated, TASK-0125/0126
  live acceptance).
- Old checkout/runtime/npm artifacts: no runtime dependency is taken on the
  old checkout, its `node_modules`, or its release URLs (static scan +
  isolated consumer proof recorded separately).

## Non-transferables (explicit)

`tunnel-key.dpapi`, `operator-runtime/session.json`, `preferences.ini`,
ChatGPT-side connector registration, legacy permission booleans
(`search`/`write`/`powershell`/`ackit`), update opt-in, audit history.
Each is reported by the dry-run as skipped with a reason.
