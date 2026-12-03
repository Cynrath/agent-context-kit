# ADR-0036: Local MCP workspace and permission boundaries

Status: Accepted · Date: 2026-11-27

## Context

The core package already serves a fixed-root read-only stdio profile. The local
operator combines an approval broker, a stdio tools process and a hosted
transport. Its launcher and update code assume the standalone repository and
its identity. The destination must retain the core npm, SDK, Action, VS Code
and runtime contracts.

## Decision

Keep the root package and its public exports. Share one MCP registration
surface and canonical core projections. Use optional pnpm workspace packages
for local tool handlers and the desktop broker. Retain the native approvals,
tray and protected storage helpers where supported. Keep the desktop Node
requirement local to that component. Package installation and the direct profile
must not download a browser, compile native code or require an account.

A stdio process is bound to one canonical authorized directory. An explicit
launch root takes precedence over the environment, followed by a valid
workspace-specific startup directory. Startup without a workspace marker
requires an explicit root and rejects risky home, system and install
locations. Discovery from a directory and MCP Roots notifications use file
URI canonicalization, local markers and bounded lookups. Client hints cannot
widen the authorized scope, change the selected root or redirect in-flight
calls. Configure separate processes to work with independent roots. A
session identifier conveys identity without returning an absolute path.
Restarting or revoking authority invalidates the applicable session.

The direct profile exposes read-only project tools. The managed profile also
offers explicitly enabled local tools and narrow ACKit state transitions. A
local approval binds the canonical root, operation, exact typed arguments,
policy state, single-use nonce and expiry. Re-evaluate policy and input
identity immediately before execution. Cancellation, expiry, root revocation,
a changed target or an unavailable broker fail closed. Operation schemas
enumerate legal transitions; there is no force-complete or generic CLI
bridge. CLI and MCP call the same task and workflow stores. A profile that
cannot authorize a mutation never advertises that tool.

The reviewed source revision is
`c399fd38b19b280acf375387ec8448e648e650a3`. Keep its MIT attribution for
Eduard Ruzga and Desktop Commander contributors. Import reachable local code
with public-safe fixtures after review; exclude hosted transport, provider
credentials, unused network launchers, upstream telemetry and historical
documentation. The live installation stays independent. New state uses an
ACKit namespace and dummy migration fixtures. Migrate authority only with
explicit consent. Preserve transactional preparation and rollback for local
updates without silent network checks. Keep the existing core egress guard;
the desktop broker uses local-only IPC.

## Threat model

| Boundary | Failure to prevent | Required control |
|---|---|---|
| Client hints and workspace roots | Arbitrary path, UNC or symlink grants authority | Canonicalize and validate, intersect authorized scope, fail closed on ambiguity |
| Permission broker | Forged, replayed, stale or cross-root approval | Private broker channel, fresh operation identity and policy check, expiry and teardown |
| Local filesystem | Traversal, junction or hard-link escape, replacement between approval and write | Multiple containment and identity checks, digest, atomic staging and original preservation |
| Tool execution | Shell interpolation or process escaping another tool's policy | Exact argv, allow/ask/deny order, bounded I/O and process lifetime, revision checks |
| Local profile | Runtime self-modification or access to internal task state through generic write | Protect installation/configuration and control paths by role, expose typed core transitions |
| Document processing | Fetching external resources or publishing partially written data | Guard network primitives and renderer requests, resource limits, read-back and atomic publication |
| Evidence and logs | Output exposing credentials or local paths | Redacted results and diagnostics, sanitized fixtures and package contents |

An approved subprocess has the user's operating system rights. The product
cannot guarantee OS sandboxing. The local profile does not govern what an
independent AI client sends to its model provider.

