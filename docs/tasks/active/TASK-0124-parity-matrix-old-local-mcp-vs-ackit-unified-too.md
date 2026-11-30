---
id: "TASK-0124"
title: "Parity matrix old Local MCP vs ACKit unified toolkit"
status: pending
schemaVersion: 2
dependencies: []
createdAt: "2026-11-30"
completedAt: null
---

## Purpose

Eski `chatgpt-local-mcp` (salt okunur referans, rev `c399fd3`) silinmeden once tum islevsel kapsamin kaybolmamasi icin canonical parity matrisini olustur ve hedef repo kurallarina uygun kalici dosyada tut. Matris her satirda source feature, referans kaynak/commit, hedef karsiligi, eksik/degisik davranis, gorev, test/evidence ve `implemented+verified` / `missing` / `partial` / `blocked` / `not applicable (gerekceli)` sonucunu tasir. Bu gorev arastirma + dokuman uretimidir; eski kodu calistirmaz, secret/state kopyalamaz.

## Scope

- Eski kaynak statik incelemesini tamamla: UI ekranlari/sekmeler/menuler/butonlar/ayarlar/varsayilar/hata-bildirim; MCP tool isimleri + input/output semalari + davranis + izin politikasi + compatibility; Secure MCP Tunnel kurulum/endpoint/transport/session/auth/reconnect/tools-refresh/start-stop-restart/status/disconnect/hata; calisma dizini/roots/dosya erisim/komut token-kategori politikalari/native onay/cache-revocation/audit/locale/theme/audio/tray/shortcut/update/login-startup/setup-uninstall; runtime/build/package/platform/lisans/NOTICE/ucuncu taraf koken.
- Hedef karsiligi her satirda dosya/test/ADR referansiyla esle: `packages/desktop`, `packages/local-tools`, `docs/decisions/ADR-0036`, locale catalog, tray scriptleri, native helpers.
- Cikti: `docs/evidence/TASK-0124-parity-matrix.md` (canonical, redacted, makine yolu/secret yok). Her satir durum etiketli; `not applicable` yalniz telemetri/araci sunucu/provider lock-in gibi ozellikle istenmeyenler icin gerekceli.
- ADR-0036 exclusion listesini aynen kopyalayip kapsami daraltma; onceki ADR dislamalarini gerekcesiz tekrarlama.

## Out of scope

- No product code change, no native rebuild, no tunnel implementation (TASK-0125), no migration tooling (TASK-0126), no live connector test.
- No push, merge, tag, release, publish, deployment, history rewrite, workflow dispatch, remote deletion, token revocation.
- No eski `.git`/history/node_modules/build artifact/private config/credential/machine path/kullanici logu/ham state tasiyarak vendorlama; MIT attribution korunur.
- No telemetri/araci sunucu/provider lock-in tasima.

## Dependencies

- None. (Gerekce Round-39: statik envanter/matris isi TASK-0120'nin kullanici/CI-gated kabulune teknik olarak bagli degil; hedef taraf tree'deki gercek davranisa gore yazildi. Eski bag kaldirildi; final kabul TASK-0114'te.)

## Affected files / expected areas

- `docs/evidence/TASK-0124-parity-matrix.md` (yeni, canonical matris)
- `docs/tasks/active/TASK-0124*.md` (bu plan + ilerleme/evidence notlari)
- Gerekirse `docs/decisions/ADR-0038*` referansi (tunnel kapsami karari; icerik TASK-0125 ile koordine)
- Kaynak referanslar (salt okunur, degisiklik yok): `O:\projeler\chatgpt-local-mcp` `control/*`, `mcp/src/**/*` (rev `c399fd3`); hedef: `packages/desktop/src/*`, `packages/desktop/native/*`, `packages/local-tools/src/**/*`, `docs/decisions/ADR-0036*`

## Acceptance criteria

- [ ] AC-001 Kapsam: yukaridaki 5 envanter basliginin tamami matriste satir olarak var; her satirda referans dosya yolu + commit revizyonu yaziyor.
- [ ] AC-002 Durustluk: her satir `implemented+verified` / `missing` / `partial` / `blocked` / `not applicable (gerekce)` etiketli; tunnel/canli baglanti satirlari gercek kanit olmadan `implemented+verified` degil.
- [ ] AC-003 Hedef eslesme: her satirda hedef dosya/test/ADR karsiligi veya `yok` acikca yaziyor; tool sayisi karsilastirmasi degil isim+sema+davranis karsilastirmasi var.
- [ ] AC-004 Hijyen: matris ve gorev dosyalarinda secret, credential, ham state, makineye ozel mutlak yol, gereksiz PII yok; MIT attribution/NOTICE kayitlari korunmus.
- [ ] AC-005 Gates: `task doctor` OK; `format:check`/`lint` ilgili dosyalarda temiz; `git diff --check` temiz.

## Test steps

1. Eski referans agac listesi + `control/manage.mjs` komutlari + `mcp/src/server.ts` + `tools/schemas.ts` + `policy/*` tool/filtre okumasi (calistirmadan).
2. Hedef `packages/desktop` + `packages/local-tools` + ADR-0036 + catalog karsiligi her satirda dogrula.
3. Matris durum etiketlerini kanitla bagla: `implemented+verified` icin test/evidence yolu; `blocked` icin gercek dis engel adi.
4. `task doctor`, hijyen (`git diff --check`), redaksiyon taramasi (mutlak yol/secret deseni aramasi, deger gostermeden).

## Security considerations

- Eski secret/state dosyalari ham kopyalanmaz, degerleri evidence'a yazilmaz; yalniz alan isimleri listelenir.
- Redacted envanter; makine yolu yerine repo-relative yol kullanilir.

## Risks

- Eski repo yoksa kayip islev tahminle kapatilmaz; ilgili satir `blocked` olur ve bagimsiz satirlar ilerler.
- Matrisin sismesi (yuze yakin satir) → bolumlere ayir (UI, tools, tunnel, workspace/policy, runtime/packaging) ama tek canonical dosya korunur.

## Rollback plan

- Focused `git revert` of the TASK-0124 commit(s); disposable notlar silinir; TASK-0120 baglantisi degismez; master/remote refs untouched.

## Completion notes

(pending — matris dosya yolu, satir sayisi, durum dagilimi, gates cikti kodlari, HEAD ve redaksiyon notu buraya yazilacak.)

Dependencies: none (graph-fix Round-39).
