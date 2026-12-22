---
id: "TASK-0126"
title: "Old Local MCP safe migration and retirement proof"
status: blocked
schemaVersion: 2
dependencies:
  - "TASK-0124"
createdAt: "2026-11-30"
completedAt: null
---

## Purpose

Kullanicinin eski local + GitHub repository'yi kendisi silebilmesi icin guvenli gecis ve silinebilirlik kanitini uret. Silme eylemi ajan tarafindan yapilmayacak. GO/NO-GO karari parity + bagimsiz artifact + canli connector + korunacak ayarlar + kalan runtime bagimliligi kanitlarina dayanacak; kanitlanmamis guvence verilmeyecek.

## Scope

1. Eski config/state semasi, runtime/install konumlari, kullanici ayarlari, startup/shortcut ve connector registration bagimliliklarinin salt okunur redacted envanteri (secret degerleri yok).
2. Izinler, root listesi, cwd, dil/tema, notification, shortcut ve diger ayarlar icin guvenli migration/import: dry-run, degisiklik onizlemesi, schema validation, duplicate handling, explicit deny korunmasi, atomic persist, rollback, idempotency. Izin genisleten islem ve credential yeniden baglama acik kullanici onayi gerektirir. Eski state'e yazma yok. Gercek kullanici ayarlari ajan tarafindan kendiliginden degistirilmez; disposable fixture ile dogrulanir.
3. Tek kurulum/packaged consumer testi: hedef checkout disinda ayri temp dizin + izole runtime/config ile artifact kurulumu; eski checkout ve eski remote erisilemez kabul edilen ortamda build/package/start, native UI, tools ve transport sozlesmesi dogrulanir. Eski gercek repo rename/delete ile test edilmez. Izole fixture'da eski yol hic bulunmaz; dependency cozunurlugu, package imports, scripts, executable resolution, git submodules, updater URL'leri, env fallback ve startup entries denetlenir. Eski remote yoklugu icin guvenli izole/mock network kosulu; gercek transport erisimini engelleyen testle canli baglanti testi karistirilmaz.
4. Eski operator kapaliyken yeni ACKit ile gercek connector kabulu (TASK-0125 ile koordine). Eski operator baslatilmaz. Calisan eski PID/port/kayitli install varsa ownership tespiti; izinsiz sonlandirma yok. Ayri urune ait startup/service/task/shortcut kalintilari guvenli envanterle listelenir; destructive uninstall adimlari bu gorevde otomatik yurutulmez.
5. README/kurulum/upgrade/migration/connector docs, examples, troubleshooting, lisans/NOTICE, package metadata ve artifact icerigi tek urun akisini anlatir. Eski repo URL/path'leri yalniz tarihsel/lisans/migration baglaminda kalabilir; runtime bagimlilik olamaz. Yeni urun adi/path'leri provider-neutral kalir.
6. Privacy audit: mevcut tracked files ve ulasilabilir Git gecmisi makineye ozel mutlak path, kullanici adi, secret ve private state acisindan guvenli bicimde taranir (TASK-0121 kurallari). Secret bulunursa erisim/rotasyon ihtiyaci bildirilir, ham deger gosterilmez. Force push/rebase/history rewrite/tag movement/remote deletion yok.

## Out of scope

- No eski repository silme, uzak repo silme, token iptal, gecmis yeniden yazma (bu prompt yetki VERMEZ).
- No push, merge, tag, release, publish, deployment, workflow dispatch (ayri acik yetki gerekir).
- No gercek kullanici ayarlarina yazma; no eski state'e yazma; no izinsiz surec sonlandirma.
- Kanitlanmamis `silebilirsin` beyanı yok.

## Dependencies

- "TASK-0124" (parity matrisi; neyin tasinacagi buradan okunur).
- Canli connector kabulu icin "TASK-0125" ile koordinasyon (baglanti saglanmadan GO yok).

## Affected files / expected areas

