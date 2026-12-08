# ADR-0042: Explicit user-initiated tunnel-client install (supplements ADR-0038)

Status: Proposed · Date: 2026-12-08

## Context

ADR-0038 (2026-11-30) scoped the Secure MCP Tunnel transport as an explicit
opt-in component and — read together with the offline-first invariant — was
implemented as: the first-party `tunnel-client` binary is never bundled,
downloaded, or fetched by the product (TASK-0125 adapter fails closed with
`Official tunnel-client not found; install it or set LOCAL_MCP_TUNNEL_CLIENT`).

Real acceptance after the Windows format (8 Dec 2026) shows that rule now
blocks the product's own first-run path: a clean ACKit npm install cannot
reach Settings → ChatGPT setup without a manual ZIP download, an env var, a
PowerShell `init` profile step, or the source checkout. The user explicitly
requests in-product install/locate/verify plus profile + runtime-key
management under Settings → ChatGPT, with the Overview card keeping only
usage + session access.

## Decision

Supplement — not silent rewrite — ADR-0038:

1. Automatic background download stays forbidden: no per-`npm install`
   fetch, no postinstall network/exec, no Desktop-startup network, no
   latest-tracking. Core stays offline-first (REQ-GOV-001/002).
2. An explicit user action (Settings → ChatGPT → Install, or re-detect /
   select-external) may fetch exactly one allowlisted release archive:
   pinned `v0.0.22` full-client ZIP for the current platform/arch, exact
   SHA256 from the in-repo manifest
   (`packages/desktop/assets/tunnel-client-manifest.json`), HTTPS allowlist,
   no off-host redirects, archive traversal/symlink/size/count guards,
   staging + executable/version verification + atomic activation, previous
   working version preserved on failure/cancel.
3. macOS keeps the upstream Homebrew path as the only supported install
   (`brew install openai/tools/tunnel-client`); direct-ZIP install is not
   offered there and Gatekeeper/notarization is never bypassed.
4. The managed binary lives under the owned state dir
   (`<stateDir>/tools/tunnel-client/<pinned>/`), never in config/log/vault;
   a small `tunnel-client.json` record tracks the managed path. Existing
   `LOCAL_MCP_TUNNEL_CLIENT` / system / PATH resolution stays backward
   compatible via the canonical resolver; external binaries are validated
   (basename, absolute, regular file, pinned `--version`) before use.
5. `init`/`profiles`/`doctor`/`run --profile` contract, secret-free minimal
   profile creation, `env:` key references (never plaintext YAML), single
   owned runtime per tunnel ID, and the redacted failure taxonomy are
   unchanged.

## Consequences

- TASK-0148 implements the manifest + `tunnel-client.ts` resolver/installer,
  the `tunnelId` profile field, and the Settings → ChatGPT surface on top of
  this decision.
- A future upstream version change needs a proven incompatibility + test
  evidence and a manifest update — never silent latest-following.

## References

- ADR-0038 (baseline, remains in force except for this explicit-install
  supplement).
- Upstream `openai/tunnel-client` `v0.0.22`: README, `docs/configuration.md`,
  release assets + digests (verified 2026-12-08 via the release API).
- TASK-0147 (approval-window lifecycle), TASK-0148 (ChatGPT settings).
