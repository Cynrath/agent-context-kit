# ADR-0038: Secure MCP Tunnel as an opt-in transport boundary (supplements ADR-0036)

Status: Proposed · Date: 2026-11-30

## Context

ADR-0036 (Accepted 2026-11-27) integrated the local MCP workspace and permission boundary while explicitly
excluding hosted transport, provider credentials, unused network launchers, upstream telemetry, and historical
documentation. The standing product goal now requires the single ACKit installation to also cover the necessary
management functions and the supported Secure MCP Tunnel connection lifecycle of the standalone
`chatgpt-local-mcp` reference (rev `c399fd3`, read-only), without a second product/installation and without a
runtime dependency on the old checkout, npm package, raw URLs, or releases.

This record captures the scope authorization given in the 2026-11-30 local-development instruction: local
implementation/test/commit and product-scope decision for the opt-in tunnel. It is explicitly **not** an
authorization for remote branch push, PR, master merge, tag, release, publish, deployment, workflow dispatch, or
old-repository deletion. Those remain governed by Controlled-release governance and require separate explicit
user authorization in an authorized task.

## Decision

Supplement — not silent rewrite — ADR-0036:

1. Core ACKit keeps its offline-first/deterministic/provider-neutral character and its no-egress contract
   (REQ-GOV-001/002). Core, direct MCP, and offline managed profiles remain usable with no network.
2. The connected Desktop/transport capability is an explicit opt-in component with its own security boundary:
   provider-neutral transport abstraction plus a provider-specific adapter; a single Desktop resident owns the
   lifecycle (process identity, health, connect/disconnect/reconnect, post-restart recovery).
3. No additional self-hosted or third-party proxy/relay/web server is introduced. The only newly allowed
   network surface is the narrow, documented, tested tunnel endpoint surface used by the explicit user connect
   action (endpoint/auth/refresh semantics verified against the reference source and current official docs; no
   fabricated URLs/CLIs/sessions).
4. The same permission/consent engine governs local tools, native approval, Desktop, and the tunnel transport.
   Connected profiles never bypass direct/managed boundaries; `deny` precedence, exact argv, scoped cwd,
   protected paths, replay/expiry/revocation, and fail-closed semantics are preserved. The connector cannot
   grant itself permissions or widen tool policy.
5. Credentials use the existing vault/DPAPI-backed store with explicit auth, redaction, and revocation. Secrets
   never appear in argv, git, UI logs, diagnostics, telemetry, or evidence. Old tokens are never blindly
   migrated; re-binding requires explicit user consent.
6. Security/egress tests are not weakened. A narrow, explicitly documented and tested permitted-network surface
   covers only the new optional transport; everything else stays offline by default. Connectivity state and
   offline mode are reported separately; `ready` never implies hosted-transport connected.
7. ChatGPT references live only in provider-specific adapter code, real connection instructions, and mandatory
   license/attribution contexts. No provider dependency leaks into core. Telemetry, tracking relays, and
   unnecessary provider lock-in are never ported (reasons recorded in the parity matrix).
8. Fixture/local/mock transport regressions do not substitute for live ChatGPT connector acceptance, which is
   user-gated and recorded separately (TASK-0126 A09–A11).

## Threat model delta (adds to ADR-0036 table)

| Boundary | Failure to prevent | Required control |
|---|---|---|
| Opt-in transport activation | Silent/auto network use | Explicit user connect action only; default state disconnected/offline; states reported separately |
| Hosted endpoint/credentials | Leakage, replay, confused deputy | Vault/DPAPI store, explicit auth per profile, redaction everywhere, revocation, no old-token auto-carry |
| Session lifecycle | Stale/duplicate/forged sessions surviving restart/disconnect | Session identity + expiry + single-use + restart invalidation; 429/session-terminated surfaced with cause + next action, no rate-limit bypass |
| Tool policy across transport | Connected profile widening authority | Same engine + same stores; no self-grant; deny precedence; scoped cwd/roots; audit redacted + bounded |

## Rollback

Disable/remove the opt-in adapter behind its explicit flag; core/direct/offline managed paths are unaffected.
Focused revert of the TASK-0125 commits; disposable fixture state removed; no master/remote/tag changes.

## References

- ADR-0036 (baseline, remains in force except for the tunnel-scope supplement recorded here).
- TASK-0124 parity matrix (`docs/evidence/TASK-0124-parity-matrix.md`).
- TASK-0125 (transport integration) and TASK-0126 (migration/retirement proof).

## 2026-12-01 corrective connection slice

Observed user runtime: authorized project and rules persisted, child starts then exits 1; hosted probe returns 429. Reference controller requires an explicit runtime credential and passes approval/session env to the spawned MCP. Restore explicit credential entry, optional current-user DPAPI storage (otherwise memory-only), exact authorized root, current permission-store path, and a connection-owned approval session. Keep credential out of argv/logs/URLs; old credentials are not imported. Child alive is only process health, not verified hosted connection. Preserve fixed redacted failure classes and no automatic retry/rate-limit bypass. User authorizes feature-branch updates and a local browser management surface only; no release/master/delete authorization.

### Explicit file/search capability selection

The managed profile alone does not opt into mutations or search. Persist optional boolean write/search switches in the connection profile; default false, visible in the local browser, only applied on an explicit Connect. Forward existing ACKIT_LOCAL_ENABLE_WRITE/SEARCH flags; no silent permission grant or new filesystem scope. Compatibility aliases only for existing policy-bound operations; canonical typed tools remain preferred and excluded capabilities remain excluded. Existing profile documents are backward readable. No automatic reconnect.
