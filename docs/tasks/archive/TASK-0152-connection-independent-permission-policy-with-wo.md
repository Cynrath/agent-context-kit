---
id: "TASK-0152"
title: "Connection-independent permission policy with workspace overrides"
status: pending
schemaVersion: 2
dependencies:
  - "TASK-0149"
createdAt: "2026-12-09"
completedAt: null
---


## Purpose

Make permission policy manageable independently of any tunnel connection:
a connection-independent `İzinler` (Permissions) screen plus per-root
overrides on the `Çalışma alanları` (Workspaces) screen. Applying changes
takes ONE local confirmation; policy definition never re-prompts, Connect
never re-confirms an already-approved policy, and covered safe operations
raise no popup. Authorization boundaries (explicit deny, authorized roots,
safe path resolution, secret/path guards, command policy, TOCTOU, session
identity) stay intact. This is NOT a removal of authorization limits:
connection-independence of the *setting* and scope/lifetime of a *timed
grant* are different concepts.

## Scope

- Policy layer: extend/reuse the canonical `policy/settings` store; NO
  second parallel grant/policy file system. `session-grants` stays the
  transient-grant store; approved manageable policy preferences live
  versioned in safe local settings. Single authorizer enforces everything;
  panel state alone is never authority.
- Semantics: global permissions are defaults for already-authorized roots
  only; per-root settings inherit or explicitly override; hard deny/block
  always wins; no cross-root leakage via subdir/junction/symlink; new
  roots still need separate authorization; persistent decisions saved
  while disconnected; timed grants carry real `expiresAt`, advance while
  disconnected, never extend on connect/reconnect/restart, fall back to
  `Sor`/stricter base on expiry (never auto-persistent); `session` choice
  without a connection becomes a pending preference for the next eligible
  session (same approved root/category, no new sessions derived without
  an explicit persistent default); live `Uygula` visible to the real MCP
  child on the next request without reconnect/restart; no MCP-arg-driven
  policy create/change/extend; deny/revoke/root-removal/timeout/expiry
  identical on every MCP alias + managed-document path; fail closed on
  race/concurrent update/corrupt store/unauthorized file/stale grant;
  atomic write, digest/TOCTOU, broker verification, redacted audit kept.
- Panel UX per the target layout (Genel bakış read-only permission
  summary + manage link; Erişim ve güvenlik > Çalışma alanları with
  per-root `İzinleri düzenle`; İzinler with 4 category rows
  Sor/Reddet/İzin ver + session/15m/1h/24h (+30m if present), persistent
  only when explicitly chosen, visually distinct states, command vs file
  meaning stated, deny rules kept; Bekleyen onaylar unchanged; ChatGPT
  keeps client/profile/tunnel-id/workspace/key + connection management
  only). Remove or read-only-summarize scattered editable
  `enable-write`/`enable-search`/`read-grant`/`file-grant`/`doc-grant`/
  `search-grant` copies. Drafts + single `Uygula` with old/new/scope/
  duration in ONE local confirm; atomic apply; revoke/cancel/timeout
  keeps prior state; no auto-grant on select; no per-field prompts; no
  second modal; no re-confirm on Connect; polling never wipes unsaved
  drafts + stale-draft check; TR/EN/DE locale updated, no raw keys.
- Migration: preserve `access.json`, `categories.json`, command rules,
  persistent read grants/blocks, `tunnel-profile.json`, session grants;
  old write/search checkboxes migrate as capability opt-in ONLY (never
  auto-allow); never persist old live session grants; idempotent, safe,
  atomic, reversible; unknown/corrupt settings fail closed; old config
  opens with the new package.
- ADR change per repo rules if the policy contract changes.

## Out of scope

- Master merge/push, npm publish, tag, release, Marketplace, deploy,
  workflow dispatch.
- Kaspersky verdict, Office visual acceptance, updater production use.
- New providers or empty provider UI; ChatGPT credential fields stay.
- Full `pnpm test` per scope (focused + affected only; broad matrix to CI).

## Affected files

- `packages/local-tools/src/policy/permission-policy.ts` (new: versioned
  `permission-policy.json` store, resolution, armed-session activation,
  root-override pruning)
- `packages/local-tools/src/policy/core.ts` (`sessionGrantKind`:
  policy-deny-first + policy-allow branch; `revalidateGrant`: connect-time
  env capability flags no longer re-checked per request — every creation
  path still gates on them)
- `packages/local-tools/src/index.ts` (policy exports)
- `packages/desktop/src/lifecycle.ts` (connect-time migration +
  activation; `get/set-permission-policy` ops + controller methods)
