# Kaspersky OpenTip reanalysis request — SUBMITTED and ANSWERED

> Submitted by the user through the official portal; answered
> 2026-12-09 13:49 TRT (support record `KL-3167199`).
> Nothing here was uploaded by an agent. No secrets, keys, IDs,
> configs, or private data are included.
> Official portal: `https://opentip.kaspersky.com/`

## Outcome (vendor decision, quoted)

"This is a false positive of the PDM module. Detection will disappear
within 24 hours."

Detection `PDM:Trojan.Win32.Generic` on
`dist/vendor/ackit-desktop/dist/cli.js`
(MD5 `BD753DD2A06E29C555DC5EF8F92A4B3C`,
SHA256 `A20C1229E3929B22F762A9EF23FACE38177C70C0655E9779539BEBCF6B33AB51`)
is therefore closed as a vendor-confirmed false positive. The remaining
step is host-side confirmation that the detection no longer fires after
the definition update arrives — tracked in
`docs/evidence/kaspersky-20261209-review-note.md`.

## Submitted request (preserved verbatim below)

---

Subject: Reanalysis request — `PDM:Trojan.Win32.Generic` behavioral
detection on Node.js desktop component (likely false positive)

Product: AgentContextKit (ACKit) desktop resident, open-source developer
tooling (`@cynrath/agent-context-kit`, candidate 0.5.5, unpublished
tarball kept locally for acceptance testing).

Detection: `PDM:Trojan.Win32.Generic`, component System Watcher,
severity high, object type process, action taken: process terminated,
object deleted.

File (as installed by the package manager):
`dist/vendor/ackit-desktop/dist/cli.js`
MD5: `BD753DD2A06E29C555DC5EF8F92A4B3C`
SHA256: `A20C1229E3929B22F762A9EF23FACE38177C70C0655E9779539BEBCF6B33AB51`
Package tarball SHA256: `05003F829FB1439C429CC5E5D31A5B0F89D26D90E1AB7191563EC2CB176381D2`

Deterministic note: the tarball member hash equals the detection MD5,
so the flagged bytes are the shipped artifact, not a post-install
modification. The installed copy is now absent (deleted by the AV
action).

Expected legitimate behavior of this component (for correlation):

- Spawns one owned tunnel-client child with exact argv to serve a local
  MCP stdio server; no shell, no remote code.
- Uses hidden PowerShell only to run fixed local-OS scripts (DPAPI
  vault access, single global hotkey registration for the approval
  window, tray icon). No downloaded/executed remote content.
- Registers one OS hotkey chord (`Ctrl+Alt+Enter`) that only suggests a
  one-time approval for the currently displayed request; the approval
  broker re-validates every decision.
- Stores the runtime credential only in the Windows DPAPI vault;
  memory copies are zeroed after use; never logged or persisted in
  cleartext.
- Binds the management panel to loopback only with origin checks.

Request:

1. Confirm whether this verdict is behavioral (PDM) and which observed
   behavior sequence triggered it (static, emulator, or on-execution).
2. Advise which object/section triggered it — the `cli.js` bundle, the
   tray/hotkey helper scripts, or the co-located third-party
   tunnel-client binary in the same install tree.
3. Reclassify as clean if the behavior set above accounts for the
   verdict, or describe the exact malicious indicator if it does not.

Environment: Windows 11, Node.js 22 (LTS), Kaspersky with System
Watcher enabled (kept enabled throughout; no exclusions created).

We have NOT re-executed the flagged file and will not do so outside an
isolated environment. Please advise the minimal safe reproduction you
need, or confirm the verdict from the hashes plus the behavior
description above.
