---
id: "TASK-0124"
title: "Parity matrix old Local MCP vs ACKit unified toolkit"
status: completed
schemaVersion: 2
dependencies: []
createdAt: "2026-11-30"
completedAt: 2026-11-30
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
- Kaynak referanslar (salt okunur, degisiklik yok): `<local-source-checkout>` `control/*`, `mcp/src/**/*` (rev `c399fd3`); hedef: `packages/desktop/src/*`, `packages/desktop/native/*`, `packages/local-tools/src/**/*`, `docs/decisions/ADR-0036*`

## Acceptance criteria

- [x] AC-001 Kapsam: 5 envanter basliginin tamami matriste (UI 7 + tools 3 + tunnel 7 + workspace/policy 9 + runtime 5 = 31 satir); her satirda referans dosya yolu var; tek incelenen rev `c399fd3` matris basliginda pinli (tum satirlar ayni checkout revinden).
- [x] AC-002 Durustluk: her satir etiketli; tunnel transport N-03 `missing`, canli connector N-06 `blocked`, webview widget/telemetri `not applicable (gerekceli)`; hicbir canli baglanti satiri `implemented+verified` degil.
- [x] AC-003 Hedef eslesme: her satirda hedef dosya/test/ADR karsiligi veya acik `None`/`not applicable` var (N-03 None, UI-06 no counterpart); tool karsilastirmasi isim+sema+davranis bazli (T-01/T-02 tool listeleri).
- [x] AC-004 Hijyen: case-sensitive tarama temiz (makine yolu/kullanici adi/secret/private key yok; ilk taramadaki `SK-0` eslesmeleri `task-0...` icindeki yanlis pozitif, buyuk/kucuk duyarsizdi). Gorev dosyasindaki somut checkout yolu `<local-source-checkout>` placeholder'a cevrildi (repo konvansiyonu); matriste surucu yolu yok. MIT attribution korunmus (THIRD-PARTY-NOTICES + kaynak yorumlari).
- [x] AC-005 Gates: `task doctor` OK; `git diff --check` temiz; `format:check`/`lint` bu gorev icin uygulanamaz (biome kapsami `src tests scripts schemas examples packages` — md dosyalari disinda; degisiklikler yalniz md).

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

Verified 2026-11-30, branch `feat/unified-local-toolkit`, HEAD `051682a` (code tree `packages/`+`src/`+`tests/` byte-identical to `83ffa89` per `git diff 83ffa89..HEAD --stat`, docs-only delta). Test steps 1-4 executed: eski agac + `control/manage.mjs` + `mcp/src/server.ts` + `tools/schemas.ts` + `policy/*` statik okundu (calistirilmadi); hedef karsilik `packages/desktop|local-tools` + ADR-0036 + catalog dogrulandi; `task doctor` OK; `git diff --check` temiz (exit 0); hijyen case-sensitive tarama temiz. Cikti: `docs/evidence/TASK-0124-parity-matrix.md` v1 — 31 satir (UI 7, T 3, N 7, W 9, R 5); dagilim: implemented+verified 6, partial 21, missing 1 (N-03 tunnel transport → TASK-0125), blocked 1 (N-06 live connector, user auth gerekli), not applicable 2 (UI-06 webview, N-07 telemetry/relay, gerekceli). Redaksiyon: secret/state degeri yok, yalniz alan isimleri; makine yolu yok. Rollback: focused revert (asagidaki commit).

Dependencies: none (graph-fix Round-39).