Protocol reference: [MCP Roots](https://modelcontextprotocol.io/specification/2025-11-25/client/roots).

## Addendum 2026-11-27 (TASK-0115 corrective plan)

The archived TASK-0112 closure overstated native readiness: `packages/desktop`
holds only the headless broker contract + offline locale catalog (verified
2026-11-27 against source revision `c399fd3`). The native approval window,
tray, shortcut, chime, DPAPI vault, lifecycle launcher, and transactional
prepare/update/rollback do not exist in the integrated tree and are not
satisfied by headless verification. This addendum records the correction
without altering the accepted decision above:

- Real native helpers land in TASK-0116 under `packages/desktop/` with ACKit
  branding and an ACKit state namespace, reusing the reviewed source behavior
  (digest-pinned build, GUI-subsystem validation, private broker channel,
  fail-closed semantics). A mock broker or decision-writer file is not an
  acceptable substitute.
- Tool-parity and security hardening land in TASK-0117 against the canonical
  inventory (`docs/security/corrective-inventory.md`): 25 static + 1 legacy
  source slots mapped explicitly; prior exclusion claims are re-justified or
  reopened; adversarial regressions precede fixes.
- Distribution, docs, and measured context improvement land in TASK-0118; the
  TASK-0113 growth figures stand as observed, not as an optimization.
- TASK-0114 remains the final gate, now blocked on TASK-0115 → TASK-0116 →
  TASK-0117 → TASK-0118. No archived record is edited; supersession is by
  reference from the corrective tasks.

## Rollback

Keep the original service available and leave user configurations unchanged
by default. Disable or unregister the opt-in profile using owned state.
If necessary, revert the focused local commits through a future authorized
change. Preserve immutable published artifacts.

## 2026-12-01 management-surface amendment (user-authorized)

The native settings-only restriction is superseded for the optional Desktop resident. An explicitly opened, loopback-only browser management panel may reuse the same validated settings stores and controller. It is not an MCP HTTP transport or relay. Bind only to 127.0.0.1 with an ephemeral port; exact Host and Origin checks, short-lived one-time bootstrap, per-resident capability authentication, bounded JSON, no CORS, strict CSP, no remote assets, no generic command endpoint. Serve packaged local assets, retain native tray and native approval UI; web approval lists do not grant consent. Core/direct MCP remains offline and stdio-only. The local HTTP createServer allowlist must name only this exact implementation (source and compiled desktop counterpart); outbound restrictions stay unchanged. No claim of cross-platform native-picker/approval availability without testing.

## 2026-12-01 explicit notification sound import (user-authorized)

An authenticated local panel user may explicitly import a public HTTPS audio URL for native notifications. This narrowly scoped optional action is not a general HTTP client or MCP tool. Only direct HTTPS on port 443, public IPv4 resolved and pinned before connecting, verified TLS hostname, no redirects, credentials, cookies, private/reserved addresses or URL query/fragment; bounded duration, size and deadline. Accept only validated PCM WAV, cache atomically in owned state, never fetch at startup or on approval. All other runtime egress remains forbidden; the static gate exception names only the importer source/compiled counterpart and only its reviewed HTTPS/DNS primitives. No source URL or content in audit logs. An unavailable or invalid cached sound falls back to the built-in chime. User chooses mute or preset independently. Tests use fictional offline inputs; no real network calls in CI.

### Explicit session-scoped read auto-approval
The local panel user may opt in at Connect time to a 30-minute read-only grant for the exact selected, currently authorized root. It is off by default, never persisted, never inherited from the parent process, and cannot be created or extended via MCP. Confirm disclosure that approved data reaches the connected client. Only the existing validated READ FILE and LIST DIRECTORY operations are eligible; require current session freshness, exact current workspace membership, read category not denied, bounded canonical paths and the existing sensitive-path/content protections. Unknown/expired/revoked grant falls back to explicit native consent or denial; log every automatic authorization via the existing policy audit. Disconnect/restart/permission removal revokes effective access. Search, arbitrary commands, writes, document mutations and all other operations retain current policy. No global allow, no hidden scope expansion. Future per-command and path-specific persistent grants must use their own task/ADR acceptance tests. Tests cover default off, exact scope, expiry, revoked access, deny precedence, independent action whitelist, non-tunnel and stale-session refusal. User's production state is not mutated by tests.

### 2026-12-03 timed-grant duration presets + session grant (TASK-0135, user-authorized scope)
The enforcement bound for an explicit timed read grant is `MAX_AUTO_READ_GRANT_MS = 24 h`, covering the 15-minute / 1-hour / 24-hour duration presets. The resident keeps issuing its 30-minute default; longer presets arrive only through explicit caller options (tunnel/panel) that are validated against the same bound and fail closed beyond it — never by MCP, never ambient. A parallel explicit session grant (`ACKIT_LOCAL_AUTO_READ_SESSION=1`, memory-only child env, never persisted/logged, never MCP-set) covers the same read-only operations with the same per-operation revalidation (workspace membership, categories, session liveness, path identity) but no clock: it dies with disconnect/restart via the approval-dir liveness check instead of expiring. Audit distinguishes session (`explicit session read grant`), timed (`explicit expiring session read grant`), and manual once (`approved`) outcomes; denials are recorded, never rewritten as canceled. No change to the deny/once choices, the fast-deny path, the single presenter, or any sensitive-content/protected-path/digest/symlink/bounds gate.

### 2026-12-03 native timed/session read choices (TASK-0135 Phase 1d, user-authorized scope)
Process note (Rule 9): the task doc records the Phase 1d slice before this addendum; implementation and addendum land in one focused commit batch rather than rewriting history.
The native approval dialog for READ FILE / LIST DIRECTORY now offers `deny`, `once`, `session`, `15m`, `1h`, `24h` (localized TR/EN/DE labels via the existing catalog; `Ctrl+Alt+Enter` stays `once`-only; one popup + one chime preserved; the `always` confirm dialog is untouched and remains command-only). A `session` decision sets the memory-only session flag; a timed decision sets the memory-only `ACKIT_LOCAL_AUTO_READ_UNTIL` timestamp bounded by the same 24 h bound — both inside `authorize()` immediately after the verified broker decision, revalidated on every operation by the existing grant check, and both die with the session/restart. Forged or out-of-list choices fail closed to deny. MCP tool arguments still cannot create, extend, or observe these flags; the tunnel/panel opt-in path is unchanged. No persistent read grant is created here (reads stay memory-only); command rules (`ask`/`always`/`block` with exact argv + resolved exe + CWD binding, deny precedence, rule-lock compare-and-swap) are unchanged, as are all sensitive-content/protected-path/digest/symlink/bounds/capability gates. The legacy bridge carries the new choices verbatim under the same nonce/expiry validation (cap raised 5 → 9, all nine choices allowlisted).