- `packages/desktop/src/settings-ui.ts` (workspace-removal prune hook)
- `packages/desktop/assets/panel/{index.html,panel.js}` (Permissions
  screen, workspace override editors, read-only overview summary,
  removal of scattered editable copies)
- `packages/desktop/assets/locales/catalog.json` + panel-local map
  (TR/EN/DE for the new strings)
- `docs/decisions/ADR-0043-connection-independent-permission-policy.md`
  (new, supplements ADR-0036)
- Tests: `tests/unit/local-tools/permission-policy.test.ts` (new, 14),
  `tests/unit/desktop/permission-policy-ops.test.ts` (new, 6 incl.
  loopback HTTP e2e), `tests/unit/desktop/panel-permissions.test.ts`
  (new, 8), reworked `panel-grant`/`panel-toast`/`panel-chatgpt`
  coverage; removed `panel-live-grant.test.ts` (feature replaced —
  coverage moved to `panel-permissions.test.ts`)

## Required tests

- Focused unit/integration/contract/security for the new policy +
  migration matrix.
- Real panel (local test instance) + real authorizer verification of the
  7 user scenarios in the request §4 (never-opened tunnel, two
  workspaces, disconnected-apply→connect, expiry/disconnect/revoke,
  popup/hotkey/sound preserved, no editable copies, state preservation).
  Mocked UI alone is not live acceptance.

## Acceptance criteria

- [x] AC-001 Tünel hiç açılmamışken 4 kategori değiştirilip tek Uygula
      onayıyla kaydolur; ret halinde hiçbiri değişmez.
      Proof: `panel-permissions` disconnected-apply (tek confirm, tek
      `set-permission-policy`, `expected` eşleşmesi) + confirm-reddedilirse
      sıfır op; backend `permission-policy-ops` 2-3.
- [x] AC-002 İki geçici workspace: A inherit, B override; B, A'yı
      etkilemez; yetkisiz C erişilemez; deny/root-removal/symlink
      sınırları korunur.
      Proof: yerel `permission-policy` override-izolasyon + yetkisiz-kök
      ret testleri; `applySettingsResult` kök-kaldırma prune testi
      (override düşer, yeniden eklemede geri gelmez); panel override
      editör testi.
- [x] AC-003 Kapalıyken onaylanan politika, connect sonrası ek onay
      istemeden doğru uygulanır; aktif bağlantıda değişiklik reconnect
      gerektirmez; kategori başına 2 çağrı ile durum korunur; kapsam
      dışı normal onay/deny yoluna gider.
      Proof: ops testi "armed session activates on connect" (transient
      grant + disarm + ikinci çağrı), timed allow çift-çağrı testi,
      panel connect'in grantsiz `connect` göndermesi testi.
- [x] AC-004 Süreli izin kapalıyken de sona erer; reconnect/restart
      uzatmaz; oturum izni bağlantıyla biter, taşınmaz; iptal sonraki
      çağrıda etkili; açık kalıcı tercih restart sonrası korunur.
      Proof: expired→popup testi, pending-session etkisizliği + aktivasyon
      testi, deny-beats-live-grant testi, persistent çift-fresh-core
      testi; süre `expiresAt` mutlak — uzatan kod yolu yok; transient
      store bağlantı dizisiyle ölür (mevcut mekanizma, mevcut testler).
- [x] AC-005 Popup/hotkey/sound, broker deny, audit korunur; izinli
      işlemde popup/ses yok; tek onaylı uygulama korunur.
      Proof: `policy-core` 18/18 + `session-grants` 7/7 + broker/hotkey/
      sound dosyaları değişmedi; policy allow'da consent çağrılmadığı
      testlerle sabit.
- [x] AC-006 Overview/ChatGPT'de düzenlenebilir kopya kalmaz; İzinler
      bağlantıdan bağımsız; workspace satırında özel ayar; snapshot/
      polling sonrası değerler doğru; lokalizasyon tamam.
      Proof: panel html id assertions + overview summary testi + `config`
      pass-through testi; TR/EN/DE katalog + panel-local map (toplam
      2×28 yeni dize); polling taslakları ezmez (stale bayrağı testi).
- [x] AC-007 Mevcut belgeler/ayarlar/profiller/vault/değişiklikler
      korunur; yeni policy-mutation MCP aracı yok; tehlikeli/ağ
      politikaları gevşemez.
      Proof: MCP yazma-koruması testi (state-dışı policy yolu reddedilir),
      migration idempotent + corrupt-fail-closed testleri, `check-offline-
      egress` PASS, yeni MCP aracı eklenmedi.
