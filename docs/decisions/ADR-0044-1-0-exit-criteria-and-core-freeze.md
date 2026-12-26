# ADR-0044: 1.0 Exit Criteria and Core Freeze Scope

Status: Accepted · Date: 2026-12-26 · Task: TASK-0163

> Accepted by the user on 2026-12-26 (TASK-0163 review). The §3 in/out surface
> decisions stand as written. No version bump, tag, or publication follows
> from this document.

## Context

ACKit is functionally mature at the 0.6.x line, but no current document
defines what "1.0" means. The only Definition of Done and ROADMAP are the
historical v0.2.0 ones; `docs/reference/sdk.md` still uses the pre-1.0 policy
("minor may add (not remove) symbols"); and successive waves (desktop broker,
tunnel, updater, document engines, delete tools) added surface without
freezing a core. Result: officially pre-1.0 indefinitely, with no measurable
gate that could ever declare the core done.

## Decision (proposed)

### 1. Frozen 1.0 core surface

The 1.0 freeze covers exactly these contracts; changing any of them after the
freeze requires a superseding ADR:

- **CLI**: command set and flags under `src/cli/`, exit codes in
  `src/shared/exit-codes.ts`.
- **Public SDK**: exports of `src/index.ts` (the distributed `exports` map
  exposes only `"."` and `"./mcp"`; `src/core/**` stays internal).
- **MCP**: tool names/schemas registered by the profiles in `src/mcp/`.
- **Wire schemas**: the `ackit.*.v1/v2` document versions (task, evidence,
  verdict, bundle, pack, scan report, instruction graph).
- **Config/policy contracts**: `ackit.yml` schemaVersion 1, policy layer
  merge order and `locked: true` semantics, `release-state.json` shape
  (ADR-0023/ADR-0029 remain in force).

Post-freeze, removals or breaking changes to the above require a new major
version; purely additive symbols keep the current pre-1.0 rule until 1.0 ships.

### 2. Measurable exit gates

1.0 may be declared only when every gate below has recorded evidence on the
exact candidate commit:

1. TASK-0161 closed with its acceptance criteria verified (pack JSON gate,
   scan.exclude consistency) — local evidence exists; package evidence lands
   with the implementing change.
2. Full local validation chain green on the candidate: `pnpm lint`,
   `pnpm format:check`, `pnpm check:markdown`, `pnpm check:text-hygiene`,
   `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm smoke:cli`,
   `pnpm run smoke:package` (record exact counts).
3. `node dist/cli/index.js scan --ci` exit 0 and `doctor` exit 0 on the
   candidate; `node scripts/check-version-parity.mjs` PASS.
4. Exact-head CI green for the candidate (remote evidence, distinct from
   local runs; a local pass never substitutes for it).
5. Dependency-audit decision recorded for the exact candidate. Current-tree
   state verified 2026-12-26: `exceljs`, `pptxgenjs`, and `image-size` (the
   TASK-0143 advisory chain) are absent from `package.json`,
   `packages/local-tools/package.json`, and `pnpm-lock.yaml`; xlsx/pptx
   handling is the in-tree XML code. Remaining document-stack pins:
   `docx 9.16.2` (exact), `@pdf-lib/fontkit 1.1.1` (exact),
   `pdf-lib ^1.17.1`, `pizzip ^3.2.0`, `unpdf ~1.8.1`. Decision: keep this
   stack for 1.0; re-adding exceljs/pptxgenjs requires a fresh audit. A
   registry audit run (`pnpm audit`) was not executed offline and is not
   claimed here.
6. Live-evidence gate met for every surface marked "in" in §3.

### 3. Optional surfaces: in or out

| Surface | Proposed decision | Gate / deferral record |
|---|---|---|
| Unified updater (ADR-0039) | **Out of 1.0 core; defer to 0.7+/optional** | No platform artifacts exist (TASK-0131 NO-GO). Re-enter only with artifacts plus a live upgrade acceptance run. |
| Desktop GUI (`packages/desktop`) | **Out of 1.0 core freeze; optional companion** | Live GUI-subsystem acceptance (real launch path, visible window, responsive-during-modal) is not yet recorded evidence; static/headless checks never substitute. |
| Document engines (`packages/local-tools`, Office formats) | **Out of 1.0 core freeze; optional companion** | Heavy document suites are excluded from `test:unit`; inclusion requires the heavy suite plus real conversion round-trips on the candidate. |
| ChatGPT secure tunnel (ADR-0038/0042) | **Out of 1.0 core freeze; opt-in transport** | Explicit opt-in by design; inclusion requires a live tunnel session acceptance run. |
| VS Code extension | **In, as coupled artifact** | ADR-0023 version coupling stays; gate is the extension CI job plus packaged VSIX audit on the candidate. Marketplace publication remains separately authorized. |
| GitHub Action | **In, as coupled artifact** | ADR-0020/0034 distribution; gate is actionlint plus consumer smoke on the candidate (`smoke:action`). |

### 4. Sequence

- The TASK-0161 pack-gate fix (0.6.2 development line) is a precondition exit
  gate (§2.1), not part of this decision.
- After this ADR is accepted, TASK-0163's follow-up edits land: the pre-1.0
  policy note in `docs/reference/sdk.md` is replaced by the freeze rule in
  §1, and CHANGELOG gains an `[Unreleased]` skeleton (structure only).
- 1.0 publication remains a separate user-authorized release task
  (ADR-0023 sequence); nothing here authorizes a tag or publish.

## Alternatives considered

- **Freeze everything shipped, including desktop/documents/tunnel/updater:**
  rejected — several surfaces lack live acceptance evidence, so 1.0 would
  either be blocked indefinitely or declared on static evidence, which the
  repository rules forbid (Rule 5).
- **Defer 1.0 indefinitely and keep growing surface:** rejected — this is the
  status quo that produced unmeasurable readiness; the core in §1 is already
  contract-tested and used by every coupled artifact.
- **Freeze only the npm package, leave VS Code/Action uncoupled:** rejected —
  ADR-0023 coupling is load-bearing for version parity and consumer pins.

## Consequences

- Until acceptance, behavior is unchanged: pre-1.0 policy in
  `docs/reference/sdk.md` still governs, and no surface is removed or frozen
  by this proposal alone.
- If accepted, new public CLI/SDK/MCP/schema surface after the freeze needs
  a superseding ADR, and the four optional surfaces follow their deferral
  gates instead of blocking (or silently entering) 1.0.
- Reversal path: a superseding ADR can move a deferred surface into the
  frozen core once its live gate passes, or shrink the core, without
  rewriting this record.

## References

- ADR-0023 (multi-artifact version strategy) · ADR-0029 (release-state model)
- ADR-0039 (unified updater) · ADR-0038/0042 (secure tunnel)
- TASK-0163 (this decision) · TASK-0161 (precondition gate)
- `docs/reference/sdk.md` (pre-1.0 policy note, updated after acceptance)
