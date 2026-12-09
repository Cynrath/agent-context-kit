# ADR-0043: Connection-independent permission policy (supplements ADR-0036)

Status: Proposed · Date: 2026-12-09

## Context

ADR-0036 binds each MCP stdio process to one canonical authorized root and
keeps client hints from widening scope. On top of it, TASK-0149 built live
session grants that only exist while a tunnel is connected: the panel could
only set them from the Overview screen during an open connection, and the
connect-time capability flags (`ACKIT_LOCAL_ENABLE_WRITE/_SEARCH`) gated
every file-write/doc-write/search authorization. As a result the same
permission could not be managed while disconnected or never-connected, and
any live change required a reconnect — the setting was coupled to the
transport session it should merely be evaluated in.

## Decision

Supplement — not silent rewrite — ADR-0036 with a connection-independent
permission policy layer:

1. A versioned `permission-policy.json` file (state dir, sibling of
   `access.json`/`categories.json`) holds per-category (`read`,
   `file-write`, `doc-write`, `search`) defaults plus per-root overrides.
   Each entry is `ask` (popup per call), `deny` (explicit deny, wins over
   everything including live transient grants), or `allow` with a duration:
   one-time `session`, timed `15m`/`30m`/`1h`/`24h` with an absolute
   `expiresAt` set at apply time, or explicit `persistent`.
2. The transient `session-grants` store keeps its exact role (live grants
   that die with the disconnect). A `session` preference approved while
   disconnected is stored armed; the next eligible connect activates it
   once into the transient store and disarms it. No standing
   auto-derivation of sessions.
3. The authorizer consults the policy on every request: deny fails closed
   first; an effective timed/persistent allow authorizes (after the
   unchanged workspace, category-policy, path-identity and session
   liveness revalidation); otherwise the legacy transient store, legacy
   read env fallback, then popup path apply unchanged. Connect-time env
   capability flags are no longer re-checked per request — every creation
   path already gates on them or on the policy itself — so live policy
   needs no reconnect. Tool listing stays independent of permission (a
   listed tool is not an authorized tool).
4. The Permissions screen is the single editing authority (draft + one
   explicit confirm showing old/new/scope/duration, atomic apply, stale
   detection against concurrent change); the overview shows a read-only
   summary. No MCP tool can write the policy file (it lives outside every
   workspace root; no policy-mutation MCP tool exists).
5. Migration is additive and reversible: absent file migrates to all-`ask`
   (current effective behavior); existing access/categories/rules,
   persistent read grants/blocks, tunnel profiles, vault contents, and
   live grants are preserved byte-for-byte; unknown/corrupt settings fail
   closed and are never silently overwritten; removing a workspace root
   drops its overrides and never auto-restores them.

## Consequences

- TASK-0152 implements the store (`policy/permission-policy.ts`), the
  authorizer hook, the connect-time activation, the panel rework, and
  the migration on top of this decision.
- Timed entries expire by wall clock including while disconnected;
  reconnect/restart never extends them; expiry falls back to `ask`.
- Removal of the Overview/ChatGPT editable grant copies is a UI
  relocation, not a permission change: stored profile capability flags
  pass through unchanged.
