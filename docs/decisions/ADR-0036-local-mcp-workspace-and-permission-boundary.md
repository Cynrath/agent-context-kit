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

## Rollback

Keep the original service available and leave user configurations unchanged
by default. Disable or unregister the opt-in profile using owned state.
If necessary, revert the focused local commits through a future authorized
change. Preserve immutable published artifacts.