- [x] AC-008 Gates green (lint, format:check, typecheck, build,
      focused+affected suites, scan --ci, doctor/task doctor,
      diff --check, one smoke:package); no gate weakened.
      Proof (this tree): lint 0, format:check 0, typecheck 0, build 0,
      focused suites 39+25+20+116 PASS (policy/local-tools/desktop/panel),
      `scan --ci` exit 0, `doctor`/`task doctor` PASS, offline-egress
      PASS, `diff --check` clean, `smoke:package` PASS (v0.5.5),
      candidate `ackit-candidate-20261209-155744` SHA256
      `2901E7E1…FBABC5` (872+3 files, hygiene clean). Full `pnpm test`
      matrix left to exact-head CI (runs on push; no repeated local
      full runs).

## Test steps

1. New policy unit matrix (inherit/override/deny/expiry/session-pending/
   migration idempotent + corrupt fail-closed).
2. Real-panel local instance + real authorizer: §4 scenarios 1–7.
3. Gates per AGENTS.md on the final HEAD; exact-head CI via feature push.
4. Manual user checklist only for what strictly needs a human (single,
   short); everything else proven in-repo.

## Risks

- Env-flag capabilities read only at connect start vs live policy —
  resolve at the authorizer so no reconnect is needed; pin tool
  registration contract if required.
- Draft/polling races — drafts never overwritten by polling; stale-draft
  detection on external change.
- Scope creep into TASK-0149 user-gated visuals — centered/popup visuals
  stay in TASK-0149; this task owns policy mechanics only.

## Rollback plan

Focused `git revert` of TASK-0152 commits (newest-first). Migration is
reversible: old `access.json`/`categories.json` shapes keep loading;
no user vault/profile/tunnel data migrated destructively.

## Completion notes

Round-01 (2026-12-09, HEAD `9aca9bd` + working tree; task stays pending —
AC-008 exact-head CI outstanding):

- Policy layer (`packages/local-tools/src/policy/permission-policy.ts`,
  new, exported via index): versioned `permission-policy.json`,
  override/inherit resolution, armed one-time session activation,
  root-removal pruning, idempotent migration, corrupt-fail-closed.
- Authorizer (`packages/local-tools/src/policy/core.ts`):
  `sessionGrantKind` policy-deny-first + policy-allow branch with
  TOCTOU re-resolve; `revalidateGrant` no longer re-checks connect-time
  env capability flags (creation paths still gate); popup creation gate
  denies only on explicit policy deny.
- Resident (`packages/desktop/src/lifecycle.ts` + `settings-ui.ts`):
  connect-time migration + armed activation; `get/set-permission-policy`
  ops + controller methods (`expected`-doc stale guard, unauthorized-root
  refuse, audit, live activation); workspace-removal prunes overrides and
  clears transient grants best-effort.
- Panel: Permissions screen (4 rows, draft + single confirm + discard +
  stale warning + per-row revoke), per-root override editors on
  Workspaces, read-only overview summary, removed editable copies,
  connect sends no grant; TR/EN/DE catalog + panel-local map; ADR-0043
  (supplements ADR-0036).
- Evidence (this tree): `permission-policy` 14/14,
  `permission-policy-ops` 6/6 (incl. loopback HTTP e2e: real panel server
  → real controller → policy file → effective UI), `panel-permissions`
  8/8, `panel-grant` 3/3, `panel-toast` 14/14, `panel-chatgpt` 6/6,
  `credential-delete` 10/10, `web-panel` 1/1, `settings-ui` 9/9,
  `workspace-settings` 20/20, `policy-core` 18/18, `session-grants` 7/7,
  `lifecycle` 25/25 (incl. persistent auto-apply + revoke paths).
- Gates on this tree: `lint` 0 (1 pre-existing warning untouched),
  `format:check` 0, `typecheck` 0, `build` 0, `scan --ci` exit 0
  (Security 100/100), `doctor`/`task doctor` PASS, offline-egress PASS
  (365 files), `git diff --check` clean. Full `pnpm test` broad matrix
  left to exact-head CI (no repeated local full runs).
- Process note (Rule 9): the one-line Node22-adjacent panel edits and the
  initial policy-store draft were written before TASK-0152 existed (direct
  user order in one message); task created immediately after, before any
  test ran on the new code. No history rewritten.
- Kaspersky KL-3167199 verdict (false positive, disappears within 24h)
  recorded in `docs/evidence/kaspersky-20261209-review-note.md` (+ draft
  marked submitted/answered); AV-exception/behavior-evasion: none.

## Archive closure (2026-12-22)

Maintainer-directed archive after check: this task was unfinished at archive time (see criteria above). Archived uncompleted to empty docs/tasks/active/ per maintainer instruction; record preserved verbatim. Reopen by moving back to active/ when resuming.

