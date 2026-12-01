# ADR-0039: Unified product updater (Stable/Preview/Development)

Status: Proposed · Date: 2026-12-01

## Context

`packages/desktop/src/lifecycle.ts` `updateLocal()/rollbackLocal()` re-prepares the
digest-pinned native helper from the local checkout and swaps the local stamp
transactionally. It performs no network access and is not a product update.
The Desktop web panel exposes Güncelle / Otomatik güncelle options that currently
map to this local preparation. CLI (`ackit`), Desktop, MCP, and the native helper
must share one version identity; SDK, VS Code, and the GitHub Action keep their
native distribution channels. Related open work (TASK-0122/0125/0126) stays
applicable and is not closed by this record.

This record is the TASK-0127 distribution-contract decision. It authorizes
updater **development only**. It does not authorize publish, release, tag
creation/movement, master push/merge, deployment, workflow dispatch, force-push,
rebase, history rewrite, or old-MCP retirement. Those remain under
Controlled-release governance and need separate explicit user authorization in
an authorized task.

## Decision

1. One shared product-update engine; CLI and Desktop UI use the same durable
   store and typed controller. Existing native `updateLocal/rollbackLocal`
   remains as separate local-prepare maintenance commands with their existing
   names and offline semantics. Root CLI product contract lives under a new
   `ackit update` command group; `ackit-desktop update` semantics are
   documented, not silently changed.
2. Stable (default): `vX.Y.Z` GitHub Release that is not a draft or prerelease,
   consistent with the canonical npm package version and commit identity, with
   a supported and verified platform artifact. A bare tag never implies a
   complete release. Missing release, missing artifact, or publish-surface
   mismatch is an explanatory NO-GO; there is no automatic source-build
   fallback.
3. Preview: explicit user choice of a published SemVer pre-release
   (`alpha`/`beta`/`rc`) with a matching artifact. SemVer ordering is numeric
   (`0.10` > `0.9`). Returning to stable can be a downgrade and needs explicit
   consent. An empty preview channel is reported, never silently replaced.
   The existing `release.yml` stable-only `vX.Y.Z` gate is preserved; preview
   artifacts use a separate controlled path that never mutates the stable
   dist-tag. No tag or release is created by this work.
4. Development: explicit opt-in to a user-selected branch of the canonical
   repository (current use: `feat/unified-local-toolkit`) resolved first to an
   exact immutable commit SHA, then fetched into isolated staging. Version
   identity is `package version + commit SHA + channel + platform/arch +
   distribution kind`, so a new commit on the same SemVer still counts as an
   update. No `git pull` of the live checkout; no shell interpolation; branch
   refs are validated; arbitrary repos/URLs are refused. Development risk is
   shown in the UI. Automatic development apply additionally requires exact-SHA
   CI success; missing/failed/queued CI defers. Missing network or CI
   information never bypasses the safety check. No automatic rollback or
   downgrade; rollback is explicit and user-confirmed to an owned slot only.
5. Installation kinds are separated:
   - Managed runtime: immutable version/commit slots, small fixed launcher,
     atomic active pointer, retained previous-good slot; root CLI, Desktop,
     MCP, helper, and assets prepared together.
   - Source checkout: developer tree is never overwritten, reset, stashed,
     rebased, or cleaned; an owned clone/staging adapter is used instead;
     entry migration is explicit and reversible; health checks prove the new
     slot is live.
   - npm/pnpm consumers: foreign global/project packages are never
     overwritten; detection plus explicit package-manager guidance or an
     explicit migrate to a managed runtime; `npx`, SDK imports, and CI/Action
     invocations never self-update; development flows never write foreign
     lockfiles.
   - VS Code uses Marketplace/native mechanism; GitHub Action uses pinned
     tag/SHA with no consumer commits; SDK uses the package manager. Core
     public exports and consumer compatibility are preserved.
6. Offline-first core is unchanged (REQ-GOV-001/002/009). Network access is a
   narrow, auditable exception for explicit updater operations only: the
   canonical GitHub repo/API/release-asset surface plus trusted registry
   verification, with redirect/host allowlist, TLS validation, and bounded
   timeout/size. No general network client, no updater over MCP, no free URL
   loading. The sound-import exception is not extended to the updater.
   Release governance is preserved.

## Threat model delta (adds to ADR-0036/0038)

| Boundary | Failure to prevent | Required control |
|---|---|---|
| Candidate identity | Draft/prerelease/legacy tag or mismatched npm/commit treated as stable | Exact release identity checks; NO-GO with reason, no fallback |
| Downgrade | Silent preview/stable switch or auto-rollback | Explicit consent; owned previous-good slot only |
| Development source | Arbitrary repo/URL or mutable ref executed | Canonical origin pin, ref validation, exact-SHA staging, no live-checkout mutation |
| Activation | Update applied while busy/uncertain | Quiescence fail-closed: pending approval, active MCP call, owned process, proven task, or uncertain idle defers activation |
| State | Permission widening or vault exposure via migration | Versioned backup-first migration, activation refusal when rollback is impossible, no plaintext vault |
| Network | Ambient egress or credential forwarding | Explicit-operation allowlist only; no ambient credentials; bounded size/timeout; signed-URL tokens never logged |
| Supply chain | Unverifiable candidate activated | SHA-256 integrity separated from authenticity; provenance/signature, trusted origin, HTTPS, exact release/commit checks; unverifiable candidates never auto-activate |

## References

- TASK-0127 (baseline/contract), TASK-0128 (engine), TASK-0129 (distribution),
  TASK-0130 (CLI/panel/scheduler), TASK-0131 (acceptance).
- ADR-0036 (local boundary, remains in force), ADR-0038 (tunnel supplement).
- `packages/desktop/src/lifecycle.ts`, `packages/desktop/src/update-state.ts`,
  `src/cli/commands/desktop.ts`, `scripts/check-offline-egress.mjs`,
  `.github/workflows/release.yml`.

## Rollback

Revert this decision record and its task-plan commit; no runtime state is
migrated by this task, so no data rollback is needed.