- Migration/import araclari + docs (yeni dosyalar; mevcut store'lar atomic/validated kalir)
- `docs/evidence/TASK-0126*` (dry-run onizlemeleri, izole consumer kanitlari, migration checklist, GO/NO-GO raporu; redacted)
- README/kurulum/upgrade/migration/connector docs + package metadata (tek urun akisi)
- Privacy tarama raporlari (deger ifsa etmeden; TASK-0121 ile tutarli)

## Acceptance criteria

- [ ] AC-001 Envanter: eski config/state semasi + konumlar + startup/shortcut/registration bagimliliklari redacted listede; secret degeri yok.
- [ ] AC-002 Migration: dry-run + onizleme + validation + duplicate handling + deny korunmasi + atomic persist + rollback + idempotency fixture'larda green; izin genisletme ve credential rebinding acik onayli.
- [ ] AC-003 Bagimsizlik: izole packed consumer eski checkout/remote yokken kurulum + build/package/start + native UI + tools/transport sozlesmesini geciyor; static dependency scan eski URL/path sızıntısı gostermiyor.
- [ ] AC-004 Canli kabul: eski operator STOPPED iken yeni ACKit connector ChatGPT'de version + authorized git status + harmless fixture read + bir denied/native-ask islemi kanitli (mock degil gercek oturum; kullanici-gated tek test turu).
- [ ] AC-005 GO/NO-GO: A01-A16 kapsayan kanitlarla ayri GO/NO-GO; eksik kriter varsa NO-GO + eksik yaziyor; kullanici eski projeyi silmekte kararli olsa bile kanitlanmamis guvence yok.
- [ ] AC-006 Gates: focused + full suite, smokes, hygiene/egress, doctor/task-doctor/scan --ci, `git diff --check`; exact-head CI gercekten calismadiysa `CI PASS` yazilmaz.

## Test steps

1. Salt okunur envanter + redaksiyon kontrolu.
2. Disposable fixture migration: valid/invalid/partial failure/restore/idempotency + dry-run diff.
3. Izole packed consumer: temp dizin, izole config, eski yol yok, eski remote erisilemez kosulu; build/package/start/status/stop + native `--validate` + broker round-trip.
4. Canli connector turu (kullanici-gated, tek birlestirilmis tur): tunnel baglan, endpoint/auth, gerekirse plugin reconnect/tools refresh, `ackit_version`, authorized `git status`, harmless read, explicit deny/ask, disconnect/reconnect. Eski MCP baslatma komutu verilmez.
5. Privacy/hygiene taramasi + GO/NO-GO raporu.

## Security considerations

- Secret/token/raw credential hicbir evidence/log/export'a yazilmaz; redacted tani logu; audit ile diagnostic ayri.
- Eski token'lar korce tasinmaz; migration izin genisletmesi acik onay ister; fail-closed korunur.

## Risks

- Eski ayarlar silindikten sonra geri alinamaz bilgiler → guvenli yerel backup secenegi acikca belirtilir.
- Kullanici eski projeyi silmekte kararli olsa bile kanit eksikse GO verilmez; NO-GO + eksik kriter yazilir.

## Rollback plan

- Focused `git revert` newest-first of TASK-0126 commits; disposable fixture dirs silinir; gercek kullanici ayarlari degismedigi icin geri alma gerekmez; TASK-0124/0125 baglantisi korunur; master/remote refs untouched.

## Completion notes

Round-06 migration engine (status active): `packages/desktop/src/migrate.ts` + `ackit-desktop migrate [--from DIR] [--apply] [--include-categories] [--allow-widen] [--rollback]` — read-only old source, redacted dry-run preview, additive deny-preserving import (workspaces/rules/tightening; categories + widening gated), legacy root candidate + reported non-equivalents, backup-first apply, newest-backup rollback, idempotent re-plan. No secrets, no old-dir writes, no user-state writes in tests (disposable fixtures). Evidence: `tests/unit/desktop/migrate.test.ts` 7/7, `cli-entry` 2/2, desktop `tsc` clean, biome clean; inventory at `docs/evidence/TASK-0126-inventory.md`. Round-07 AC-003 evidence: `pnpm run smoke:package` PASS (isolated tarball cynrath-agent-context-kit-0.5.5.tgz; version/help/config/doctor/scan/skills/task-gate/pack/policy + full MCP battery incl. tools, resources, prompts; no machine-path leak asserted), `smoke:cli` PASS, `smoke:action` PASS (0.5.5 external-consumer). The smoke gate caught a real defect first: `migrate.ts` TS2538 under the stricter root build config (fixed with explicit Decision fallbacks; full `pnpm build` green — scoped desktop tsc alone is not sufficient proof). Static leakage scan: no `chatgpt-local-mcp`/old-state references in runtime code except attribution comments and the intentional read-only migration source dir; no hardcoded old-checkout paths; autostart identity fully separate (ACKitDesktop/com.ackit.desktop). Open: AC-004 live connector call (user-gated), AC-005 GO/NO-GO (still NO-GO), AC-006 final gate.

(pending — envanter yolu, migration komutu/GUI akisi, izole consumer kaniti, canli kabul kaniti, GO/NO-GO ve gerekcesi, gates, HEAD buraya yazilacak.)

Dependencies: TASK-0124

2026-12-01: live user report demonstrates saved access rules, transport child exit 1 and ChatGPT probe 429. The corrective web/auth code is an implementation candidate; do not mark retirement GO until actual connector calls, native consent, packed artifact and old runtime independence pass. No old checkout or remote deletion performed.

Live connector acceptance slice at 657d1d1: version 0.5.5, authorized git status, directory listing, harmless text read successful; traversal rejected. Legacy mkdir/write names missing, so fixture writes remain blocked. User authorizes test fixtures under examples and corrective feature-branch development. Add only fictional disposable fixtures through gated API after explicit user opt-in, not via a different command to bypass file policy. Reconnect and native approve/deny, write/search/process and old-runtime independence still required. No completion claim or old repo deletion.

### Live approval and document correction — 2026-12-01

Live at 058d398: connected version 0.5.5, flat example text creation, digest conflict rejection, Turkish text read, edit, literal search, process start/output/list and unauthorized traversal verified. Move/read follow-up returned APPROVAL_DENIED, not a successful move. User asks document coverage (PDF, DOCX, XLSX, PPTX). Existing typed document implementation supports PDF/DOCX/XLSX; old connector compatibility routes still incomplete. Restore safe create/read/edit subset by delegating to existing gated implementations and add real SDK regression; explicitly reject unsupported modes and formats (including PPTX until reviewed implementation). No arbitrary commands or loosened protected-write rules. Preserve user test file and verify final state; retirement remains NO-GO.

Document probe at 058d398: legacy write_pdf not registered; legacy DOCX/XLSX writes rejected INVALID_ARGUMENT, PPTX rejected POLICY_DENIED. New compatibility candidate delegates PDF/DOCX/XLSX reads and writes and plain-text DOCX edits to existing gated handlers. SDK round-trip regression authored but not executed here. PPTX is still unsupported; no claim of full parity or retirement readiness. Local fictional text fixture remains untracked and must not be removed by an update.

2026-12-02: status active -> blocked (awaiting user-gated live connector acceptance AC-004 + GO/NO-GO AC-005; implementation work complete, no user-state mutation). Single-active slot freed for TASK-0135 Phase 1 per goal instruction; retirement stays NO-GO, old repo untouched.

### Single live acceptance tour (user-gated, one short pass — no repeats)

Prerequisite (only if no managed runtime is installed yet; otherwise skip
and use the panel): from a clean shell, run the single bootstrap command
the panel shows for a source checkout (explicit `--from` install; never
touches the active Git working tree). Then, in order:

1. Open the desktop panel (tray → Settings); confirm version `0.5.5` +
   running commit shown, and the resident reports ready (green).
2. Connect the tunnel explicitly; in ChatGPT run `ackit_version` (expect
   `0.5.5`) and one authorized harmless read (expect success), then one
   traversal outside the authorized root (expect fail-closed refusal).
3. Trigger one approval: confirm exactly one native popup + one chime;
   approve with `Ctrl+Alt+Enter` (must act as `once` only).
4. In panel Permissions, grant one timed read (e.g. 1 hour) to the fixture
   root; confirm no re-prompt inside scope; revoke it and confirm the next
   call re-prompts (or fails closed when the session ends).
5. Play the approval chime preview once (single sound, no overlap).
6. Create/read/edit one small PPTX through the managed tool (expect typed
   success); confirm an unsupported rich edit is refused explicitly.
7. Updates card: `Check for updates` (expect honest NO-GO while no
   `v0.5.5` platform artifact is published — never a silent fallback);
   do NOT run a live update/rollback in this tour (covered by isolated
   A→B→A + failed-B evidence); confirm `Roll back` availability reflects
   the owned previous-good slot only.
8. Disconnect the tunnel; confirm session grants stop working (re-prompt
   or fail-closed) and no state was written to the live user profile
   outside the isolated test state.

Stop after one pass and report any deviation verbatim; do not retry, do not
delete the old `chatgpt-local-mcp` checkout on the basis of this tour
(deletion needs a separate explicit authorization + GO).

## Archive closure (2026-12-22)

Maintainer-directed archive after check: this task was unfinished at archive time (see criteria above). Archived uncompleted to empty docs/tasks/active/ per maintainer instruction; record preserved verbatim. Reopen by moving back to active/ when resuming.

