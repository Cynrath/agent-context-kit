# ACKit Local Tools (optional, permission-gated)

Optional offline-first local filesystem, process, search and document helpers
for the ACKit managed MCP profile. Disabled by default; the direct MCP profile
stays read-only.

Security boundary (ADR-0036):

- One canonical authorized root per process/session. Client hints never widen
  authority. Home, system, install, state, task and config paths are rejected.
- Deny/ask/allow precedence, explicit write opt-in (`ACKIT_LOCAL_ENABLE_WRITE`),
  explicit search opt-in (`ACKIT_LOCAL_ENABLE_SEARCH`), strict operation schemas,
  exact argv, controlled subprocess environment, timeout/output bounds, process
  ownership, cancellation, input digests, same-directory atomic staging and
  protection of installation/state/task/config paths.
- Approval binds operation, canonical root, exact typed args, policy/input state,
  expiry (60s) and single-use identity. Revalidated immediately before execution.
  Forged, replayed, stale, cross-root or revoked approvals fail closed.
- Transient hard-link publication (`nlink === 2`) is tolerated only during the
  short publication window; persistent multi-link decisions are denied. Strict
  single-link validation is preserved.
- Approved subprocesses run with the user's OS rights; this package does not
  claim OS-level sandboxing.

Ported from the reviewed `chatgpt-local-mcp` revision
`c399fd38b19b280acf375387ec8448e648e650a3` (`mcp/src/policy/*`,
`mcp/src/local-policy.ts`, handlers/tools as cited in source). Deliberate
ACKit differences: ACKit brand/state roots (`ACKit/local-tools`), `ACKIT_LOCAL_*`
environment names (with `LOCAL_MCP_*` fallback for migration), no hosted
transport/remote telemetry, no generic `ackit` CLI bridge (typed task/evidence/
workflow transitions only via canonical core in `src/mcp/managed.ts`), no browser
download or native compile at install, provider-neutral approval wording.

License: MIT. See `LICENSE` and `THIRD-PARTY-NOTICES.md`.
