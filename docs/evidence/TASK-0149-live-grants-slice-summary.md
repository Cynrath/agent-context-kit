# TASK-0149 — Slice 5: open-connection live grants (evidence)

Date: 2026-12-09 (day precision only). Branch: `feat/unified-local-toolkit`.
Base: slice-4 commit `0fc2d9f` + this slice working tree.

## Root cause (confirmed)

`packages/desktop/assets/panel/panel.js` disabled the grant selects while
the tunnel was active (`busy || active`) and only attached the read-grant
value to the `connect` request, resetting the select to `off` afterwards.
An active read grant therefore displayed as `Kapalı`. `lifecycle.ts` only
seeded `readGrantUntil/Session` at connect; `file/doc/search` memory
mirrors were never seeded live. Only removing the `disabled` attribute
would not be a fix: without a server-side live-grant op, generation
checks, capability/policy gates and store writes, the UI would lie about
authority.

## What changed (slice 5)

- `packages/desktop/src/lifecycle.ts`: new explicit local-only panel op
  `set-grant` + controller `setLiveGrant(category, duration)` sharing one
  helper. Creates, renews, shortens (`session`/`15m`/`30m`/`1h`/`24h`,
  `30m` preserved) or revokes (`off`) one category without restarting
  the tunnel. Fail-closed when disconnected/reconnect-racing/revoked.
  Capability gates use the connect-time live flags (`file/doc` need
  `enableWrite`, `search` needs `enableSearch`); category policy
  (`read`/`write` deny) and root membership revalidated; expiry bounded
  by `MAX_AUTO_READ_GRANT_MS`. Memory mirrors follow the authoritative
  store; snapshot merges the store over memory on every poll.
- `packages/desktop/assets/panel/index.html`: three new live draft
  selects (`file-grant`, `doc-grant`, `search-grant`, same six options
  as `read-grant`), an `Apply live grants` action, a `live-grant-status`
  draft-vs-effective line, and a draft explanatory note. No new
  persistent defaults.
- `packages/desktop/assets/panel/panel.js`: `read-grant` stays enabled
  as connect draft (inactive) and live read draft (active); the other
  selects + Apply are live-only (`busy || !active` disabled).
  `statusView` never writes select values (snapshot never overwrites
  drafts); effective rows keep per-row revoke; `live-grant-status`
  shows `Taslak: … · Apply…` only when a draft differs, `Bağlı değil…`
  when disconnected, hidden otherwise. Apply fans out to isolated
  per-category `set-grant` ops with one explicit confirm for any
  grant-widening change (pure `off` revokes need none). Generic
  `Etkin, bitiş` label for non-read categories (read keeps its label).
- `packages/desktop/assets/locales/catalog.json` + panel-local map:
  ten new TR/EN/DE strings (durations, Apply, draft note, confirm,
  updated toast, disconnected line, `Etkin, bitiş`).
- Tests: new `tests/unit/desktop/live-grant.test.ts` (3: live
  create/renew/shorten/revoke + isolation; disconnected/bad-input/
  capability/policy/unauthorized-root fail-closed; expiry +
  disconnect/reconnect + race) and
  `tests/unit/desktop/panel-live-grant.test.ts` (4: four selects keep
  `30m`; live-only enable + draft preservation; draft-vs-effective +
  4-op apply; confirm gating).

## Tests

- Focused: `panel-live-grant` 4/4, `panel-grant` 5/5,
  `session-grants` 7/7, `live-grant` 3/3 PASS.
- Affected 86/86 PASS: `lifecycle` 25, `tunnel` 10,
  `webview-approval` 20, `webview-show` 12, plus focused files above.
- `pnpm lint` exit 0 (1 pre-existing style warning in untouched
  `session-grants.ts`), `format:check` exit 0, `typecheck` exit 0,
  `build` exit 0, `git diff --check` clean.
- `scan --ci`: only the pre-existing HIGH `ACKIT003`
  (`lifecycle.ts` line shifted by this slice; same type-annotation
  false positive, no literal credential); no new HIGH. `doctor` PASS,
  `task doctor` PASS.
- `pnpm run smoke:package`: PASS (ephemeral temp pack, script-cleaned;
  no kept candidate; release artifacts untouched).

## Not claimed

- Real Windows GUI acceptance (live grant apply, per-category revoke,
  remaining-time display, popup/single-chime/global-hotkey/auto-hide
  behavior) remains user-gated. Simulated tests are not GUI proof.
- Task stays pending: full real-MCP verification matrix + real-user
  acceptance (incl. visual monitor centering) remain open.
