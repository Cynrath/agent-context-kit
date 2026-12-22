---
id: "TASK-0139"
title: "GitHub Pages profile Docs7 release-gated publication prep"
status: pending
schemaVersion: 2
dependencies:
  [TASK-0159]
createdAt: "2026-12-03"
completedAt: null
---


## Purpose

Prepare (no publication yet) the release-gated public-surface updates:
ACKit product landing on GitHub Pages, profile README, and Docs7/
Context7 single-source wiring. Everything here stays a draft until the
controlled release (§7) exists and the Docs7 production URL is verified.

## Scope

- Merge prep (§7, verified 2026-12-03, read-only): PR #47
  (`feat/unified-local-toolkit` → `master`) is OPEN Draft, MERGEABLE but
  BLOCKED; `protect-master` ruleset enforces deletion +
  non-fast-forward + required linear history + required status checks on
  `~DEFAULT_BRANCH`. No merge commits; Draft must be marked ready with
  exact-head CI green. No force-push/rebase/history rewrite, no branch
  deletion before merged-state verification.
- Pages (`O:\projeler\Cynrath.github.io`, `main`, clean): generator
  `scripts/sync-ackit-docs.mjs --source <ackit-checkout>` is single-
  source (canonical product content stays in ACKit repo), writes only
  under `agent-context-kit/**`, no network/exec/telemetry; root writes
  limited to `sitemap.xml`/`robots.txt`. Never hand-edit generated
  pages (the next sync reverts them). Missing prep item found: no
  `agent-context-kit/docs/` static redirect to the Docs7 production
  root exists yet — add it only after the production URL is verified.
- Profile (`O:\projeler\Cynrath`, `main`, clean): banner + featured
  projects table (ACKit + spec-kit bridge). Update only after release:
  real npm install, GitHub Release, landing + verified Docs7 links;
  no unpublished-version claims, no fixture/secret content.
- Docs7/Context7 (repo guide `docs/guides/context7-docs7.md` is the
  procedure): library already teamspace-owned (`/cynrath/agent-context-
  kit` convention, confirm in dashboard); never re-claim, never invent
  keys. `context7.json` branch `master` (dedup fix committed:
  `docs/benchmarks` kept included to match `docs/docs.json`
  navigation). Production `master`, docs path `docs`; slug only when
  Docs7 assigns it (no `ackit.docs7.io` guessing in links). Enable
  Add-to-Context7 on the single library after the first successful
  production build; no duplicate library/site.
- Tests/checks: `verify-site.mjs` + `docs-integrity.yml` in the Pages
  repo after any sync; link/404/console smoke on the deployed landing.

## Out of scope

- No `master` push/merge, no tag/release/npm publish, no Marketplace
  action, no deployments, no Docs7 admin scraping/bypass, no paid
  plan/domain, no iframe embed without verified CSP/X-Frame-Options +
  a11y/SEO proof (default: landing + link/redirect).
- No unpublished features/versions on public pages; no user machine
  paths, task internals, tokens, or fixture content in public text.

## Dependencies

- []

## Affected files / expected areas

