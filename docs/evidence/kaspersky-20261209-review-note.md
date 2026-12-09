# Kaspersky detection review note — 2026-12-09 (day precision only)

Scope note (repo rules): the AV detection concerns the published install
artifact's reputation, not the TASK-0147/0148/0149 grant/popup scopes, so
it is recorded here as a standalone security review, not as a slice of
any active task. No task scope was widened; no code was changed for this
note.

## Reported detection (user report, not independently reproduced)

- Two Kaspersky events: process terminated + object deleted.
- Engine wording: Node.js JavaScript Runtime / System Watcher /
  `PDM:Trojan.Win32.Generic`, severity high, object type process.
- Target: the global-npm install tree,
  `dist/vendor/ackit-desktop/dist/cli.js`.
- Detection MD5: `BD753DD2A06E29C555DC5EF8F92A4B3C`.
- This is a behavioral (`PDM`) designation, not a signature match with a
  published rule. The trigger behavior is not proven by the report alone.

## Safe-handling compliance

Antivirus and System Watcher left on. No exceptions added, no quarantine
restore, no file/path/process renaming to dodge detection, no
obfuscation, no alternate loaders, no AV evasion. The flagged package
was not re-executed on the live system. Hash comparison used
read-only stream-to-temp + hash, then temp deleted; the flagged member
was never executed.

## Hash comparison (read-only)

- Candidate tarball (kept pre-existing candidate, system temp):
  SHA256 `05003F…81D2` re-verified, matches the user's install log.
- Tarball member `package/dist/vendor/ackit-desktop/dist/cli.js`:
  MD5 `BD753DD2A06E29C555DC5EF8F92A4B3C` — matches the detection MD5.
  SHA256 `A20C1229…B0D33AB51`.
- Installed copy of the same path: absent (directory lists no `cli.js`;
  only `cli.js.map`/`cli.d.ts` remain) — consistent with the reported
  "object deleted" event, not with a post-install modification.
- Source-tree build outputs (`packages/desktop/dist/cli.js` vs
  `dist/vendor/ackit-desktop/dist/cli.js`) differ from each other; the
  tarball matches the vendored copy. Vendoring rewrites bare specifiers
  and prunes files, so a source-build hash is not expected to equal the
  vendored hash. Tarball-hash equality alone is not source-safety proof;
  the commit↔tarball link for this candidate is not independently
  anchored (see provenance gaps below).

## Execution-chain source review (static only, HEAD `0fc2d9f`)

Reviewed: `cli.ts` (dispatch, supervised handoff argv validation,
owned-pid signaling only), `lifecycle.ts` (detached resident exact-argv
no-shell spawn, bounded readiness, single-owner tunnel child, memory-only
key with zeroing), `owned-powershell.ts` (fixed-script hidden PowerShell,
no user-content interpolation), tray + hotkey (fixed scripts, registered
chord only, no keylogging), `vault.ts` (DPAPI current-user, stdin
transport, no plaintext fallback), `tunnel*.ts` (first-party client
only, exact argv, key via child env only, redacted errors), updater
(staged verify-before-boot, health-gated commit, rollback), `web-panel`
(loopback-only, Host/Origin checks, one-use ticket auth), approval UI
(untrusted renderer, strict IPC, close/timeout = deny). No shell
injection, no silent persistence, no exfiltration paths found. The
combination (hidden PowerShell + `Add-Type`, global hotkey, DPAPI,
Run-key autostart, detached child, tunnel-client download+launch) is a
plausible behavioral-heuristic shape, but the exact trigger cannot be
named without the vendor report. No supply-chain smoking gun found;
nothing was concealed.

## Packaging / provenance / audit

- `pnpm-lock.yaml` exists; installs are `--frozen-lockfile`; no
  postinstall/preinstall lifecycle scripts anywhere; updater staging
  uses `--ignore-scripts`.
- Publish path (`release.yml`) supports npm `--provenance` (OIDC), but
  no provenance/attestation/SBOM exists for this candidate tarball:
  do not claim any signature or attestation for it. No SBOM files in
  repo; signing/SBOM remain documented accepted risks.
- `ACKIT003` at `lifecycle.ts` (line shifted by slice 5, same finding):
  type-annotation false positive (`apiKey: string`); no literal
  credential — runtime key is transient env-only with zeroing. Keep HIGH
  open; narrow single-line justification only if pursued as separate
  scanner task. No log/history rewrite, no threshold lowering, no bulk
  ignore.
- Do not reinstall or globally install the candidate until the vendor
  verdict lands and dependency integrity is confirmed.

## Kaspersky submission

A secret-free technical draft is kept at
`docs/evidence/kaspersky-opentip-draft-20261209.md` for user review.
Official channel: `https://opentip.kaspersky.com/`; reanalysis doc:
`https://opentip.kaspersky.com/Help/Doc_data/en-US/all-in-one.htm?sectionUrl=FileReport.htm`.
Do NOT upload files/logs/samples or send tunnel IDs, vault content,
configs, customer data, or private archives; user reviews and submits.

## Open release blockers (unchanged + new)

- Exact-head GitHub CI green (required) — not evidenced on this branch.
- Real-user acceptance: live grant apply/revoke, popup/chime/hotkey/
  auto-hide, 18/18 doc matrix visuals, monitor centering, ChatGPT live
  calls, updater/rollback — all user-gated, none claimed.
- Kaspersky verdict (false-positive confirmation or true-positive
  details) pending vendor response.
- Provenance/attestation/SBOM for any future release: capability
  exists in workflow, artifacts missing — do not claim.