- `O:\projeler\Cynrath.github.io\scripts\sync-ackit-docs.mjs` (invoke,
  don't fork), `agent-context-kit/docs/` redirect (new, after prod URL),
  `sitemap.xml`/`robots.txt` via generator only
- `O:\projeler\Cynrath\README.md` + `assets/*` (post-release links)
- `context7.json`, `docs/docs.json`, `docs/index.mdx`
  (ACKit repo; change only via this repo's task workflow)
- `docs/evidence/TASK-0139*`

## Acceptance criteria

- [ ] AC-001 PR #47 ready + exact-head CI/Dogfood green (no stale green).
- [ ] AC-002 Pages sync from the merged `master` source; landing shows
  only the released version + real commands; `docs/` redirect lands on
  the verified Docs7 production root; `verify-site` + integrity green,
  deployed link/404/console smoke clean.
- [ ] AC-003 Profile shows release + npm + Release + landing + Docs7
  links; badges/images resolve; no unpublished claims.
- [ ] AC-004 Docs7 production build green on `master`/`docs`; single
  library refreshes on push; `/llms.txt` reachable; no duplicate site.

## Test steps

1. After §7: mark PR ready, exact-head CI green, merge per ruleset,
   verify `master` CI + remote state.
2. Run the Pages sync from merged `master`; add the `docs/` redirect
   to the verified production URL; run `verify-site` + integrity;
   deploy; public smoke (links, mobile/desktop view, console, 404s).
3. Update profile README; verify badges/images; deploy; smoke.
4. Docs7 production build → Add-to-Context7 → refresh test →
   `/llms.txt` + guide route checks.

## Security considerations

- No credentials/PATs in repos or evidence; Docs7 steps are UI-side
  with the maintainer's own session.
- Public text carries no secrets, user paths, or unpublished claims.

## Risks

- Hand-editing generated Pages reverted by next sync → only touch the
  generator inputs + allowed redirect.
- Draft PR merged before acceptance → merge stays blocked until all
  P0 gates + user Office acceptance pass.

## Rollback plan

Pages/profile: revert the sync/update commit in its repo and redeploy
(previous deploy stays recoverable). Docs7: keep GitHub Pages live
until the Docs7 production URL is proven; never cut over blindly.

## Completion notes

Planned 2026-12-03 before implementation (task-first). Verified
2026-12-03 on HEAD `4050f38` (read-only except this plan file):
PR #47 Draft/MERGEABLE/BLOCKED; `protect-master` ruleset (linear +
checks); Pages generator single-source + no `docs/` redirect yet;
profile layout intact; Docs7 guide procedure confirmed. Status stays
pending (release-gated; TASK-0135 holds the single active slot) — no
force-complete, no publication in this task yet.

## v0.6.1 execution plan (2026-12-10)

TASK-0159 supplies the verified release and stable source checkout. The
maintainer authorizes scoped commits/pushes, exact-head protected merges and
normal hosted updates for the existing Pages and profile repositories,
read-only verification or a supported refresh of the existing Docs7 and
Context7 surfaces, and cleanup of this operation's merged branches. The
previous PR #47 checks above are historical.

- [x] Pages: update the generator and current root metadata, regenerate
  from verified stable source, add the Docs7 redirect, and verify
  idempotence, integrity, exact-head checks and public desktop/mobile routes.
- [x] Profile: update the actual release reference and verify public
  rendering and canonical links.
- [x] Docs7 and Context7: verify final master production, the public
  docs and llms index and the existing library's refreshed content.
- [ ] Record results and clean each merged task branch after checking
  the landed changes. Keep this task pending until TASK-0159 closes.

Risks: stale generated HTML, read-only admin access, and asynchronous site
propagation. Preserve the existing layouts, assets and bridge content.
Revert the scoped site/profile changes through canonical workflow if needed.

## v0.6.1 execution evidence (2026-12-10)

Pages PR #20 (Cynrath.github.io `docs/ackit-v061` → `main`) merged as
`d787677` with exact-head docs-integrity PASS; branch deleted after
tree-equivalence check; `site-bridge-docs-0-1-1` preserved. Generator is
authoritative: 35 ACKit pages regenerated from stable source 0.6.1
(`release-state.json.publishedStable` 0.6.1 on ACKit master `4747fd6`),
Docs7 redirect at `agent-context-kit/docs/` with canonical link and
sitemap exclusion, dynamic `data-version` brand, MCP 22-direct/46-managed
copy, root install/JSON-LD/llms at 0.6.1, bridge 0.1.2 untouched.
Local gates: `node --check`, `verify-site.mjs` PASS
(35 ACKit v0.6.1 + 14 bridge pages), `git diff --check` clean after a
minimal generator fix (stray indent on empty redirect line), sync
idempotent, no stale 0.5.5/0.6.0 current-facing claims. Pages build
`built` 2026-12-10T14:31:37Z (automatic, no manual dispatch). Live smoke
all HTTP 200: `/agent-context-kit/docs/` redirect with Docs7 fallback,
root and ACKit `llms.txt` at 0.6.1, MCP page with 22/46 + broker + tunnel
copy. Profile remote `93b6f1b` already carries the v0.6.1 release link
(verified, untouched). Docs7 production + `/llms.txt` live and current;
Context7 library live (779 snippets, freshly refreshed). Status stays
pending until TASK-0159 closes.

## Archive closure (2026-12-22)

Maintainer-directed archive after check: this task was unfinished at archive time (see criteria above). Archived uncompleted to empty docs/tasks/active/ per maintainer instruction; record preserved verbatim. Reopen by moving back to active/ when resuming.

