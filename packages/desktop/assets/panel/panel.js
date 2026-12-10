// Local management client. All requests are same-origin; never persist provider credentials.
const $ = (id) => document.getElementById(id);
const all = (selector) => Array.from(document.querySelectorAll(selector));
let state;
let page = "settings";
let session = "";
let busy = false;
let productChannelDraft = null;
let productBranchList = [];
let currentProductBranch = "";
let branchListLoaded = false;
let branchListLoading = false;
let branchListRemoteFailed = false;
let branchOptionsKey = "";
const extra = {
  "Çalışma dizini yetkili proje köklerinden birinin içinde olmalı": [
    "The working directory must be inside an authorized project root",
    "Das Arbeitsverzeichnis muss innerhalb eines autorisierten Projektordners liegen",
  ],
  "Tünel işlemi": ["Tunnel process", "Tunnelprozess"],
  "Yerel işlem hazır": ["Local process ready", "Lokaler Prozess bereit"],
  Başlatılıyor: ["Starting", "Wird gestartet"],
  "Yerel kaynak kodu": ["Local source checkout", "Lokaler Quellcode"],
  "Yerel Git güncel": ["Local Git is current", "Lokales Git ist aktuell"],
  "Yerel commit": ["Local commit", "Lokaler Commit"],
  "Kaynak kod kurulumu": ["Source checkout", "Quellcode-Installation"],
  "Yönetilen kurulum": ["Managed installation", "Verwaltete Installation"],
  "Kurulum türü bilinmiyor": ["Installation type unknown", "Installationstyp unbekannt"],
  "Okuma izni etkin, bitiş": ["Read grant active until", "Lesefreigabe aktiv bis"],
  "Etkin, bitiş": ["Active until", "Aktiv bis"],
  "Oturum boyunca etkin": ["Session grant active", "Sitzungsfreigabe aktiv"],
  "Okuma izni süresi": ["Read grant duration", "Dauer der Lesefreigabe"],
  Arama: ["Search", "Suche"],
  "Tüm oturum izinlerini iptal et": [
    "Revoke all session grants",
    "Alle Sitzungsfreigaben widerrufen",
  ],
  İptal: ["Revoke", "Widerrufen"],
  "Dosya yazma izni süresi": ["File write grant duration", "Dauer der Dateischreibfreigabe"],
  "Belge yazma izni süresi": ["Document write grant duration", "Dauer der Dokumentschreibfreigabe"],
  "Arama izni süresi": ["Search grant duration", "Dauer der Suchfreigabe"],
  "Canlı izinleri uygula": ["Apply live grants", "Live-Freigaben anwenden"],
  "Bağlantı açıkken süre seçimi taslaktır; Uygula ile etkinleşir, İptal ile kalkar.": [
    "While connected, a duration choice is a draft; Apply activates it, Revoke clears it.",
    "Bei bestehender Verbindung ist die Dauerauswahl ein Entwurf; Anwenden aktiviert, Widerrufen löscht sie.",
  ],
  "Seçilen kategoride canlı izni seçilen süre boyunca veriyor musunuz?": [
    "Grant the live permission for the selected category for the selected duration?",
    "Live-Berechtigung für die gewählte Kategorie für die gewählte Dauer erteilen?",
  ],
  "Canlı izin güncellendi": ["Live grants updated", "Live-Freigaben aktualisiert"],
  Taslak: ["Draft", "Entwurf"],
  "Bağlı değil: canlı izin yok": [
    "Not connected: no live grants",
    "Nicht verbunden: keine Live-Freigaben",
  ],
  "30 dakika": ["30 minutes", "30 Minuten"],
  "İptal etmek için bağlantıyı kesin": [
    "Disconnect to revoke",
    "Zum Widerrufen Verbindung trennen",
  ],
  "Kesin zaman bilinmiyor": ["Exact time unknown", "Genaue Zeit unbekannt"],
  "Bu oturumda okuma ve listelemeyi 30 dakika otomatik onayla": [
    "Auto-approve reads and directory listings for 30 minutes in this session",
    "Lesen und Verzeichnislisten in dieser Sitzung 30 Minuten automatisch erlauben",
  ],
  "Yalnızca seçilen proje kökü. Yazma, arama ve komut izinleri değişmez.": [
    "Selected workspace only. Write, search and command permissions do not change.",
    "Nur der ausgewählte Projektordner. Schreib-, Such- und Befehlsrechte bleiben unverändert.",
  ],
  "Seçilen proje kökündeki izinli dosya içerikleri bağlı MCP istemcisine onay penceresi olmadan iletilebilir. Bu izni 30 dakika için veriyor musunuz?":
    [
      "Allowed file contents in the selected workspace may be sent to the connected MCP client without a prompt. Grant this permission for 30 minutes?",
      "Erlaubte Dateiinhalte im ausgewählten Projektordner können ohne Rückfrage an den verbundenen MCP-Client übertragen werden. Diese Berechtigung für 30 Minuten erteilen?",
    ],
  "Seçilen proje kökündeki izinli dosya içerikleri bağlı MCP istemcisine onay penceresi olmadan iletilebilir. Seçilen süre boyunca bu izni veriyor musunuz?":
    [
      "Allowed file contents in the selected workspace may be sent to the connected MCP client without a prompt. Grant this permission for the selected duration?",
      "Erlaubte Dateiinhalte im ausgewählten Projektordner können ohne Rückfrage an den verbundenen MCP-Client übertragen werden. Diese Berechtigung für die ausgewählte Dauer erteilen?",
    ],
  "Erişim ve güvenlik": ["Access and security", "Zugriff und Sicherheit"],
  İzleme: ["Monitoring", "Überwachung"],
  "Menüyü daralt": ["Collapse menu", "Menü einklappen"],
  "Menüyü genişlet": ["Expand menu", "Menü ausklappen"],
  Zaman: ["Time", "Zeit"],
  Seviye: ["Severity", "Schweregrad"],
  "Hata ayıklama": ["Debug", "Debug"],
  Bilgi: ["Info", "Info"],
  Uyarı: ["Warning", "Warnung"],
  Hata: ["Error", "Fehler"],
  "Yerel işlem": ["Resident", "Lokaler Prozess"],
  Masaüstü: ["Desktop", "Desktop"],
  Güncelleyici: ["Updater", "Updater"],
  "Yerel pencere": ["Native", "Natives Fenster"],
  MCP: ["MCP", "MCP"],
  "Onay aracısı": ["Approval broker", "Freigabevermittler"],
  Başlatıldı: ["Opened", "Geöffnet"],
  "Onay istendi": ["Requested", "Angefordert"],
  "Karar verildi": ["Decided", "Entschieden"],
  "İptal edildi": ["Canceled", "Abgebrochen"],
  Kapatıldı: ["Closed", "Geschlossen"],
  "Belge yazma": ["Document write", "Dokument schreiben"],
  "Dosya yazma": ["Write file", "Datei schreiben"],
  "Dosya okuma": ["Read file", "Datei lesen"],
  "Dosya taşıma": ["Move file", "Datei verschieben"],
  "Oturum işlemi": ["Session operation", "Sitzungsvorgang"],
  "Oturumları listele": ["List sessions", "Sitzungen auflisten"],
  "Bir kez izin verildi": ["Allowed once", "Einmal erlaubt"],
  Reddedildi: ["Denied", "Abgelehnt"],
  "Uyarı ve hata bildirim sesi": ["Warning and error sound", "Warn- und Fehlerton"],
  Kararlı: ["Stable", "Stabil"],
  Önizleme: ["Preview", "Vorschau"],
  Geliştirme: ["Development", "Entwicklung"],
  "Kanalı kaydet": ["Save channel", "Kanal speichern"],
  "Dal seçin": ["Select a branch", "Zweig auswählen"],
  "Dalları yenile": ["Refresh branches", "Zweige aktualisieren"],
  "Mevcut dal": ["Current branch", "Aktueller Zweig"],
  "Dallar yükleniyor": ["Loading branches", "Zweige werden geladen"],
  "Uzak dallar alınamadı; yerel liste gösteriliyor": [
    "Remote branches unavailable; showing local list",
    "Entfernte Zweige nicht verfügbar; lokale Liste wird angezeigt",
  ],
  "Dal bulunamadı": ["No branches found", "Keine Zweige gefunden"],
  "Güncelleme uygulanmadı": ["Update not applied", "Update nicht angewendet"],
  "Güncelleme kontrolü tamamlandı": ["Update check completed", "Updateprüfung abgeschlossen"],
  "Güncelleme kontrolü engellendi": ["Update check blocked", "Updateprüfung blockiert"],
  "Geliştirme dalı seçin": ["Select the development branch", "Entwicklungszweig auswählen"],
  "Geliştirme güncellemesi için CI başarılı olmalı": [
    "Development updates require passing CI",
    "Entwicklungsupdates erfordern erfolgreiche CI",
  ],
  "Geliştirme sürümünü uygulamak için paketleme ve yeniden başlatma doğrulanmalı": [
    "Development activation requires verified packaging and restart",
    "Entwicklungsaktivierung erfordert geprüfte Paketierung und Neustart",
  ],
  Güncel: ["Current", "Aktuell"],
  "Uzak commit": ["Remote commit", "Entfernter Commit"],
  "CI başarılı": ["CI passed", "CI erfolgreich"],
  "CI başarısız": ["CI failed", "CI fehlgeschlagen"],
  "CI bekliyor": ["CI pending", "CI ausstehend"],
  "CI sonucu bulunamadı": ["CI result unavailable", "CI-Ergebnis nicht verfügbar"],
  "CI sorgu sınırına ulaşıldı": ["CI query rate limited", "CI-Abfragelimit erreicht"],
  "Dal kontrol edildi; CI henüz başarılı değil": [
    "Branch checked; CI has not passed",
    "Zweig geprüft; CI noch nicht erfolgreich",
  ],
  "Dal kontrol edildi": ["Branch checked", "Zweig geprüft"],
  "Geliştirme dalı bulunamadı": [
    "Development branch not found",
    "Entwicklungszweig nicht gefunden",
  ],
  "Uygun kararlı sürüm paketi bulunamadı": [
    "No compatible stable release artifact",
    "Kein passendes stabiles Release-Artefakt",
  ],
  "Uygun önizleme paketi bulunamadı": [
    "No compatible preview artifact",
    "Kein passendes Vorschau-Artefakt",
  ],
  "Güncelleme kaynağına erişilemiyor": [
    "Update source unavailable",
    "Updatequelle nicht erreichbar",
  ],
  "Güncelleme sonucu için kayıtları inceleyin": [
    "Review the logs for update details",
    "Update-Details in den Protokollen prüfen",
  ],
  "Yerel yönetim": ["Local control", "Lokale Verwaltung"],
  "Genel bakış": ["Overview", "Übersicht"],
  "Yalnızca yerel erişim": ["Local access only", "Nur lokaler Zugriff"],
  Tünel: ["Tunnel", "Tunnel"],
  "Dosya yazma ve düzenleme (yerel onay gerekli)": [
    "File writes and edits (local approval required)",
    "Dateiänderungen (lokale Bestätigung erforderlich)",
  ],
  "Dosya ve içerik araması (yerel onay gerekli)": [
    "File and content search (local approval required)",
    "Datei- und Inhaltssuche (lokale Bestätigung erforderlich)",
  ],
  "Süreç çalışıyor": ["Process running", "Prozess läuft"],
  "Süreç çalışıyor, canlı bağlantı demek değildir.": [
    "Process running does not mean live-connected.",
    "Laufender Prozess bedeutet keine Live-Verbindung.",
  ],
  "Yerel broker işlemi": ["Local broker process", "Lokaler Broker-Prozess"],
  "Tünel bağlantısı": ["Tunnel connection", "Tunnelverbindung"],
  "Yerel broker sürecini başlatın veya durdurun. Süreç durumu canlı bağlantı demek değildir.": [
    "Start or stop the local broker process. Process state is not a live-connection claim.",
    "Lokalen Broker-Prozess starten oder stoppen. Der Prozessstatus ist keine Live-Verbindungsaussage.",
  ],
  "Broker sürecini başlat": ["Start broker process", "Broker-Prozess starten"],
  "Broker sürecini durdur": ["Stop broker process", "Broker-Prozess stoppen"],
  Bakım: ["Maintenance", "Wartung"],
  "Yeniden başlatma ve çıkış ikincil bakım işlemleridir. Tünel bağlantısını kesmek broker sürecini durdurmaz.":
    [
      "Restart and quit are secondary maintenance actions. Disconnecting the tunnel does not stop the broker process.",
      "Neustart und Beenden sind sekundäre Wartungsaktionen. Das Trennen des Tunnels stoppt den Broker-Prozess nicht.",
    ],
  Kapat: ["Close", "Schließen"],
  "Kayıtları görüntüle": ["View logs", "Protokolle ansehen"],
  Bağlanıyor: ["Connecting", "Verbinden"],
  Kapalı: ["Stopped", "Gestoppt"],
  Hazır: ["Ready", "Bereit"],
  "Yerel işlem başarısız": ["Local operation failed", "Lokaler Vorgang fehlgeschlagen"],
  "Ayarlar kaydedildi.": ["Settings saved.", "Einstellungen gespeichert."],
  "Süreç durumu, canlı MCP doğrulaması değildir.": [
    "Process state is not live MCP verification.",
    "Prozessstatus ist kein Live-MCP-Nachweis.",
  ],
  "Onaylar yerel güvenlik penceresinde verilir.": [
    "Approve in the native security window.",
    "Im nativen Sicherheitsfenster genehmigen.",
  ],
  "Yerel işlem yönetimi": ["Manage the local broker", "Lokalen Broker verwalten"],
  "Bağlantı yalnızca açık onay ile başlatılır.": [
    "Connection is explicitly opt-in.",
    "Verbindung nur nach ausdrücklicher Bestätigung.",
  ],
  Profil: ["Profile", "Profil"],
  "Çalışma dizini": ["Working directory", "Arbeitsverzeichnis"],
  Gözat: ["Browse", "Durchsuchen"],
  "Bağlantı anahtarı": ["Runtime credential", "Verbindungsschlüssel"],
  "Anahtarı Windows güvenli kasasında sakla": [
    "Remember in the Windows encrypted vault",
    "Im Windows-Tresor speichern",
  ],
  "Kayıtlı anahtarı sil": ["Forget saved credential", "Gespeicherten Schlüssel löschen"],
  "Yetkili proje kökleri": ["Authorized workspaces", "Freigegebene Arbeitsbereiche"],
  "Yeni dizinler açık onaydan sonra kaydedilir.": [
    "New roots require explicit authorization.",
    "Neue Ordner ausdrücklich freigeben.",
  ],
  "Başlangıç dizini": ["Start directory", "Startverzeichnis"],
  "İlk dizin başlangıç dizinidir.": [
    "The first directory is the start directory.",
    "Das erste Verzeichnis ist das Startverzeichnis.",
  ],
  "Yukarı taşı": ["Move up", "Nach oben"],
  "Aşağı taşı": ["Move down", "Nach unten"],
  "Henüz yetkili çalışma dizini yok; bağlanmak için önce ekleyin.": [
    "No authorized workspaces yet; add one before connecting.",
    "Noch keine freigegebenen Arbeitsbereiche; vor dem Verbinden hinzufügen.",
  ],
  "Etkin bağlantı kesilecek.": [
    "The active connection will disconnect.",
    "Die aktive Verbindung wird getrennt.",
  ],
  "İlk dizin geçersiz; bağlanmadan önce listeyi düzeltin.": [
    "The first directory is invalid; fix the list before connecting.",
    "Das erste Verzeichnis ist ungültig; vor dem Verbinden korrigieren.",
  ],
  "Önceki seçimler": ["Recent choices", "Letzte Auswahl"],
  "Erişim politikası": ["Access policy", "Zugriffsrichtlinie"],
  "Eşleşmeyen komutlar": ["Unmatched commands", "Nicht erfasste Befehle"],
  "Harici dizinler için onay": [
    "Require approval for external directories",
    "Externe Ordner bestätigen",
  ],
  "Kategori izinleri": ["Category permissions", "Kategorieberechtigungen"],
  "Komut kuralları": ["Command rules", "Befehlsregeln"],
  Görünüm: ["Appearance", "Darstellung"],
  Bildirimler: ["Notifications", "Benachrichtigungen"],
  "Onay sesi": ["Approval sound", "Bestätigungston"],
  "Varsayılan zil": ["Default chime", "Standardton"],
  "Yumuşak zil": ["Soft chime", "Sanfter Ton"],
  "Tek ton": ["Single tone", "Einzelton"],
  "Özel URL": ["Custom URL", "Eigene URL"],
  "Özel ses dosyası": ["Custom sound file", "Eigene Audiodatei"],
  "Ses dosyası URL": ["Sound file URL", "Audiodatei-URL"],
  "Sesi yükle": ["Import sound", "Ton importieren"],
  "Ses dosyası yükle": ["Upload sound file", "Audiodatei hochladen"],
  "Dosyayı yükle": ["Upload file", "Datei hochladen"],
  "Sesi önizle": ["Preview sound", "Ton abspielen"],
  Durdur: ["Stop", "Stopp"],
  "Önizleme kullanılamıyor": ["Preview unavailable", "Vorschau nicht verfügbar"],
  "Özel ses hazır değil": ["Custom sound unavailable", "Eigener Ton nicht verfügbar"],
  "Ses kapatıldı": ["Sound is off", "Ton ist aus"],
  "Dosya çok büyük (en fazla 2 MiB)": ["File too large (max 2 MiB)", "Datei zu groß (max. 2 MiB)"],
  "WAV/MP3, en fazla 2 MiB (sıkıştırılmış), 5 saniye / 512 KiB PCM. Yerelde saklanır.": [
    "WAV/MP3, max 2 MiB compressed, 5 seconds / 512 KiB PCM. Cached locally.",
    "WAV/MP3, max. 2 MiB komprimiert, 5 Sekunden / 512 KiB PCM. Lokal gespeichert.",
  ],
  "Başlangıç ve güncellemeler": ["Startup and updates", "Start und Updates"],
  "Güncellemeleri kontrol et": ["Check for updates", "Nach Updates suchen"],
  "Güncelle ve yeniden başlat": ["Update and restart", "Aktualisieren und neu starten"],
  "Önceki sürüme dön": ["Roll back", "Zurücksetzen"],
  Kanal: ["Channel", "Kanal"],
  "Geliştirme dalı": ["Development branch", "Entwicklungs-Branch"],
  "Kontrol aralığı": ["Check interval", "Prüfintervall"],
  "Otomatik yeniden başlat": ["Restart automatically", "Automatisch neu starten"],
  Aday: ["Candidate", "Kandidat"],
  "Son kontrol": ["Last check", "Letzte Prüfung"],
  Etkin: ["Active", "Aktiv"],
  Önceki: ["Previous", "Vorherig"],
  "Yerel hazırlık otomatik: açık (yalnızca yerel)": [
    "Local auto-prepare: on (local only)",
    "Lokale Auto-Vorbereitung: an (nur lokal)",
  ],
  "Sürüm düşürme onayı gerekli, yine de devam edilsin mi?": [
    "Downgrade consent required, continue anyway?",
    "Downgrade-Bestätigung erforderlich, trotzdem fortfahren?",
  ],
  "Sistem bilgileri": ["System information", "Systeminformationen"],
  "Anahtar kayıtlı": ["Credential stored", "Schlüssel gespeichert"],
  "Anahtar kayıtlı değil": ["No stored credential", "Kein gespeicherter Schlüssel"],
  "İşlem başlatıldı, canlı bağlantı doğrulanmadı": [
    "Process started; live connection unverified",
    "Prozess gestartet; Live-Verbindung ungeprüft",
  ],
  "Bu dizinin yetkisini kaldır?": [
    "Revoke access to this directory?",
    "Ordnerfreigabe widerrufen?",
  ],
  "Bu dizine erişim yetkisi ver?": [
    "Authorize access to this directory?",
    "Zugriff auf diesen Ordner erlauben?",
  ],
  "Kayıtlı bağlantı anahtarı silinsin mi?": [
    "Delete the stored connection credential?",
    "Gespeicherten Verbindungsschlüssel löschen?",
  ],
  "Yalnızca bu cihazdaki Windows kasasındaki kayıt silinir.": [
    "Only the record in the Windows vault on this device is deleted.",
    "Nur der Eintrag im Windows-Tresor auf diesem Gerät wird gelöscht.",
  ],
  "Silme sonrası bağlanmak için anahtarı yeniden girmen gerekir.": [
    "After deletion you must re-enter the key to connect.",
    "Nach dem Löschen muss der Schlüssel zum Verbinden erneut eingegeben werden.",
  ],
  "Uzak tarafta hiçbir şey iptal edilmez.": [
    "Nothing is revoked on the remote side.",
    "Auf der Remote-Seite wird nichts widerrufen.",
  ],
  "Çalışma alanları ve izin dosyaları aynen kalır.": [
    "Workspace and permission files stay untouched.",
    "Arbeitsbereiche und Berechtigungsdateien bleiben unverändert.",
  ],
  "Onay cümlesini aynen yazın:": [
    "Type the confirmation phrase exactly:",
    "Bestätigungssatz exakt eingeben:",
  ],
  "Onay cümlesi": ["Confirmation phrase", "Bestätigungssatz"],
  "ACKit tamamen kapatılsın mı?": ["Quit ACKit completely?", "ACKit vollständig beenden?"],
  read: ["Read", "Lesen"],
  write: ["Write", "Schreiben"],
  network: ["Network", "Netzwerk"],
  danger: ["Danger", "Gefährlich"],
  other: ["Other", "Sonstige"],
  allow: ["Allow", "Erlauben"],
  ask: ["Ask", "Nachfragen"],
  deny: ["Deny", "Ablehnen"],
  Sor: ["Ask", "Fragen"],
  "İzin ver": ["Allow", "Erlauben"],
  Reddet: ["Deny", "Ablehnen"],
  // Phase-2 logs/audit (task-5): Turkish keys with EN/DE fallbacks. Catalog
  // keys (Şiddet/Kaynak/Kayıtları temizle/Arama/Yenile/Vazgeç/Sil) resolve via
  // state.ui.strings first; T() falls back here, then to the key itself.
  Kayıtlar: ["Logs", "Protokolle"],
  "Sistem ve yaşam döngüsü kayıtları. UTC saklanır, yerel saatle gösterilir.": [
    "System and lifecycle diagnostics. Stored as UTC, shown in local time.",
    "System- und Lifecycle-Diagnose. Als UTC gespeichert, in Ortszeit angezeigt.",
  ],
  "İzin ve onay sonuçları ile kapsam değişiklikleri. Bekleyen onaylar ayrı listededir.": [
    "Permission and approval outcomes with scope changes. Pending approvals are listed separately.",
    "Berechtigungs- und Freigabeergebnisse mit Bereichsänderungen. Ausstehende Freigaben stehen separat.",
  ],
  Olay: ["Event", "Ereignis"],
  Sonuç: ["Outcome", "Ergebnis"],
  "Başlangıç tarihi": ["From date", "Von-Datum"],
  "Bitiş tarihi": ["To date", "Bis-Datum"],
  "Otomatik izle": ["Follow", "Folgen"],
  "Tüm kayıtları temizle": ["Clear all records", "Alle Protokolle löschen"],
  Sonraki: ["Next", "Weiter"],
  // TASK-0148 Settings → ChatGPT strings (EN/DE here; TR is the key itself).
  // Provider-specific labels stay in this panel-local map so the shared
  // offline locale catalog keeps its provider-neutral contract.
  Entegrasyonlar: ["Integrations", "Integrationen"],
  ChatGPT: ["ChatGPT", "ChatGPT"],
  "ChatGPT bağlantısı": ["ChatGPT connection", "ChatGPT-Verbindung"],
  Hazırlık: ["Readiness", "Bereitschaft"],
  "ChatGPT ayarlarını aç": ["Open ChatGPT settings", "ChatGPT-Einstellungen öffnen"],
  "Secure MCP Tunnel istemcisi": ["Secure MCP Tunnel client", "Secure-MCP-Tunnel-Client"],
  Kur: ["Install", "Installieren"],
  "Yeniden algıla": ["Re-detect", "Erneut erkennen"],
  "Kontrol et": ["Check", "Prüfen"],
  "İstemci yolu": ["Client path", "Client-Pfad"],
  "Harici istemciyi seç": ["Select external client", "Externen Client auswählen"],
  "Tünel kimliği": ["Tunnel ID", "Tunnel-ID"],
  "Tünel yapılandırması": ["Tunnel configuration", "Tunnelkonfiguration"],
  "Bağlantı anahtarı ve güvenli saklama": [
    "Connection credential and secure storage",
    "Zugangsdaten und sichere Speicherung",
  ],
  "Kurulum ve ilk kullanım": ["Setup and first use", "Einrichtung und erste Verwendung"],
  "İstemci bulunamadı": ["No client found", "Kein Client gefunden"],
  "Uyumsuz istemci sürümü": ["Incompatible client version", "Inkompatible Client-Version"],
  "İstemci sürümü doğrulanamadı": ["Client version unverified", "Client-Version unbestätigt"],
  "Profil eksik veya geçersiz": ["Profile missing or invalid", "Profil fehlt oder ungültig"],
  "Bağlanmaya hazır": ["Ready to connect", "Bereit zum Verbinden"],
  "Önce ChatGPT ayarlarında kurulumu tamamlayın": [
    "Complete setup in ChatGPT settings first",
    "Zuerst die Einrichtung in den ChatGPT-Einstellungen abschließen",
  ],
  "Değişiklikler yeniden bağlanınca etkin olur": [
    "Changes take effect on reconnect",
    "Änderungen werden bei Neuverbindung wirksam",
  ],
  "Tünelleri yönet": ["Manage tunnels", "Tunnel verwalten"],
  "Runtime API anahtarları": ["Runtime API keys", "Runtime-API-Schlüssel"],
  "ChatGPT bağlayıcıları": ["ChatGPT connectors", "ChatGPT-Konnektoren"],
  "İstemci kuruldu": ["Client installed", "Client installiert"],
  "İstemci doğrulandı": ["Client verified", "Client bestätigt"],
  Seç: ["Select", "Auswählen"],
  "Tünel kimliğini girin": ["Enter the tunnel ID", "Tunnel-ID eingeben"],
  "Profili oluştur": ["Create profile", "Profil erstellen"],
  "Profil oluşturuldu": ["Profile created", "Profil erstellt"],
  "Profil doğrulandı": ["Profile verified", "Profil bestätigt"],
  "İçe aktar": ["Import", "Importieren"],
  "İçe aktarıldı": ["Imported", "Importiert"],
  "Mevcut profil bulundu": ["Existing profile found", "Vorhandenes Profil gefunden"],
  "Farklı tünel kimliği kayıtlı": [
    "A different tunnel ID is stored",
    "Andere Tunnel-ID gespeichert",
  ],
  "Yükleniyor…": ["Loading…", "Wird geladen…"],
  "Kayıt bulunamadı.": ["No records found.", "Keine Einträge gefunden."],
  "Yalnızca görünür sekme yenilendi.": ["Visible tab only.", "Nur sichtbare Registerkarte."],
  "Son temizleme": ["Last cleared", "Zuletzt gelöscht"],
  Ayrıntı: ["Details", "Details"],
  "Bu işlem geri alınamaz. Denetim kanıtı gerekiyorsa önce dışa aktarın.": [
    "This cannot be undone. Export audit evidence first if you need it.",
    "Dies kann nicht rückgängig gemacht werden. Bei Bedarf zuerst Nachweise exportieren.",
  ],
  "Onay için ifadeyi yazın": ["Type the phrase to confirm", "Zum Bestätigen den Satz eingeben"],
  "Kayıtlar temizlendi.": ["Records cleared.", "Protokolle gelöscht."],
  "Kayıt okuma başarısız": ["Log read failed", "Protokolllesen fehlgeschlagen"],
  "Temizleme başlatılamadı": ["Clear could not start", "Löschen konnte nicht gestartet werden"],
  "Temizleme başarısız": ["Clear failed", "Löschen fehlgeschlagen"],
  Sayfa: ["Page", "Seite"],
  "Bozuk satır": ["corrupt lines skipped", "übersprungene defekte Zeilen"],
};
const turkish = {
  read: "Okuma",
  write: "Yazma",
  network: "Ağ",
  danger: "Tehlikeli",
  other: "Diğer",
  allow: "İzin ver",
  ask: "Sor",
  deny: "Reddet",
};
function T(key) {
  const lang = state?.language ?? "en";
  if (lang === "tr") return state?.ui?.strings?.[key] ?? turkish[key] ?? key;
  return state?.ui?.strings?.[key] ?? extra[key]?.[lang === "de" ? 1 : 0] ?? key;
}
// Localized durations + date/time (Phase-1 i18n). Stored numbers stay
// numeric; only display strings are localized via Intl.NumberFormat /
// Intl.PluralRules / Intl.DateTimeFormat — never "1h", never hardcoded tz.
// Mirrors locale.ts formatHours/resolveDateTimeLocale/resolveHourCycle for
// the static panel client. UTC instants render in the local timezone.
const DURATION_UNITS = {
  tr: { hour: ["saat", "saat"], minute: ["dakika", "dakika"], second: ["saniye", "saniye"] },
  en: { hour: ["hour", "hours"], minute: ["minute", "minutes"], second: ["second", "seconds"] },
  de: {
    hour: ["Stunde", "Stunden"],
    minute: ["Minute", "Minuten"],
    second: ["Sekunde", "Sekunden"],
  },
};
function durationLang() {
  const lang = state?.language ?? "en";
  return lang === "tr" ? "tr" : lang === "de" ? "de" : "en";
}
function durationLocale(base) {
  return base === "tr" ? "tr-TR" : base === "de" ? "de-DE" : "en-US";
}
function fmtUnit(value, kind) {
  const base = durationLang();
  let number = String(value);
  try {
    number = new Intl.NumberFormat(durationLocale(base)).format(value);
  } catch {
    number = String(value);
  }
  let rule = value === 1 ? "one" : "other";
  try {
    rule = new Intl.PluralRules(durationLocale(base)).select(value);
  } catch {
    /* keep singular/plural fallback */
  }
  const forms = DURATION_UNITS[base][kind];
  return `${number} ${rule === "one" ? forms[0] : forms[1]}`;
}
function fmtHours(value) {
  return fmtUnit(value, "hour");
}
function renderIntervalOptions() {
  const select = $("pu-interval");
  if (!select) return;
  for (const opt of select.options) {
    const hours = Number(opt.value);
    if (Number.isSafeInteger(hours)) opt.textContent = fmtHours(hours);
  }
}
function timeFormatPref() {
  // Server-persisted ui-prefs `timeFormat` wins; localStorage is only a
  // best-effort fallback cache for first paint / private mode.
  const server = state?.timeFormat;
  if (server === "12h" || server === "24h" || server === "system") return server;
  try {
    const saved = localStorage.getItem("ackit-time-format");
    return saved === "12h" || saved === "24h" ? saved : "system";
  } catch {
    return "system";
  }
}
function dateLocaleFor(uiLang) {
  const nav = (typeof navigator !== "undefined" && navigator.language) || "";
  const sys = nav.replace(/_/g, "-").split(/[.@]/)[0] || "en-US";
  const lower = sys.toLowerCase();
  const base = (uiLang ?? "system").split(/[-_.@]/)[0] ?? "";
  // Explicit tr/de always use their own locale; explicit en preserves a
  // real en-* browser region (en-GB stays en-GB) and defaults to en-US.
  // "system" follows the browser locale; unknown input fails closed.
  if (base === "tr") return "tr-TR";
  if (base === "de") return "de-DE";
  if (base === "en") {
    if (lower.startsWith("en-")) {
      const region = (sys.split("-")[1] || "US").toUpperCase();
      return `en-${region}`;
    }
    return "en-US";
  }
  if (lower.startsWith("tr-")) return "tr-TR";
  if (lower.startsWith("de-")) return "de-DE";
  if (lower.startsWith("en-")) {
    const region = (sys.split("-")[1] || "US").toUpperCase();
    return `en-${region}`;
  }
  return sys || "en-US";
}
function hourCycleFor(pref, dateLocale) {
  if (pref === "12h") return "h12";
  if (pref === "24h") return "h23";
  const lower = (dateLocale || "").toLowerCase();
  if (lower.startsWith("tr") || lower.startsWith("de")) return "h23";
  if (lower === "en-gb" || lower.startsWith("en-gb-")) return "h23";
  if (lower === "en-us" || lower.startsWith("en-us-") || lower === "en") return "h12";
  try {
    const resolved = new Intl.DateTimeFormat(dateLocale, { hour: "numeric" }).resolvedOptions()
      .hourCycle;
    return resolved === "h11" || resolved === "h12" ? "h12" : "h23";
  } catch {
    return "h23";
  }
}
function fmtTime(utcIso) {
  const time = Date.parse(utcIso);
  if (!Number.isSafeInteger(time)) return utcIso;
  const dateLocale = dateLocaleFor(state?.language ?? state?.ui?.language ?? "system");
  const hourCycle = hourCycleFor(timeFormatPref(), dateLocale);
  try {
    return new Intl.DateTimeFormat(dateLocale, {
      dateStyle: "medium",
      timeStyle: "medium",
      hourCycle,
    }).format(new Date(time));
  } catch {
    return utcIso;
  }
}
function toastRegion() {
  return $("toast-region");
}
// Transient toast manager (Phase-1): success/info ~3s, warning ~5s, error
// persistent + close + Logs link. role=status/aria-live, keyboard dismissal
// (Esc + close button), prefers-reduced-motion handled in CSS. Cleared on tab
// switch; poll errors never re-show while the same failure persists;
// rapid autosaves coalesce; a failure path never emits a success toast.
const TOAST_TIMEOUTS = { success: 3000, info: 3000, warning: 5000, error: 0 };
const TOAST_COALESCE_WINDOW_MS = 1200;
const TOAST_MAX_VISIBLE = 5;
let toastSeq = 0;
const activeToasts = new Map();
let lastPollError = "";
let coalesceState = { key: "", count: 0, id: 0, timer: 0 };
function clearToasts() {
  for (const entry of activeToasts.values()) {
    if (entry.timer) clearTimeout(entry.timer);
    entry.el.remove();
  }
  activeToasts.clear();
  if (coalesceState.timer) clearTimeout(coalesceState.timer);
  coalesceState = { key: "", count: 0, id: 0, timer: 0 };
}
function dismissToast(id) {
  const entry = activeToasts.get(id);
  if (!entry) return;
  if (entry.timer) clearTimeout(entry.timer);
  entry.el.remove();
  activeToasts.delete(id);
  if (coalesceState.id === id) {
    if (coalesceState.timer) clearTimeout(coalesceState.timer);
    coalesceState = { key: "", count: 0, id: 0, timer: 0 };
  }
}
// Local, short alert tone. AudioContext is opened only after a real browser
// interaction; no media fetch, no autoplay workaround and no native approval
// sound duplication. Independent of the native approval sound preference.
let alertContext = null;
let lastAlertAt = 0;
function unlockAlertAudio() {
  if (state?.alertSound === false || typeof window === "undefined") return;
  const AudioContextType = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextType) return;
  try {
    alertContext ??= new AudioContextType();
    if (alertContext.state === "suspended") void alertContext.resume().catch(() => {});
  } catch {
    // Browser audio restrictions must never affect the notification.
  }
}
function playAlertTone(kind) {
  if (state?.alertSound === false || !alertContext || alertContext.state !== "running") return;
  const now = Date.now();
  if (now - lastAlertAt < 1200) return;
  lastAlertAt = now;
  try {
    const start = alertContext.currentTime;
    const frequencies = kind === "error" ? [440, 330] : [587.33, 440];
    for (const [index, frequency] of frequencies.entries()) {
      const oscillator = alertContext.createOscillator();
      const gain = alertContext.createGain();
      const at = start + index * 0.095;
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.001, at);
      gain.gain.linearRampToValueAtTime(0.12, at + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.001, at + 0.19);
      oscillator.connect(gain);
      gain.connect(alertContext.destination);
      oscillator.addEventListener("ended", () => {
        oscillator.disconnect();
        gain.disconnect();
      });
      oscillator.start(at);
      oscillator.stop(at + 0.2);
    }
  } catch {
    // Audio is supplemental, never an error source.
  }
}
document.addEventListener("pointerdown", unlockAlertAudio);
document.addEventListener("keydown", unlockAlertAudio);
function toast(message, kind = "info", opts = {}) {
  const region = typeof toastRegion === "function" ? toastRegion() : null;
  if (!message || !region) return 0;
  const normalized = kind === "success" || kind === "warning" || kind === "error" ? kind : "info";
  // Autosave coalesce: rapid repeats of the same key reuse one toast and
  // reset its timer instead of stacking duplicates.
  if (
    opts.coalesceKey &&
    coalesceState.key === opts.coalesceKey &&
    activeToasts.has(coalesceState.id)
  ) {
    const entry = activeToasts.get(coalesceState.id);
    coalesceState.count += 1;
    const label = coalesceState.count > 1 ? `${message} (×${coalesceState.count})` : message;
    entry.body.textContent = label;
    if (entry.timer) clearTimeout(entry.timer);
    const timeout = TOAST_TIMEOUTS[normalized] ?? TOAST_TIMEOUTS.info;
    if (timeout > 0) {
      entry.timer = setTimeout(() => dismissToast(entry.id), timeout);
      if (entry.timer && typeof entry.timer.unref === "function") entry.timer.unref?.();
    }
    if (coalesceState.timer) clearTimeout(coalesceState.timer);
    coalesceState.timer = setTimeout(() => {
      coalesceState = { key: "", count: 0, id: 0, timer: 0 };
    }, TOAST_COALESCE_WINDOW_MS);
    if (coalesceState.timer && typeof coalesceState.timer.unref === "function")
      coalesceState.timer.unref?.();
    return entry.id;
  }
  while (activeToasts.size >= TOAST_MAX_VISIBLE) {
    const oldest = activeToasts.keys().next().value;
    if (oldest === undefined) break;
    dismissToast(oldest);
  }
  toastSeq += 1;
  const id = toastSeq;
  const el = document.createElement("div");
  el.className = "toast";
  el.dataset.kind = normalized;
  el.dataset.toastId = String(id);
  el.setAttribute("role", normalized === "error" ? "alert" : "status");
  el.setAttribute("aria-live", normalized === "error" ? "assertive" : "polite");
  const body = document.createElement("div");
  body.className = "toast-body";
  body.textContent = message;
  el.append(body);
  if (normalized === "error") {
    const logs = document.createElement("button");
    logs.type = "button";
    logs.className = "secondary toast-logs";
    logs.textContent = T("Kayıtları görüntüle");
    logs.addEventListener("click", () => go("audit"));
    el.append(logs);
  }
  const close = document.createElement("button");
  close.type = "button";
  close.className = "secondary toast-close";
  close.setAttribute("aria-label", T("Kapat"));
  close.textContent = "×";
  close.addEventListener("click", () => dismissToast(id));
  el.append(close);
  region.append(el);
  if (normalized === "warning" || normalized === "error") playAlertTone(normalized);
  let timer = 0;
  const timeout = TOAST_TIMEOUTS[normalized] ?? TOAST_TIMEOUTS.info;
  if (timeout > 0 && !opts.sticky) {
    timer = setTimeout(() => dismissToast(id), timeout);
    if (timer && typeof timer.unref === "function") timer.unref?.();
  }
  activeToasts.set(id, { id, el, body, timer, kind: normalized });
  if (opts.coalesceKey) {
    if (coalesceState.timer) clearTimeout(coalesceState.timer);
    coalesceState = {
      key: opts.coalesceKey,
      count: 1,
      id,
      timer: setTimeout(() => {
        coalesceState = { key: "", count: 0, id: 0, timer: 0 };
      }, TOAST_COALESCE_WINDOW_MS),
    };
    if (coalesceState.timer && typeof coalesceState.timer.unref === "function")
      coalesceState.timer.unref?.();
  }
  return id;
}
function notice(message, kind = "info") {
  // Compatibility wrapper: empty clears (refresh path), otherwise one toast.
  if (!message) {
    clearToasts();
    lastPollError = "";
    return;
  }
  toast(message, kind);
}
if (typeof document !== "undefined" && document.addEventListener) {
  document.addEventListener("keydown", (event) => {
    if (event?.key !== "Escape" || activeToasts.size === 0) return;
    const last = Array.from(activeToasts.keys()).pop();
    if (last !== undefined) dismissToast(last);
  });
}
function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}
function button(text, click, className = "secondary") {
  const b = node("button", text, className);
  b.type = "button";
  b.addEventListener("click", click);
  return b;
}
function option(value, label = value) {
  const item = node("option", label);
  item.value = value;
  return item;
}
function choices(select, items, value) {
  select.replaceChildren(...items.map(([v, text]) => option(v, text)));
  select.value = value ?? "";
}
function decisionSelect(value) {
  const select = node("select");
  select.setAttribute("aria-label", T("İzinler"));
  choices(
    select,
    ["deny", "ask", "allow"].map((v) => [v, T(v)]),
    value,
  );
  return select;
}
async function requestState() {
  const response = await fetch("/api/state", {
    headers: { Authorization: `Bearer ${session}` },
    cache: "no-store",
  });
  if (!response.ok) throw new Error(T("Open the panel from the ACKit tray."));
  return response.json();
}
async function action(input) {
  const response = await fetch("/api/action", {
    method: "POST",
    headers: { Authorization: `Bearer ${session}`, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? T("Yerel işlem başarısız"));
  return result;
}
function go(next) {
  const target = $(`page-${next}`);
  if (!target) return;
  const changed = page !== next;
  page = next;
  // Refreshing the current view must not dismiss a notification.
  if (changed) {
    clearToasts();
    lastPollError = "";
  }
  if (changed && (next === "permissions" || next === "workspaces") && session) {
    void fetchPolicy()
      .then((ok) => {
        if (ok) {
          renderPolicyRows();
          renderWorkspaces();
        }
      })
      .catch(() => {});
  }
  for (const section of all(".page")) section.hidden = section !== target;
  for (const b of all(".nav")) {
    const selected = b.dataset.page === next;
    b.classList.toggle("active", selected);
    b.setAttribute("aria-current", selected ? "page" : "false");
    if (selected) {
      $("page-title").textContent = b.textContent;
      if (changed) {
        const group = b.closest?.(".nav-group");
        if (group) group.open = true;
      }
    }
  }
}
function paintStatus(id, status) {
  const card = $(id);
  if (card) card.dataset.status = status;
}
// TASK-0148: internal navigation diagnostics must never override the
// user-facing connection state (defense in depth: the resident already
// filters them from the snapshot status message).
function publicStatusText(value) {
  return String(value ?? "")
    .split(" · ")
    .filter((part) => !/^\s*nav\s+(allow|deny)\s*:/i.test(part))
    .join(" · ");
}
// TASK-0148: Settings → ChatGPT readiness from the redacted setup snapshot
// (client + profile). Missing/incompatible client or an invalid profile
// disables Connect with a setup deeplink; nothing auto-starts.
function chatgptReadiness(current) {
  const setup = current.chatgpt ?? null;
  const client = setup?.client ?? null;
  const profile = setup?.profile ?? current.tunnelProfile ?? null;
  const profileValid = (setup?.profileValid ?? current.tunnelProfileValid) === true;
  if (!client || client.state === "missing") return { ok: false, key: "İstemci bulunamadı" };
  if (client.state === "incompatible") return { ok: false, key: "Uyumsuz istemci sürümü" };
  if (client.state === "unverified") return { ok: true, key: "İstemci sürümü doğrulanamadı" };
  if (!profile || !profileValid) return { ok: false, key: "Profil eksik veya geçersiz" };
  return { ok: true, key: "Bağlanmaya hazır" };
}
function on(id, event, fn) {
  const el = $(id);
  if (el) el.addEventListener(event, fn);
}
// TASK-0152 connection-independent permission policy (panel side).
// Single authority: the Permissions screen edits a draft of the full policy
// document; one explicit Apply confirms old/new/scope/duration and writes it
// atomically. The snapshot and polls never overwrite drafts (same contract
// the former live-grant selects had); effective-state lines are refreshed
// from live data without touching the selects.
const POLICY_CATS = ["read", "file-write", "doc-write", "search"];
const POLICY_DECISIONS = ["ask", "deny", "allow"];
const POLICY_DURATIONS = ["session", "15m", "30m", "1h", "24h", "persistent"];
let policyDoc = null;
let policyDraft = null;
let policyBaseJson = "";
let policyDirty = false;
let policyConnected = false;
let policyLiveRoot = null;
let policyStale = false;
let policyEditorRoot = null;
function policyCatName(category) {
  return category === "read"
    ? T("Dosya okuma")
    : category === "file-write"
      ? T("Dosya yazma")
      : category === "doc-write"
        ? T("Belge yazma")
        : T("Arama");
}
function policyDecisionLabel(d) {
  return d === "ask" ? T("Sor") : d === "deny" ? T("Reddet") : T("İzin ver");
}
function policyDurationLabel(dur) {
  if (dur === "session") return T("Oturum boyunca");
  if (dur === "15m") return T("15 dakika");
  if (dur === "30m") return T("30 dakika");
  if (dur === "1h") return T("1 saat");
  if (dur === "24h") return T("24 saat");
  return T("Süresiz");
}
function policyShortEntry(entry) {
  if (!entry || entry.decision === "ask") return T("Sor");
  if (entry.decision === "deny") return T("Reddet");
  return `${T("İzin ver")} · ${policyDurationLabel(entry.duration)}`;
}
function policyLiveOf(category, snap) {
  const s = snap ?? (typeof state !== "undefined" ? state : null);
  if (!s) return { session: false, until: null };
  const map = {
    read: ["readGrantUntil", "readGrantSession"],
    "file-write": ["fileGrantUntil", "fileGrantSession"],
    "doc-write": ["docGrantUntil", "docGrantSession"],
    search: ["searchGrantUntil", "searchGrantSession"],
  };
  const keys = map[category] ?? [];
  return { until: s[keys[0]] ?? null, session: s[keys[1]] === true };
}
function policyEntryState(entry, live) {
  if (live && (live.session || (live.until && live.until > Date.now()))) {
    return live.session
      ? T("Oturum boyunca etkin")
      : `${T("Etkin, bitiş")}: ${fmtTime(new Date(live.until).toISOString())}`;
  }
  if (!entry || entry.decision === "ask") return "";
  if (entry.decision === "deny") return "";
  if (entry.duration === "persistent") return T("Süresiz etkin");
  if (entry.duration === "session")
    return entry.awaitingSession ? T("Sonraki oturumda etkinleşecek") : "";
  const exp = entry.expiresAt ?? 0;
  if (exp && exp > Date.now())
    return `${T("Etkin, bitiş")}: ${fmtTime(new Date(exp).toISOString())}`;
  return T("Süresi doldu");
}
function policyEntryFor(scope, category) {
  if (!policyDraft) return null;
  if (scope === "global") return policyDraft.global[category] ?? null;
  const ov = policyDraft.overrides[scope];
  if (!ov) return "inherit";
  return Object.hasOwn(ov, category) ? ov[category] : "inherit";
}
function setPolicyDraft(scope, category, entry) {
  if (!policyDraft) return;
  if (scope === "global") {
    policyDraft.global[category] = entry;
  } else {
    const ov = policyDraft.overrides[scope] ?? {};
    if (entry === "inherit") delete ov[category];
    else ov[category] = entry;
    if (Object.keys(ov).length === 0) delete policyDraft.overrides[scope];
    else policyDraft.overrides[scope] = ov;
  }
  markPolicyDirty();
}
function allowDraftEntry(duration) {
  const now = Date.now();
  const ms =
    duration === "15m"
      ? 15 * 60_000
      : duration === "30m"
        ? 30 * 60_000
        : duration === "1h"
          ? 60 * 60_000
          : duration === "24h"
            ? 24 * 60 * 60_000
            : 0;
  if (duration === "session")
    return { decision: "allow", duration, grantedAt: now, awaitingSession: true };
  if (duration === "persistent") return { decision: "allow", duration, grantedAt: now };
  return { decision: "allow", duration, grantedAt: now, expiresAt: now + ms };
}
function newPolicyDraft(doc) {
  return JSON.parse(JSON.stringify(doc));
}
function policyDraftDoc() {
  const doc = { version: 1, global: {}, overrides: {} };
  for (const cat of POLICY_CATS) {
    const e = policyDraft.global[cat];
    if (e && e.decision === "allow") {
      const o = { decision: "allow", duration: e.duration, grantedAt: e.grantedAt };
      if (e.expiresAt !== undefined) o.expiresAt = e.expiresAt;
      if (e.awaitingSession !== undefined) o.awaitingSession = e.awaitingSession;
      doc.global[cat] = o;
    } else {
      doc.global[cat] = { decision: e ? e.decision : "ask" };
    }
  }
  for (const root of Object.keys(policyDraft.overrides)) {
    const out = {};
    for (const cat of POLICY_CATS) {
      const e = policyDraft.overrides[root][cat];
      if (!e || e.decision === "inherit") continue;
      if (e.decision === "allow") {
        const o = { decision: "allow", duration: e.duration, grantedAt: e.grantedAt };
        if (e.expiresAt !== undefined) o.expiresAt = e.expiresAt;
        if (e.awaitingSession !== undefined) o.awaitingSession = e.awaitingSession;
        out[cat] = o;
      } else {
        out[cat] = { decision: e.decision };
      }
    }
    if (Object.keys(out).length > 0) doc.overrides[root] = out;
  }
  return doc;
}
function markPolicyDirty() {
  policyDirty = true;
  updatePolicyChrome();
}
async function fetchPolicy() {
  let result = null;
  try {
    result = await action({ op: "get-permission-policy" });
  } catch {
    policyDoc = null;
    return false;
  }
  const next = result?.policy ? result.policy : null;
  if (!next) {
    policyDoc = null;
    return false;
  }
  policyConnected = result.connected === true;
  policyLiveRoot = typeof result.liveRoot === "string" ? result.liveRoot : null;
  const nextJson = JSON.stringify(next);
  if (!policyDirty) {
    policyDoc = next;
    policyDraft = newPolicyDraft(next);
    policyBaseJson = nextJson;
    policyStale = false;
  } else if (nextJson !== policyBaseJson) {
    policyStale = true;
  }
  return true;
}
function policyRowEditor(scope, category, entry, onPick) {
  const wrap = node("div", undefined, "row");
  wrap.append(node("span", policyCatName(category)));
  const dec = node("select");
  dec.setAttribute("aria-label", policyCatName(category));
  const decs = scope === "global" ? POLICY_DECISIONS : ["inherit", ...POLICY_DECISIONS];
  choices(
    dec,
    decs.map((v) => [v, v === "inherit" ? T("Devral") : policyDecisionLabel(v)]),
    entry === "inherit" ? "inherit" : entry?.decision || "ask",
  );
  const dur = node("select");
  dur.setAttribute("aria-label", policyCatName(category));
  choices(
    dur,
    POLICY_DURATIONS.map((v) => [v, policyDurationLabel(v)]),
    entry !== "inherit" && entry && entry.decision === "allow" ? entry.duration : "session",
  );
  const showDur = () => {
    dur.hidden = dec.value !== "allow";
  };
  showDur();
  dec.addEventListener("change", () => {
    if (dec.value === "inherit") onPick("inherit");
    else if (dec.value === "allow") onPick(allowDraftEntry(dur.value));
    else onPick({ decision: dec.value });
    showDur();
  });
  dur.addEventListener("change", () => {
    if (dec.value === "allow") onPick(allowDraftEntry(dur.value));
  });
  wrap.append(dec, dur);
  return { wrap, dec, dur };
}
function renderPolicyRows() {
  const box = $("policy-rows");
  if (!box) return;
  box.replaceChildren();
  if (!policyDraft) {
    box.append(node("p", T("İzin politikası kullanılamıyor"), "muted"));
    return;
  }
  for (const cat of POLICY_CATS) {
    const entry = policyEntryFor("global", cat);
    const row = node("div", undefined, "row");
    const { wrap } = policyRowEditor("global", cat, entry, (next) => {
      setPolicyDraft("global", cat, next);
      refreshPolicyRowStates();
    });
    const stateEl = node("span", "", "muted");
    stateEl.dataset.policyState = `global:${cat}`;
    const revoke = button(T("İptal"), () => void revokePolicyRow("global", cat), "secondary");
    row.append(wrap, stateEl, revoke);
    box.append(row);
  }
  updatePolicyChrome();
  refreshPolicyRowStates();
}
function refreshPolicyRowStates() {
  updatePolicyStates(typeof state !== "undefined" ? state : null);
}
function updatePolicyStates(current) {
  if (!policyDraft) return;
  for (const el of all("[data-policy-state]")) {
    const key = el.dataset.policyState ?? "";
    const [scope, category] = key.split(":");
    if (scope !== "global") continue;
    const live = current ? policyLiveOf(category, current) : policyLiveOf(category);
    const entry = policyEntryFor("global", category);
    el.textContent = policyEntryState(entry, live.until || live.session ? live : null);
  }
  const pill = $("policy-pill");
  if (pill && policyDoc) {
    pill.textContent = policyDirty ? T("Taslak") : policyConnected ? T("Bağlı") : T("Bağlı değil");
  }
}
function updatePolicyChrome() {
  const apply = $("policy-apply");
  if (apply) apply.disabled = busy || !policyDirty;
  const discard = $("policy-discard");
  if (discard) discard.disabled = busy || !policyDirty;
  const stale = $("policy-stale");
  if (stale) {
    stale.hidden = !policyStale;
    if (policyStale) stale.textContent = T("Başka bir yerden değiştirildi; sayfayı yenileyin.");
  }
  const stateEl = $("policy-state");
  if (stateEl) {
    if (!policyDoc) {
      stateEl.hidden = false;
      stateEl.textContent = T("İzin politikası kullanılamıyor");
    } else if (policyDirty) {
      stateEl.hidden = false;
      stateEl.textContent = T(
        "Kaydedilmemiş değişiklikler var; Uygula ile kaydet, Vazgeç ile bırak.",
      );
    } else {
      stateEl.hidden = true;
      stateEl.textContent = "";
    }
  }
}
function describePolicyChange(oldDoc, newDoc) {
  const lines = [];
  for (const cat of POLICY_CATS) {
    const o = oldDoc.global[cat];
    const n = newDoc.global[cat];
    if (JSON.stringify(o) !== JSON.stringify(n)) {
      lines.push(
        `${policyCatName(cat)} [${T("Tüm yetkili kökler")}]: ${policyShortEntry(o)} → ${policyShortEntry(n)}`,
      );
    }
  }
  const roots = new Set([...Object.keys(oldDoc.overrides), ...Object.keys(newDoc.overrides)]);
  for (const root of roots) {
    for (const cat of POLICY_CATS) {
      const o = oldDoc.overrides[root]?.[cat];
      const n = newDoc.overrides[root]?.[cat];
      if (JSON.stringify(o ?? null) !== JSON.stringify(n ?? null)) {
        const fmt = (e) => (!e ? T("Devral") : policyShortEntry(e));
        lines.push(`${policyCatName(cat)} [${root}]: ${fmt(o)} → ${fmt(n)}`);
      }
    }
  }
  return lines;
}
async function applyPolicy() {
  if (busy || !policyDirty || !policyDraft || !policyDoc) return;
  const doc = policyDraftDoc();
  const lines = describePolicyChange(policyDoc, doc);
  if (lines.length === 0) {
    policyDirty = false;
    updatePolicyChrome();
    return;
  }
  const scopeNote = T("Kapsam: yalnızca yetkili kökler; yeni kök yetkisi verilmez.");
  if (!window.confirm(`${T("İzin politikasını uygula")}?\n\n${lines.join("\n")}\n\n${scopeNote}`))
    return;
  setBusy(true);
  try {
    const result = await action({ op: "set-permission-policy", policy: doc, expected: policyDoc });
    state = await requestState();
    // The write succeeded: the draft is clean against what we just saved.
    // A concurrent external change between save and refetch still raises
    // the stale flag via fetchPolicy instead of being silently adopted.
    policyDirty = false;
    policyBaseJson = JSON.stringify(doc);
    await fetchPolicy();
    render();
    if (result && result.failed > 0) toast(T("Bazı oturum izinleri etkinleşmedi"), "warning");
    else toast(T("İzin politikası güncellendi"), "success");
  } catch (error) {
    toast(error.message, "error");
  } finally {
    setBusy(false);
  }
}
async function discardPolicy() {
  if (busy || !policyDraft || !policyDoc) return;
  policyDraft = newPolicyDraft(policyDoc);
  policyDirty = false;
  policyStale = false;
  renderPolicyRows();
  renderWorkspaces();
}
async function revokePolicyRow(scope, category) {
  if (busy || !policyDraft) return;
  setPolicyDraft(scope, category, scope === "global" ? { decision: "ask" } : "inherit");
  renderPolicyRows();
  renderWorkspaces();
  try {
    if (policyConnected && (scope === "global" || scope === policyLiveRoot)) {
      await action({ op: "revoke-grant", category });
    }
    state = await requestState();
    render();
    toast(T("İzin iptal edildi"), "success");
  } catch (error) {
    toast(error.message, "error");
  }
}
function renderOvPermissions(current) {
  const el = $("ov-permissions");
  if (!el) return;
  if (!policyDoc) {
    el.textContent = "—";
    return;
  }
  const parts = POLICY_CATS.map((cat) => {
    const live = current ? policyLiveOf(cat, current) : policyLiveOf(cat);
    const ov = policyLiveRoot && policyDoc.overrides[policyLiveRoot]?.[cat];
    const entry = ov ?? policyDoc.global[cat] ?? null;
    const st = policyEntryState(entry, live.until || live.session ? live : null);
    return `${policyCatName(cat)}: ${st || policyShortEntry(entry)}`;
  });
  el.textContent = parts.join(" · ");
}
function statusView(current) {
  // TASK-0152: the overview shows the read-only effective permission
  // summary; editing lives only in the Permissions screen (single
  // authority). Effective-state lines refresh from live data; drafts are
  // never written here.
  renderOvPermissions(current);
  updatePolicyStates(current);
  const transport = current.transport ?? "stopped";
  const text =
    transport === "running"
      ? T("Süreç çalışıyor")
      : transport === "starting"
        ? T("Bağlanıyor")
        : transport === "failed"
          ? T("Yerel işlem başarısız")
          : T("Kapalı");
  // Honest labels: broker PID running is never reported as live-connected.
  // The tunnel pill shows process state; live verification is disclaimed.
  const brokerStatus = current.running ? (current.ready ? "ok" : "warn") : "neutral";
  const transportStatus =
    { running: "ok", starting: "warn", failed: "bad" }[transport] ?? "neutral";
  paintStatus("broker-card", brokerStatus);
  paintStatus("transport-card", transportStatus);
  paintStatus("connection-pill", transportStatus);
  paintStatus("pending-card", (current.pending ?? 0) > 0 ? "warn" : "ok");
  $("broker-state").textContent = current.running
    ? T(current.ready ? "Süreç çalışıyor" : "Başlatılıyor")
    : T("Kapalı");
  $("broker-detail").textContent = T(
    current.ready ? "Yerel işlem hazır" : current.running ? "Başlatılıyor" : "Kapalı",
  );
  $("transport-state").textContent = text;
  const detail = $("transport-detail");
  if (detail)
    detail.textContent =
      transport === "running" ? T("İşlem başlatıldı, canlı bağlantı doğrulanmadı") : text;
  $("connection-pill").textContent = text;
  $("pending-count").textContent = String(current.pending ?? 0);
  // Internal `nav allow:`/`nav deny:` lines never override the connection
  // state; they stay in diagnostic logs only (TASK-0148).
  $("transport-message").textContent = publicStatusText(
    [
      current.statusMessage,
      transport === "running" ? T("İşlem başlatıldı, canlı bağlantı doğrulanmadı") : "",
    ]
      .filter(Boolean)
      .join(" · "),
  );
  // Overview shows the persistent ChatGPT configuration read-only; editing
  // lives in Settings → ChatGPT. Session toggles stay here (session use).
  const stored = current.chatgpt?.profile ?? current.tunnelProfile ?? null;
  const profile =
    (current.chatgpt?.profileValid ?? current.tunnelProfileValid) === true ? stored : null;
  const ready = chatgptReadiness(current);
  const active = ["running", "starting"].includes(transport);
  const readyEl = $("connection-readiness");
  if (readyEl) {
    readyEl.textContent = active
      ? text
      : ready.ok
        ? T(ready.key)
        : `${T(ready.key)} · ${T("Önce ChatGPT ayarlarında kurulumu tamamlayın")}`;
  }
  if ($("ov-profile")) $("ov-profile").textContent = profile?.profile ?? "—";
  if ($("ov-root")) $("ov-root").textContent = profile?.root ?? "—";
  if ($("ov-cwd")) $("ov-cwd").textContent = profile?.cwd ?? profile?.root ?? "—";
  renderChatgpt(current, active);
  $("start").disabled = busy || current.running;
  $("stop").disabled = busy || !current.running;
  // Restart/quit live in Settings maintenance (secondary); guard when hidden.
  if ($("restart")) $("restart").disabled = busy || !current.running;
  // Single-connect overview: Connect is the only primary; broker start is
  // secondary and never double-starts (backend refuses active tunnel/broker).
  // Missing client/profile blocks Connect with a setup deeplink instead.
  $("connect").disabled = busy || !current.ready || active || !ready.ok;
  $("disconnect").disabled = busy || !active;
  // TASK-0152: permission editing lives only in the Permissions screen.
  // The overview keeps the read-only summary (renderOvPermissions); the
  // Apply/Discard buttons enable only with unsaved drafts (updatePolicyChrome).
  const manage = $("manage-permissions");
  if (manage) manage.disabled = busy;
  for (const id of [
    "cg-profile",
    "cg-tunnel-id",
    "cg-root",
    "cg-cwd",
    "cg-save",
    "cg-init",
    "cg-client-path",
    "cg-select",
    "cg-install",
    "cg-remember",
    "cg-credential",
    "cg-connect",
  ]) {
    const el = $(id);
    if (el)
      el.disabled =
        busy ||
        active ||
        ((id === "cg-remember" || id === "cg-credential") && current.platform !== "win32");
  }
  const forgetEl = $("cg-forget");
  if (forgetEl) forgetEl.disabled = busy || active || !current.credentialStored;
  const cgState = $("cg-credential-state");
  if (cgState)
    cgState.textContent = T(current.credentialStored ? "Anahtar kayıtlı" : "Anahtar kayıtlı değil");
  for (const id of ["browse-workspace"]) {
    const el = $(id);
    if (el) el.disabled = busy || !current.folderPicker;
  }
}
// TASK-0148: Settings → ChatGPT page. Persistent client/profile/tunnel-ID/
// credential configuration lives here; the overview keeps session use only.
// All values are redacted status except locally typed inputs (never the
// stored key: the snapshot carries only a boolean).
function clientStateKey(client) {
  if (!client || client.state === "missing") return "İstemci bulunamadı";
  if (client.state === "incompatible") return "Uyumsuz istemci sürümü";
  if (client.state === "unverified") return "İstemci sürümü doğrulanamadı";
  return "Bağlanmaya hazır";
}
function renderChatgpt(current, active) {
  const setup = current.chatgpt ?? null;
  const client = setup?.client ?? null;
  const pill = $("cg-client-pill");
  if (pill) {
    pill.textContent = client
      ? client.state === "ready"
        ? T("Hazır")
        : client.state === "unverified"
          ? T("İstemci sürümü doğrulanamadı")
          : client.state === "incompatible"
            ? T("Uyumsuz istemci sürümü")
            : T("İstemci bulunamadı")
      : T("İstemci bulunamadı");
    try {
      pill.dataset.status =
        client?.state === "ready" ? "ok" : client?.state === "unverified" ? "warn" : "bad";
    } catch {
      /* status tint is best-effort */
    }
  }
  const stateEl = $("cg-client-state");
  if (stateEl) stateEl.textContent = T(clientStateKey(client));
  const detail = $("cg-client-detail");
  if (detail) {
    if (!client?.path) {
      detail.textContent = "—";
    } else {
      const source =
        client.source === "ackit-managed"
          ? T("Yönetilen kurulum")
          : client.source === "env"
            ? "env"
            : client.source === "user-selected"
              ? T("Harici istemciyi seç")
              : T("Kurulum türü bilinmiyor");
      detail.textContent = `${client.version ? `v${client.version} · ` : ""}${source} · ${client.path}`;
    }
  }
  const message = $("cg-client-message");
  if (message) {
    if (active) message.textContent = T("Değişiklikler yeniden bağlanınca etkin olur");
    else if (!client || client.state === "missing")
      message.textContent = T("Önce ChatGPT ayarlarında kurulumu tamamlayın");
    else message.textContent = "";
  }
  const stored = setup?.profile ?? current.tunnelProfile ?? null;
  const profile = (setup?.profileValid ?? current.tunnelProfileValid) ? stored : null;
  const profileEl = $("cg-profile");
  if (profileEl && document.activeElement !== profileEl)
    profileEl.value = profile?.profile ?? "local-readonly";
  const tunnelIdEl = $("cg-tunnel-id");
  if (tunnelIdEl && document.activeElement !== tunnelIdEl)
    tunnelIdEl.value = profile?.tunnelId ?? "";
  const root = profile?.root || (current.startDirValid ? current.startDir : "") || "";
  const roots = Array.from(new Set([...(current.workspaces ?? []), ...(root ? [root] : [])]));
  const rootEl = $("cg-root");
  if (rootEl) {
    // Unit-test sandboxes fake selects without replaceChildren; fall back
    // to a plain value assignment there (real browsers take the full list).
    if (typeof rootEl.replaceChildren === "function") {
      choices(rootEl, [["", "—"], ...roots.map((v) => [v, v])], root);
    } else {
      rootEl.value = root;
    }
  }
  const cwdEl = $("cg-cwd");
  if (cwdEl && document.activeElement !== cwdEl)
    cwdEl.value = profile?.root === root ? profile?.cwd || root : root;
  const profileState = $("cg-profile-state");
  if (profileState) {
    profileState.textContent =
      setup && !setup.profileValid
        ? T("Profil eksik veya geçersiz")
        : profile?.tunnelId
          ? ""
          : T("Tünel kimliğini girin");
  }
  // Existing upstream profile: offer an explicit one-way import of the
  // tunnel ID only. Never auto-fills, never overwrites on mismatch. The
  // button arms only when the import can succeed (valid rooted profile,
  // empty managed tunnel ID); otherwise the hint alone explains the state.
  const upstream = setup?.upstream ?? null;
  const mismatch =
    !!upstream?.detected && !!profile?.tunnelId && profile.tunnelId !== upstream.tunnelId;
  const canImport =
    !!upstream?.detected && !profile?.tunnelId && setup?.profileValid === true && !!profile?.root;
  const upstreamEl = $("cg-upstream-state");
  if (upstreamEl) {
    if (mismatch) {
      upstreamEl.textContent = T("Farklı tünel kimliği kayıtlı");
    } else if (upstream?.detected && !profile?.tunnelId) {
      upstreamEl.textContent = T("Mevcut profil bulundu");
    } else {
      upstreamEl.textContent = "";
    }
  }
  const importEl = $("cg-import");
  if (importEl) importEl.disabled = busy || active || !canImport;
}
function setBusy(value) {
  busy = value;
  for (const el of all("main button, main input, main select")) el.disabled = value;
  if (!value && state) {
    statusView(state);
    syncProductControls(state.productUpdate);
  }
}
function renderWorkspaces() {
  // Single ordered workspace list: the first valid root is the start
  // directory. Stored order is shown exactly (no sorting); reorder with
  // the up/down buttons. Invalid entries stay visible and are never
  // silently widened to a fallback.
  const list = $("workspace-list");
  list.replaceChildren();
  if (state.workspaces.length === 0) {
    list.append(
      node("p", T("Henüz yetkili çalışma dizini yok; bağlanmak için önce ekleyin."), "muted"),
    );
  } else if (state.startDirValid === false) {
    list.append(node("p", T("İlk dizin geçersiz; bağlanmadan önce listeyi düzeltin."), "muted"));
  }
  state.workspaces.forEach((root, index) => {
    const row = node("div", undefined, "row");
    row.append(node("span", root, "path"));
    if (index === 0) {
      const badge = node("span", T("Başlangıç dizini"), "pill");
      badge.setAttribute("aria-label", T("Başlangıç dizini"));
      row.append(badge);
    }
    const up = button("↑", () => void moveWorkspace(index, -1), "secondary");
    up.setAttribute("aria-label", `${T("Yukarı taşı")}: ${root}`);
    up.disabled = index === 0;
    const down = button("↓", () => void moveWorkspace(index, 1), "secondary");
    down.setAttribute("aria-label", `${T("Aşağı taşı")}: ${root}`);
    down.disabled = index === state.workspaces.length - 1;
    const hasOverride =
      !!policyDraft &&
      !!policyDraft.overrides[root] &&
      Object.keys(policyDraft.overrides[root]).length > 0;
    if (hasOverride) {
      const badge = node("span", T("Özel"), "pill");
      badge.setAttribute("aria-label", T("Özel izin ayarı"));
      row.append(badge);
    }
    const editBtn = button(
      policyEditorRoot === root ? T("Kapat") : T("İzinleri düzenle"),
      () => void togglePolicyEditor(root),
      "secondary",
    );
    editBtn.setAttribute("aria-label", `${T("İzinleri düzenle")}: ${root}`);
    row.append(
      up,
      down,
      button(
        T("Sil"),
        () => {
          let message = `${T("Bu dizinin yetkisini kaldır?")}\n\n${root}`;
          const live = ["running", "starting"].includes(state.transport ?? "");
          const tunnelRoot = state.tunnelProfile?.root ?? null;
          if (live && (root === tunnelRoot || root === state.workspaces[0])) {
            message += `\n\n${T("Etkin bağlantı kesilecek.")}`;
          }
          if (hasOverride) {
            message += `\n\n${T("Özel izin ayarları da silinecek.")}`;
          }
          if (!window.confirm(message)) return;
          if (policyEditorRoot === root) policyEditorRoot = null;
          void patch({
            workspaces: state.workspaces.filter((w) => w !== root),
            expectedWorkspaces: state.workspaces,
          });
        },
        "danger",
      ),
      editBtn,
    );
    list.append(row);
    if (policyEditorRoot === root && policyDraft) list.append(buildOverrideEditor(root));
  });
  // Tunnel-root choices follow workspace changes. The datalist offers the
  // ordered roots only; there is no second default-CWD selector.
  $("recent-paths").replaceChildren(...state.workspaces.map((v) => option(v)));
}
async function togglePolicyEditor(root) {
  if (busy) return;
  if (policyEditorRoot === root) {
    policyEditorRoot = null;
    renderWorkspaces();
    return;
  }
  if (!policyDraft) {
    setBusy(true);
    try {
      if (!(await fetchPolicy())) {
        toast(T("İzin politikası kullanılamıyor"), "error");
        return;
      }
    } finally {
      setBusy(false);
    }
  }
  policyEditorRoot = root;
  renderWorkspaces();
}
function buildOverrideEditor(root) {
  const box = node("div", undefined, "card");
  const head = node("p", `${T("Özel izin ayarı")}: ${root}`, "muted");
  box.append(head);
  for (const cat of POLICY_CATS) {
    const current = policyDraft.overrides[root]?.[cat];
    const row = node("div", undefined, "row");
    row.append(node("span", policyCatName(cat)));
    const dec = node("select");
    dec.setAttribute("aria-label", `${policyCatName(cat)}: ${root}`);
    choices(
      dec,
      ["inherit", ...POLICY_DECISIONS].map((v) => [
        v,
        v === "inherit" ? T("Devral") : policyDecisionLabel(v),
      ]),
      current ? current.decision : "inherit",
    );
    const dur = node("select");
    dur.setAttribute("aria-label", `${policyCatName(cat)}: ${root}`);
    choices(
      dur,
      POLICY_DURATIONS.map((v) => [v, policyDurationLabel(v)]),
      current && current.decision === "allow" ? current.duration : "session",
    );
    const showDur = () => {
      dur.hidden = dec.value !== "allow";
    };
    showDur();
    dec.addEventListener("change", () => {
      if (dec.value === "inherit") setPolicyDraft(root, cat, "inherit");
      else if (dec.value === "allow") setPolicyDraft(root, cat, allowDraftEntry(dur.value));
      else setPolicyDraft(root, cat, { decision: dec.value });
      showDur();
      renderPolicyRows();
      renderWorkspaces();
    });
    dur.addEventListener("change", () => {
      if (dec.value === "allow") {
        setPolicyDraft(root, cat, allowDraftEntry(dur.value));
        renderPolicyRows();
      }
    });
    row.append(dec, dur);
    const live = root === policyLiveRoot && policyConnected ? policyLiveOf(cat) : null;
    const entry = current && current !== "inherit" ? current : null;
    row.append(node("span", policyEntryState(entry, live), "muted"));
    box.append(row);
  }
  box.append(node("p", T("Devral: genel ayarı kullanır."), "muted"));
  return box;
}
function moveWorkspace(index, delta) {
  const next = index + delta;
  if (next < 0 || next >= state.workspaces.length) return;
  const roots = [...state.workspaces];
  const [moved] = roots.splice(index, 1);
  roots.splice(next, 0, moved);
  // Reorder-only patch: same set, no fresh roots, so no confirmation flag;
  // the stale expectedWorkspaces baseline still guards races. The live
  // session root never moves: the backend disconnects an active tunnel
  // before applying any workspace change.
  void patch({ workspaces: roots, expectedWorkspaces: state.workspaces });
}
// The server validates startDir against the existing ordered access list.
// Persistent profile editing lives in Settings → ChatGPT (cg-* inputs,
// rendered by renderChatgpt from statusView); the overview keeps session
// toggles only, synced here.
function renderProfile() {
  // TASK-0152: no editable capability checkboxes remain in the UI. Stored
  // enableWrite/enableSearch ride along untouched via chatgptProfileValue
  // (pass-through); permission authority is the Permissions screen policy.
}
function matchingWorkspace(selected, roots, platform) {
  const normalize = (value) => {
    const clean = value.replaceAll("\\", "/").replace(/\/+$/, "");
    return platform === "win32" ? clean.toLowerCase() : clean;
  };
  const target = normalize(selected);
  const containing = roots.filter((root) => {
    const prefix = normalize(root);
    return target === prefix || target.startsWith(`${prefix}/`);
  });
  return containing.sort((a, b) => b.length - a.length)[0] ?? null;
}
function chatgptProfileValue() {
  const root = $("cg-root").value || null;
  const tunnelId = $("cg-tunnel-id").value.trim();
  // TASK-0152: capability flags are stored, never edited in the UI. Pass
  // the stored values through unchanged so saving the tunnel form cannot
  // widen or narrow tool capability as a side effect. `state` may be
  // unset in bare unit harnesses; stored flags then default to absent.
  const snapshot = typeof state !== "undefined" ? state : null;
  const stored = snapshot?.chatgpt?.profile ?? snapshot?.tunnelProfile ?? {};
  return {
    profile: $("cg-profile").value.trim() || "local-readonly",
    root,
    cwd: root ? $("cg-cwd").value.trim() || root : null,
    ...(tunnelId ? { tunnelId } : { tunnelId: null }),
    ...(stored.enableWrite === true ? { enableWrite: true } : {}),
    ...(stored.enableSearch === true ? { enableSearch: true } : {}),
  };
}
function renderRules() {
  const list = $("rule-list");
  list.replaceChildren();
  for (const rule of state.rules) {
    const row = node("div", undefined, "row");
    const enabled = node("input");
    enabled.type = "checkbox";
    enabled.checked = rule.enabled;
    enabled.setAttribute("aria-label", T("Etkin"));
    const pattern = node("input");
    pattern.value = rule.pattern;
    pattern.setAttribute("aria-label", T("Komut deseni"));
    const decision = decisionSelect(rule.decision);
    const update = () =>
      void patch({
        rules: state.rules.map((item) =>
          item.id === rule.id
            ? {
                ...item,
                enabled: enabled.checked,
                pattern: pattern.value,
                decision: decision.value,
              }
            : item,
        ),
        expectedRules: state.rules,
      });
    enabled.addEventListener("change", update);
    pattern.addEventListener("change", update);
    decision.addEventListener("change", update);
    row.append(
      enabled,
      pattern,
      decision,
      button(
        T("Sil"),
        () => {
          void patch({
            rules: state.rules.filter((item) => item.id !== rule.id),
            expectedRules: state.rules,
          });
        },
        "danger",
      ),
    );
    list.append(row);
  }
  const cats = $("categories");
  cats.replaceChildren();
  for (const category of ["read", "write", "network", "danger", "other"]) {
    const label = node("label");
    const select = decisionSelect(
      state.categories[category] ?? (category === "danger" ? "deny" : "ask"),
    );
    select.addEventListener("change", () => {
      const categories = Object.fromEntries(
        ["read", "write", "network", "danger", "other"].map((k) => [
          k,
          state.categories[k] ?? (k === "danger" ? "deny" : "ask"),
        ]),
      );
      categories[category] = select.value;
      void patch({ categories });
    });
    label.append(node("span", T(category)), select);
    cats.append(label);
  }
  choices(
    $("unknown"),
    ["deny", "ask", "allow"].map((v) => [v, T(v)]),
    state.unknownDecision,
  );
  choices(
    $("new-decision"),
    ["ask", "deny", "allow"].map((v) => [v, T(v)]),
    "ask",
  );
  $("external").checked = state.externalApproval;
}
function renderBranchChoices(pu) {
  if (
    productChannelDraft?.channel === "development" &&
    !productChannelDraft.branch &&
    currentProductBranch
  ) {
    productChannelDraft.branch = currentProductBranch;
  }
  const selected = productChannelDraft?.branch ?? pu?.developmentBranch ?? "";
  const branches = [
    ...new Set([currentProductBranch, selected, ...productBranchList].filter(Boolean)),
  ];
  const items = [
    ["", T("Dal seçin")],
    ...branches.map((branch) => [
      branch,
      branch === currentProductBranch ? `${branch} (${T("Mevcut dal")})` : branch,
    ]),
  ];
  const key = JSON.stringify(items);
  if (branchOptionsKey !== key) {
    choices($("pu-branch"), items, selected);
    branchOptionsKey = key;
  } else if ($("pu-branch").value !== selected) {
    $("pu-branch").value = selected;
  }
  $("pu-branch-status").textContent = branchListLoading
    ? T("Dallar yükleniyor")
    : branchListRemoteFailed
      ? T("Uzak dallar alınamadı; yerel liste gösteriliyor")
      : branches.length === 0
        ? T("Dal bulunamadı")
        : "";
}
async function refreshProductBranches(remote) {
  if (branchListLoading) return;
  branchListLoaded = true;
  branchListLoading = true;
  renderBranchChoices(state?.productUpdate);
  syncProductControls(state?.productUpdate);
  try {
    const result = await action({ op: "product-branches", remote });
    if (!result.ok || !Array.isArray(result.branches)) throw new Error(T("Dal bulunamadı"));
    productBranchList = result.branches.filter((value) => typeof value === "string");
    currentProductBranch = typeof result.current === "string" ? result.current : "";
    branchListRemoteFailed = result.remoteFailed === true;
  } catch {
    branchListRemoteFailed = true;
  } finally {
    branchListLoading = false;
    renderBranchChoices(state?.productUpdate);
    syncProductControls(state?.productUpdate);
  }
}
function syncProductControls(pu) {
  const channel = productChannelDraft?.channel ?? pu?.channel ?? $("pu-channel").value;
  $("pu-branch-row").hidden = channel !== "development";
  $("pu-save-channel").hidden = productChannelDraft === null;
  $("pu-save-channel").disabled =
    busy ||
    (channel === "development" && (branchListLoading || !productChannelDraft?.branch.trim()));
  $("pu-refresh-branches").disabled = busy || branchListLoading;
  $("update").disabled = busy || branchListLoading || !pu || productChannelDraft !== null;
  const canApply = Boolean(
    pu?.pendingActivation ||
      (pu?.candidate && (!pu.checkFailed || pu.checkFailed === "downgrade-needs-consent")),
  );
  // No channel carve-out here: development applies are authorized by the
  // dispatch layer (`stageDevelopmentCandidate` re-resolves the exact SHA +
  // exact-SHA CI gate at apply time and refuses on any NO-GO). A stale UI
  // hard-disable made that path unreachable from the panel; the status line
  // still explains the development requirement. (TASK-0133)
  $("pu-apply").disabled =
    busy || !pu || productChannelDraft !== null || !canApply || pu.actionInFlight;
  $("pu-rollback").disabled = busy || !pu?.previousSlot || pu.actionInFlight;
}
function productCheckReason(code) {
  return T(
    {
      "development-ci-not-green": "Geliştirme güncellemesi için CI başarılı olmalı",
      "development-ci-rate-limited": "CI sorgu sınırına ulaşıldı",
      "development-branch-not-found": "Geliştirme dalı bulunamadı",
      "no-stable-artifact": "Uygun kararlı sürüm paketi bulunamadı",
      "no-preview-artifact": "Uygun önizleme paketi bulunamadı",
      "distribution-pending": "Güncelleme kaynağına erişilemiyor",
      current: "Güncel",
    }[code] ?? "Güncelleme sonucu için kayıtları inceleyin",
  );
}
function developmentCiText(observed) {
  if (observed.rateLimited) return T("CI sorgu sınırına ulaşıldı");
  return T(
    {
      success: "CI başarılı",
      failure: "CI başarısız",
      queued: "CI bekliyor",
    }[observed.ciStatus] ?? "CI sonucu bulunamadı",
  );
}
function renderProduct(pu) {
  if (!pu) {
    $("pu-status").textContent = "—";
    syncProductControls(pu);
    return;
  }
  $("auto-update").checked = pu.autoUpdate === true;
  $("pu-channel").value = productChannelDraft?.channel ?? pu.channel;
  renderBranchChoices(pu);
  if ((productChannelDraft?.channel ?? pu.channel) === "development" && !branchListLoaded) {
    void refreshProductBranches(false);
  }
  $("pu-interval").value = String(pu.autoIntervalHours ?? 24);
  renderIntervalOptions();
  $("pu-autorestart").checked = pu.autoRestart === true;
  const channelText = T(
    { stable: "Kararlı", preview: "Önizleme", development: "Geliştirme" }[pu.channel] ?? pu.channel,
  );
  const installationText = T(
    {
      "source-checkout": "Kaynak kod kurulumu",
      managed: "Yönetilen kurulum",
    }[pu.installationKind] ?? "Kurulum türü bilinmiyor",
  );
  const parts = [`${pu.version} · ${channelText} · ${installationText}`];
  if (pu.localCheckoutCommit)
    parts.push(`${T("Yerel commit")}: ${pu.localCheckoutCommit.slice(0, 12)}`);
  if (pu.candidate) {
    parts.push(
      `${T("Aday")}: ${pu.candidate.tag || pu.candidate.commit.slice(0, 12)}${pu.candidate.downgrade ? " (downgrade)" : ""}`,
    );
  }
  if (pu.developmentObservation) {
    const observed = pu.developmentObservation;
    parts.push(`${T("Uzak commit")}: ${observed.commit.slice(0, 12)}`);
    if (pu.localCheckoutCommit === observed.commit) parts.push(T("Yerel Git güncel"));
    parts.push(developmentCiText(observed));
  } else if (pu.checkFailed) {
    parts.push(productCheckReason(pu.checkFailed));
  }
  if (pu.lastCheck) parts.push(`${T("Son kontrol")}: ${fmtTime(pu.lastCheck.at)}`);
  if (pu.pendingActivation) parts.push(`${T("Hazır")}: ${pu.pendingActivation}`);
  else if (pu.activeSlot) parts.push(`${T("Etkin")}: ${pu.activeSlot}`);
  if (pu.previousSlot) parts.push(`${T("Önceki")}: ${pu.previousSlot}`);
  if (pu.legacyLocalPrepareAuto) parts.push(T("Yerel hazırlık otomatik: açık (yalnızca yerel)"));
  if (pu.channel === "development") {
    parts.push(T("Geliştirme sürümünü uygulamak için paketleme ve yeniden başlatma doğrulanmalı"));
  }
  $("pu-status").textContent = parts.join(" · ");
  syncProductControls(pu);
}
function renderApprovals(current) {
  const list = $("approval-list");
  list.replaceChildren();
  for (const item of current.approvals ?? []) {
    const row = node("div", undefined, "row");
    const detail = node("div", undefined, "path");
    detail.append(node("strong", item.action), node("p", item.target), node("small", item.preview));
    row.append(
      detail,
      button(T("Reddet"), () => void run({ op: "deny-approval", id: item.id }), "danger"),
    );
    list.append(row);
  }
  if (!list.children.length) list.append(node("p", T("Bekleyen işlem yok."), "muted"));
  // Phase-2: audit entries render on the Audit page via `audit-read`
  // (renderAuditList); the snapshot `audit` preview stays unused here.
}
function renderPreferences() {
  choices(
    $("language"),
    [["system", T("system")], ...Object.entries(state.ui.languages)],
    state.languageSetting,
  );
  $("theme").value = state.theme;
  choices(
    $("time-format"),
    [
      ["system", T("Sistem (dil varsayılanı)")],
      ["12h", T("12 saat")],
      ["24h", T("24 saat")],
    ],
    timeFormatPref(),
  );
  $("approvalSound").value = state.approvalSound ?? "chime";
  $("alertSound").checked = state.alertSound !== false;
  $("sound-url").value = state.customSoundUrl ?? "";
  // Basename-only display for file uploads (never a path); URL imports keep
  // showing the URL field above. Text only, no markup.
  const soundName = $("sound-name");
  if (soundName) {
    soundName.textContent = state.customSoundName ? state.customSoundName : "";
  }
  syncSoundPreview();
  $("autostart").checked = state.autostart;
  const info = $("system-info");
  info.replaceChildren();
  for (const [name, value] of [
    ["Uygulama", state.productVersion],
    ["Durum dizini", state.stateDir],
    ["Yerel işlem", state.brokerDir],
    ["Yerel onay", state.approvalEngine ?? "—"],
  ]) {
    info.append(node("dt", T(name)), node("dd", value));
  }
}
function render() {
  document.documentElement.lang = state.language;
  document.documentElement.dataset.theme = state.theme;
  for (const item of all("[data-t]")) item.textContent = T(item.dataset.t);
  $("version").textContent = `v${state.productVersion}`;
  for (const button of all(".nav")) {
    button.title = button.textContent;
    button.setAttribute("aria-label", button.textContent);
  }
  renderSidebarToggle();
  renderWorkspaces();
  renderProfile();
  renderPolicyRows();
  renderRules();
  renderPreferences();
  renderProduct(state.productUpdate);
  renderApprovals(state);
  statusView(state);
  $("loading").hidden = true;
  $("content").hidden = false;
  go(page);
}
async function run(input, after) {
  if (busy) return false;
  setBusy(true);
  try {
    const result = await action(input);
    if (after) after(result);
    // Keep the policy base fresh after every local action so the
    // draft-vs-server stale check sees external changes promptly.
    // Drafts are never overwritten here (fetchPolicy adopts only when
    // clean). fetchPolicy never rejects; unavailability is reported by
    // the policy screen itself.
    void fetchPolicy().then(
      () => {},
      () => {},
    );
    if (input.op === "quit") {
      toast(T("Kapalı"), "success");
      $("content").hidden = true;
      return true;
    }
    state = await requestState();
    render();
    // Failure never shows success: this toast only runs after both the
    // action and the follow-up state fetch succeed. Rapid autosaves share
    // one coalesced toast instead of stacking.
    const coalesceKey = input.op === "settings" ? "autosave" : undefined;
    if (input.op === "product-check" && result?.developmentObservation) {
      const observed = result.developmentObservation;
      const passed = observed.ciStatus === "success" && !observed.rateLimited;
      toast(
        T(passed ? "Dal kontrol edildi" : "Dal kontrol edildi; CI henüz başarılı değil"),
        passed ? "success" : "warning",
      );
      return true;
    }
    if (input.op === "product-check" && result?.code === "current") {
      toast(T("Güncel"), "success");
      return true;
    }
    if (result?.ok === false) {
      toast(
        `${T(input.op === "product-check" ? "Güncelleme kontrolü engellendi" : "Güncelleme uygulanmadı")}: ${productCheckReason(result.code)}`,
        "error",
      );
      return false;
    }
    if (input.op === "connect") toast(T("Süreç çalışıyor"), "success");
    else if (input.op === "product-check") toast(T("Güncelleme kontrolü tamamlandı"), "success");
    else toast(T("Ayarlar kaydedildi."), "success", coalesceKey ? { coalesceKey } : undefined);
    lastPollError = "";
    return true;
  } catch (error) {
    toast(error.message, "error");
    return false;
  } finally {
    setBusy(false);
  }
}
function patch(value) {
  return run({ op: "settings", patch: value });
}
async function saveWorkspace(value) {
  const chosen = (value ?? "").trim();
  if (!chosen) return;
  if (!window.confirm(`${T("Bu dizine erişim yetkisi ver?")}\n\n${chosen}`)) return;
  if (state.workspaces.includes(chosen)) {
    $("workspace-path").value = "";
    return;
  }
  const roots = [...state.workspaces, chosen];
  if (
    await patch({
      workspaces: roots,
      expectedWorkspaces: state.workspaces,
      newRootsConfirmed: true,
    })
  ) {
    $("workspace-path").value = "";
  }
}
async function browse(start) {
  if (busy) return null;
  setBusy(true);
  try {
    const result = await action({ op: "pick-folder", start: start || null });
    return result.path ?? null;
  } catch (error) {
    toast(error.message, "error");
    return null;
  } finally {
    setBusy(false);
  }
}
async function refresh() {
  if (busy) return;
  try {
    state = await requestState();
    await fetchPolicy().catch(() => false);
    render();
    clearToasts();
    lastPollError = "";
  } catch (error) {
    toast(error.message, "error");
  }
}
async function init() {
  const fragment = location.hash.slice(1);
  const [ticket, initial] = fragment.split(":");
  history.replaceState(null, "", "/");
  if (initial && $(`page-${initial}`)) page = initial;
  if (/^[a-f0-9]{64}$/.test(ticket ?? "")) {
    const response = await fetch("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticket }),
    });
    if (!response.ok) throw new Error(T("Open the panel from the ACKit tray."));
    session = (await response.json()).session;
    sessionStorage.setItem("ackit-panel-session", session);
  } else {
    session = sessionStorage.getItem("ackit-panel-session") ?? "";
  }
  if (!session) throw new Error(T("Open the panel from the ACKit tray."));
  state = await requestState();
  render();
  setInterval(async () => {
    if (busy || $("content").hidden) return;
    try {
      const current = await requestState();
      if (busy) return;
      statusView(current);
      renderApprovals(current);
      renderProduct(current.productUpdate);
      // Phase-2 logs/audit (task-5): visible-tab-only polling. The snapshot
      // never carries entries; a quiet tail refresh runs only for the open
      // Logs/Audit tab while the document is visible. Errors toast once per
      // tab visit; leaving the tab resets the guard (no stale suppression).
      if (!document.hidden && (page === "logs" || page === "audit")) {
        void refreshVisibleLogsQuiet();
      }
      // Keep permission/editor baselines until an explicit refresh or save.
      // The ChatGPT setup snapshot rides along so the overview readiness
      // and the ChatGPT page stay fresh without touching editor baselines.
      state = {
        ...state,
        running: current.running,
        ready: current.ready,
        transport: current.transport,
        pending: current.pending,
        statusMessage: current.statusMessage,
        credentialStored: current.credentialStored,
        readGrantUntil: current.readGrantUntil,
        readGrantSession: current.readGrantSession,
        fileGrantUntil: current.fileGrantUntil,
        fileGrantSession: current.fileGrantSession,
        docGrantUntil: current.docGrantUntil,
        docGrantSession: current.docGrantSession,
        searchGrantUntil: current.searchGrantUntil,
        searchGrantSession: current.searchGrantSession,
        productUpdate: current.productUpdate,
        chatgpt: current.chatgpt,
      };
      lastPollError = "";
    } catch {
      // No re-show on poll: the same connection failure toasts once until
      // cleared (tab switch, dismiss, or a successful fetch).
      const message = T("Local connection unavailable. Reopen from the ACKit tray.");
      if (lastPollError !== message) {
        lastPollError = message;
        toast(message, "error");
      }
    }
  }, 2500);
}
for (const b of all(".nav")) b.addEventListener("click", () => go(b.dataset.page));
function renderSidebarToggle() {
  const toggle = $("sidebar-toggle");
  const compact = document.body?.dataset.sidebar === "compact";
  toggle.textContent = T(compact ? "Menüyü genişlet" : "Menüyü daralt");
  toggle.setAttribute("aria-expanded", String(!compact));
  toggle.setAttribute("aria-label", toggle.textContent);
}
$("sidebar-toggle").addEventListener("click", () => {
  if (!document.body) return;
  const compact = document.body.dataset.sidebar !== "compact";
  document.body.dataset.sidebar = compact ? "compact" : "expanded";
  for (const group of all(".nav-group")) group.open = true;
  renderSidebarToggle();
});
$("refresh").addEventListener("click", () => void refresh());
for (const op of ["start", "stop", "restart"])
  $(op).addEventListener("click", () => void run({ op }));
$("update").addEventListener("click", () => void run({ op: "product-check" }));
$("quit").addEventListener("click", () => {
  if (window.confirm(T("ACKit tamamen kapatılsın mı?"))) void run({ op: "quit" });
});
$("disconnect").addEventListener("click", () => void run({ op: "disconnect" }));
on("manage-permissions", "click", () => go("permissions"));
on("policy-apply", "click", () => void applyPolicy());
on("policy-discard", "click", () => void discardPolicy());
// TASK-0152: Connect carries no grant draft. Permission policy is
// connection-independent: previously approved policy applies without
// re-confirmation, armed one-time session preferences activate on connect,
// and nothing here re-prompts.
$("connect").addEventListener("click", () => {
  void run({ op: "connect" });
});
on("open-chatgpt", "click", () => go("chatgpt"));
on("cg-connect", "click", () => {
  const input = $("cg-credential");
  const secret = input ? input.value : "";
  if (input) input.value = "";
  const rememberEl = $("cg-remember");
  // The typed form rides along in the same explicit action: no
  // typed-but-unsaved profile is silently ignored on connect.
  void run({
    op: "connect",
    profile: chatgptProfileValue(),
    credential: secret || undefined,
    remember: rememberEl ? rememberEl.checked === true : false,
  });
});
// Settings → ChatGPT: client lifecycle (explicit only, never automatic).
on("cg-check", "click", () =>
  run({ op: "client-check" }, (result) => {
    if (result?.client?.state === "ready") toast(T("İstemci doğrulandı"), "success");
  }),
);
on("cg-redetect", "click", () =>
  run({ op: "client-check" }, (result) => {
    if (result?.client?.state === "ready") toast(T("İstemci doğrulandı"), "success");
  }),
);
on("cg-install", "click", () =>
  run({ op: "client-install" }, (result) => {
    if (result?.ok) toast(T(result.reused ? "İstemci doğrulandı" : "İstemci kuruldu"), "success");
  }),
);
on("cg-select", "click", () => {
  const input = $("cg-client-path");
  const value = input ? input.value.trim() : "";
  if (!value) {
    toast(T("İstemci yolu"), "error");
    return;
  }
  void run({ op: "client-select", path: value });
});
on("cg-save", "click", () => {
  void patch({ tunnelProfile: chatgptProfileValue() });
});
on("cg-init", "click", () => {
  // A typed key rides along for this verification only (memory-only, never
  // persisted here); otherwise the vault key is used, if one is stored.
  const input = $("cg-credential");
  const secret = input ? input.value : "";
  if (input) input.value = "";
  return run({ op: "profile-init", credential: secret || undefined }, (result) => {
    if (result?.ok) toast(T(result.reused ? "Profil doğrulandı" : "Profil oluşturuldu"), "success");
  });
});
on("cg-import", "click", () =>
  run({ op: "profile-import" }, (result) => {
    if (result?.ok && result?.imported) toast(T("İçe aktarıldı"), "success");
  }),
);
on("cg-forget", "click", () => {
  void openForgetFlow();
});
// Guarded credential delete (Phase-2): secondary dangerous action behind an
// accessible modal + typed locale phrase from the same catalog + server
// single-use challenge. Button stays disabled until the NFC-normalized input
// exactly matches the expected phrase. Enter confirms only when enabled
// (otherwise it cancels), backdrop/Esc always cancel. Tokens are never
// logged; the confirmation input is cleared on every close/submit.
let forgetChallenge = null;
function normPhrase(value) {
  try {
    return (value ?? "").normalize("NFC");
  } catch {
    return String(value ?? "");
  }
}
function forgetExpected() {
  return forgetChallenge?.phrase ?? T("ANAHTARI SİL");
}
function syncForgetConfirm() {
  const input = $("forget-confirm-input");
  const btn = $("forget-confirm");
  if (!input || !btn) return;
  btn.disabled = normPhrase(input.value) !== normPhrase(forgetExpected());
}
function openForgetModal(challenge) {
  forgetChallenge = challenge;
  const backdrop = $("forget-modal-backdrop");
  if (!backdrop) return;
  const expected = $("forget-expected");
  if (expected) expected.textContent = forgetExpected();
  const input = $("forget-confirm-input");
  if (input) {
    input.value = "";
    input.disabled = false;
  }
  const error = $("forget-error");
  if (error) {
    error.textContent = "";
    error.hidden = true;
  }
  syncForgetConfirm();
  backdrop.hidden = false;
  if (input && typeof input.focus === "function") {
    try {
      input.focus();
    } catch {
      /* focus is best-effort */
    }
  }
}
function closeForgetModal() {
  forgetChallenge = null;
  const backdrop = $("forget-modal-backdrop");
  const input = $("forget-confirm-input");
  if (input) input.value = "";
  const error = $("forget-error");
  if (error) {
    error.textContent = "";
    error.hidden = true;
  }
  if (backdrop) backdrop.hidden = true;
}
async function openForgetFlow() {
  if (busy || !state?.credentialStored) return;
  if (["running", "starting"].includes(state.transport ?? "")) {
    toast(T("Bağlantı yalnızca açık onay ile başlatılır."), "error");
    return;
  }
  setBusy(true);
  try {
    const challenge = await action({
      op: "forget-credential-challenge",
      language: state.language,
    });
    if (
      !challenge ||
      typeof challenge.challengeId !== "string" ||
      typeof challenge.phrase !== "string"
    ) {
      throw new Error(T("Yerel işlem başarısız"));
    }
    openForgetModal(challenge);
  } catch (error) {
    toast(error.message, "error");
  } finally {
    setBusy(false);
  }
}
async function confirmForgetFlow() {
  const btn = $("forget-confirm");
  if (!btn || btn.disabled || busy || !forgetChallenge) return;
  const input = $("forget-confirm-input");
  const confirmation = input ? input.value : "";
  const challengeId = forgetChallenge.challengeId;
  if (input) input.value = "";
  setBusy(true);
  try {
    await action({ op: "forget-credential", challengeId, confirmation });
    const next = await requestState();
    state = next;
    render();
    // Success is verified before toasting: the follow-up state must show no
    // stored credential, otherwise the success path never runs.
    if (next?.credentialStored) throw new Error(T("Yerel işlem başarısız"));
    closeForgetModal();
    toast(T("Ayarlar kaydedildi."), "success");
    lastPollError = "";
  } catch (error) {
    const message = error.message || T("Yerel işlem başarısız");
    const box = $("forget-error");
    if (box) {
      box.textContent = message;
      box.hidden = false;
    }
    closeForgetModal();
    toast(message, "error");
  } finally {
    setBusy(false);
  }
}
try {
  const forgetInput = $("forget-confirm-input");
  if (forgetInput) {
    forgetInput.addEventListener("input", () => {
      const box = $("forget-error");
      if (box) {
        box.textContent = "";
        box.hidden = true;
      }
      syncForgetConfirm();
    });
    forgetInput.addEventListener("keydown", (event) => {
      if (event?.key === "Enter") {
        if ($("forget-confirm") && !$("forget-confirm").disabled) void confirmForgetFlow();
        else closeForgetModal();
      } else if (event?.key === "Escape") closeForgetModal();
    });
  }
  const forgetOk = $("forget-confirm");
  if (forgetOk) forgetOk.addEventListener("click", () => void confirmForgetFlow());
  const forgetCancel = $("forget-cancel");
  if (forgetCancel) forgetCancel.addEventListener("click", () => closeForgetModal());
  const forgetBackdrop = $("forget-modal-backdrop");
  if (forgetBackdrop) {
    forgetBackdrop.addEventListener("click", (event) => {
      if (event?.target === forgetBackdrop) closeForgetModal();
    });
  }
  if (typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("keydown", (event) => {
      const backdrop = typeof $ === "function" ? $("forget-modal-backdrop") : null;
      if (event?.key === "Escape" && backdrop && !backdrop.hidden) closeForgetModal();
    });
  }
} catch {
  /* modal wiring is best-effort in unit-test sandboxes */
}
// Settings → ChatGPT owns persistent profile editing (cg-* inputs); the
// overview keeps session toggles that patch through the same profile.
on("cg-root", "change", () => {
  const rootEl = $("cg-root");
  const cwdEl = $("cg-cwd");
  if (rootEl && cwdEl) cwdEl.value = rootEl.value;
  void patch({ tunnelProfile: chatgptProfileValue() });
});
for (const id of ["cg-profile", "cg-tunnel-id", "cg-cwd"])
  on(id, "change", () => void patch({ tunnelProfile: chatgptProfileValue() }));
$("add-workspace").addEventListener("click", () => void saveWorkspace($("workspace-path").value));
$("browse-workspace").addEventListener("click", async () => {
  const selected = await browse($("workspace-path").value);
  if (selected) {
    $("workspace-path").value = selected;
    await saveWorkspace(selected);
  }
});
$("unknown").addEventListener("change", () => void patch({ unknownDecision: $("unknown").value }));
$("external").addEventListener(
  "change",
  () => void patch({ externalApproval: $("external").checked }),
);
$("add-rule").addEventListener("click", async () => {
  const pattern = $("new-pattern").value.trim();
  if (!pattern) return;
  const rule = {
    id: crypto.randomUUID().replaceAll("-", ""),
    pattern,
    decision: $("new-decision").value,
    enabled: true,
  };
  if (await patch({ rules: [...state.rules, rule], expectedRules: state.rules }))
    $("new-pattern").value = "";
});
// Phase-3 sound upload + single-play preview (task-6). Upload reads the
// chosen file locally (no server-side path open) and posts basename +
// base64 bytes to the authed `upload-sound` action; only an explicit click
// imports. Preview plays through one shared Audio element: starting a new
// preview stops the previous one (no overlap), replay re-creates it, mute
// plays nothing, and preview never touches the broker (no side-effects).
let previewAudio = null;
let previewPlaying = false;
function stopSoundPreview() {
  previewPlaying = false;
  const label = $("preview-sound");
  if (label) label.textContent = T("Sesi önizle");
  if (previewAudio) {
    try {
      previewAudio.pause();
    } catch {
      /* best-effort teardown */
    }
    try {
      const src = previewAudio.src;
      previewAudio.removeAttribute("src");
      if (src?.startsWith("blob:") && typeof URL !== "undefined" && URL.revokeObjectURL) {
        URL.revokeObjectURL(src);
      }
    } catch {
      /* best-effort teardown */
    }
    previewAudio = null;
  }
}
function syncSoundPreview() {
  const btn = $("preview-sound");
  if (!btn) return;
  btn.textContent = previewPlaying ? T("Durdur") : T("Sesi önizle");
}
async function playSoundPreview() {
  // Toggle: a second click while playing stops instead of overlapping.
  if (previewPlaying) {
    stopSoundPreview();
    return;
  }
  if (busy) return;
  // Mute always mutes: an `off` selection never produces audio.
  if (($("approvalSound")?.value ?? state?.approvalSound ?? "chime") === "off") {
    toast(T("Ses kapatıldı"), "info");
    return;
  }
  setBusy(true);
  try {
    const res = await action({ op: "preview-sound" });
    if (!res?.wave) {
      toast(
        T(
          res?.muted
            ? "Ses kapatıldı"
            : res?.unavailable
              ? "Özel ses hazır değil"
              : "Önizleme kullanılamıyor",
        ),
        "error",
      );
      return;
    }
    stopSoundPreview();
    const audio = new Audio(`data:audio/wav;base64,${res.wave}`);
    previewAudio = audio;
    previewPlaying = true;
    syncSoundPreview();
    audio.addEventListener("ended", () => stopSoundPreview());
    audio.addEventListener("error", () => {
      stopSoundPreview();
      toast(T("Önizleme kullanılamıyor"), "error");
    });
    await audio.play();
  } catch (error) {
    stopSoundPreview();
    toast(error.message, "error");
  } finally {
    setBusy(false);
  }
}
$("import-sound").addEventListener("click", () => {
  const url = $("sound-url").value.trim();
  if (url) void run({ op: "import-sound", url });
});
const previewBtn = $("preview-sound");
if (previewBtn) previewBtn.addEventListener("click", () => void playSoundPreview());
const uploadBtn = $("upload-sound");
if (uploadBtn)
  uploadBtn.addEventListener("click", () => {
    const picker = $("sound-file");
    const file = picker?.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast(T("Dosya çok büyük (en fazla 2 MiB)"), "error");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      const comma = dataUrl.indexOf(",");
      const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : "";
      if (!base64) {
        toast(T("Önizleme kullanılamıyor"), "error");
        return;
      }
      if (picker) picker.value = "";
      void run({ op: "upload-sound", name: file.name, data: base64 });
    };
    reader.onerror = () => toast(T("Önizleme kullanılamıyor"), "error");
    reader.readAsDataURL(file);
  });
$("alertSound").addEventListener(
  "change",
  () => void patch({ alertSound: $("alertSound").checked }),
);
for (const id of ["language", "theme", "approvalSound"])
  $(id).addEventListener("change", () => void patch({ [id]: $(id).value }));
// Server-persisted display preference (`timeFormat` via settings patch,
// validated by normalizeUiPrefs, exposed in the settings/panel snapshot).
// Instant re-render via optimistic state + render(); the patch toasts
// success/failure and re-syncs from the server on rejection so the select
// never sticks on a value the server refused.
$("time-format").addEventListener("change", () => {
  const value = $("time-format").value;
  try {
    localStorage.setItem("ackit-time-format", value);
  } catch {
    /* private mode: keep session-only */
  }
  if (state) {
    state.timeFormat = value;
    render();
  }
  void patch({ timeFormat: value }).then((ok) => {
    if (!ok) {
      void requestState()
        .then((fresh) => {
          state = fresh;
          render();
        })
        .catch(() => {});
    }
  });
});
$("autostart").addEventListener("change", () => void patch({ autostart: $("autostart").checked }));
$("auto-update").addEventListener(
  "change",
  () => void run({ op: "product-auto", autoUpdate: $("auto-update").checked }),
);
$("pu-channel").addEventListener("change", () => {
  productChannelDraft = {
    channel: $("pu-channel").value,
    branch: $("pu-branch").value,
  };
  syncProductControls(state?.productUpdate);
  if (productChannelDraft.channel === "development") {
    renderBranchChoices(state?.productUpdate);
    void refreshProductBranches(true);
  }
});
$("pu-refresh-branches").addEventListener("click", () => void refreshProductBranches(true));
$("pu-branch").addEventListener("change", () => {
  if ($("pu-channel").value !== "development") return;
  productChannelDraft = { channel: "development", branch: $("pu-branch").value };
  syncProductControls(state?.productUpdate);
});
$("pu-save-channel").addEventListener("click", () => {
  if (!productChannelDraft) return;
  const { channel, branch } = productChannelDraft;
  if (channel === "development" && !branch.trim()) {
    toast(T("Geliştirme dalı seçin"), "error");
    return;
  }
  void run(
    {
      op: "product-channel",
      channel,
      ...(channel === "development" ? { branch: branch.trim() } : {}),
    },
    (result) => {
      if (result.ok === true) productChannelDraft = null;
    },
  );
});
$("pu-interval").addEventListener(
  "change",
  () =>
    void run({
      op: "product-auto",
      autoUpdate: $("auto-update").checked,
      autoIntervalHours: Number($("pu-interval").value),
    }),
);
$("pu-autorestart").addEventListener(
  "change",
  () =>
    void run({
      op: "product-auto",
      autoUpdate: $("auto-update").checked,
      autoRestart: $("pu-autorestart").checked,
    }),
);
$("pu-apply").addEventListener("click", () => {
  const candidate = state.productUpdate?.candidate;
  const detail = candidate ? `\n\n${candidate.tag} (${candidate.channel})` : "";
  if (!window.confirm(`${T("Güncelle ve yeniden başlat")}${detail}`)) return;
  const input = { op: "product-apply-restart" };
  if (candidate?.downgrade) {
    if (!window.confirm(T("Sürüm düşürme onayı gerekli, yine de devam edilsin mi?"))) return;
    input.allowDowngrade = true;
  }
  void run(input);
});
$("pu-rollback").addEventListener("click", () => {
  if (!state.productUpdate?.previousSlot) return;
  if (window.confirm(`${T("Önceki sürüme dön")}\n\n${state.productUpdate.previousSlot}`))
    void run({ op: "product-rollback" });
});
// Phase-2 logs/audit views + clear (task-5; the credential-delete modal owns
// the forget-button section — keep this block separate). Bounded 100/page
// tail reads with search/filters, manual refresh, follow toggle,
// visible-tab-only polling with per-tab error-guard cleanup, textContent-only
// rows with expandable details, and per-source clear with typed confirmation
// + backend challenge. UTC instants render via fmtTime (local timezone).
const LOGS_PAGE_SIZE = 100;
const logsUi = { entries: [], page: 1, loading: false, corrupt: 0, truncated: false };
const auditUi = { entries: [], page: 1, loading: false, corrupt: 0, truncated: false };
let lastLogsError = "";
let lastLogsErrorPage = "";
let clearCtx = null;
function logsNote(message, tab) {
  // One toast per failure per tab visit; leaving the tab resets the guard.
  if (lastLogsError === message && lastLogsErrorPage === tab) return;
  lastLogsError = message;
  lastLogsErrorPage = tab;
  toast(message, "error");
}
function logsForget(tab) {
  if (lastLogsErrorPage === tab || lastLogsErrorPage === "") {
    lastLogsError = "";
    lastLogsErrorPage = "";
  }
}
function normalizeClearPhrase(value) {
  try {
    return String(value).normalize("NFC");
  } catch {
    return String(value);
  }
}
function dateInputToUtc(value, endOfDay) {
  const raw = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return undefined;
  const time = Date.parse(`${raw}T${endOfDay ? "23:59:59" : "00:00:00"}`);
  if (!Number.isSafeInteger(time)) return undefined;
  return new Date(time).toISOString();
}
function entryDetailText(entry) {
  return [
    `utc: ${entry.timeEstimated ? T("Kesin zaman bilinmiyor") : entry.utc || "—"}`,
    `level: ${entry.level || "—"}`,
    `source: ${entry.source || "—"}`,
    `event: ${entry.event || "—"}`,
    ...(entry.outcome ? [`outcome: ${entry.outcome}`] : []),
    "",
    entry.message || "",
  ]
    .join("\n")
    .slice(0, 4000);
}
const logLabels = {
  debug: "Hata ayıklama",
  info: "Bilgi",
  warn: "Uyarı",
  error: "Hata",
  resident: "Yerel işlem",
  desktop: "Masaüstü",
  updater: "Güncelleyici",
  tunnel: "Tünel",
  native: "Yerel pencere",
  mcp: "MCP",
  broker: "Onay aracısı",
  opened: "Başlatıldı",
  requested: "Onay istendi",
  decided: "Karar verildi",
  canceled: "İptal edildi",
  closed: "Kapatıldı",
  "DOCUMENT WRITE": "Belge yazma",
  "WRITE FILE": "Dosya yazma",
  "READ FILE": "Dosya okuma",
  "MOVE FILE": "Dosya taşıma",
  SEARCH: "Arama",
  "ACKIT SESSION": "Oturum işlemi",
  "LIST SESSIONS": "Oturumları listele",
  once: "Bir kez izin verildi",
  deny: "Reddedildi",
};
function logLabel(value) {
  return Object.hasOwn(logLabels, value) ? T(logLabels[value]) : value;
}
function entrySummary(entry) {
  const text = entry.message || entry.event || "—";
  return entry.source === "broker" ? text.split(" · ").map(logLabel).join(" · ") : text;
}
function entryRow(entry) {
  // textContent only — log/audit content never becomes markup.
  const row = node("button", undefined, "row log-row");
  row.type = "button";
  const level = node("span", logLabel(entry.outcome || entry.level || "info"), "tag");
  level.dataset.level = entry.level || "info";
  row.append(
    node(
      "span",
      entry.timeEstimated ? T("Kesin zaman bilinmiyor") : entry.utc ? fmtTime(entry.utc) : "—",
      "log-time",
    ),
  );
  row.append(level, node("span", logLabel(entry.source || "—"), "log-source"));
  row.append(node("span", entrySummary(entry), "log-summary"));
  row.append(node("span", "›", "log-chevron"));
  const detail = node("pre", entryDetailText(entry), "log detail");
  const key = JSON.stringify([entry.utc, entry.source, entry.event, entry.message]);
  detail.hidden = !expandedLogRows.has(key);
  row.append(detail);
  row.setAttribute("aria-expanded", String(!detail.hidden));
  row.setAttribute("aria-label", `${T("Ayrıntı")}: ${entrySummary(entry)}`);
  row.addEventListener("click", () => {
    detail.hidden = !detail.hidden;
    if (detail.hidden) expandedLogRows.delete(key);
    else {
      if (expandedLogRows.size >= 100) expandedLogRows.clear();
      expandedLogRows.add(key);
    }
    row.setAttribute("aria-expanded", String(!detail.hidden));
  });
  return row;
}
const expandedLogRows = new Set();
const logRenderKeys = new Map();
function renderPageInto(box, listId, prevId, nextId, pageId, stateId, pillId, followId) {
  const list = $(listId);
  const total = box.entries.length;
  const pages = Math.max(1, Math.ceil(total / LOGS_PAGE_SIZE));
  if (box.page > pages) box.page = pages;
  if (box.page < 1) box.page = 1;
  const visible = [...box.entries]
    .reverse()
    .slice((box.page - 1) * LOGS_PAGE_SIZE, box.page * LOGS_PAGE_SIZE);
  const key = JSON.stringify([state?.language, timeFormatPref(), visible]);
  if (logRenderKeys.get(listId) !== key) {
    list.replaceChildren(...visible.map(entryRow));
    logRenderKeys.set(listId, key);
  }
  $(prevId).disabled = busy || box.page <= 1;
  $(nextId).disabled = busy || box.page >= pages;
  $(pageId).textContent = `${T("Sayfa")} ${box.page}/${pages} · ${total}`;
  if (total === 0 && !box.loading) $(stateId).textContent = T("Kayıt bulunamadı.");
  else if (total > 0) {
    const parts = [];
    if (box.truncated) parts.push("…");
    if (box.corrupt > 0) parts.push(`${box.corrupt} × ${T("Bozuk satır")}`);
    $(stateId).textContent = parts.join(" · ");
  }
  const follow = $(followId);
  if (follow) $(pillId).textContent = follow.checked ? T("Otomatik izle") : T("Yenile");
  renderClearedLine();
}
function renderLogList() {
  renderPageInto(
    logsUi,
    "log-list",
    "logs-prev",
    "logs-next",
    "logs-page",
    "logs-state",
    "logs-follow-pill",
    "logs-follow",
  );
}
function renderAuditList() {
  renderPageInto(
    auditUi,
    "audit-list",
    "audit-prev",
    "audit-next",
    "audit-page",
    "audit-state",
    "audit-follow-pill",
    "audit-follow",
  );
}
function renderClearedLine() {
  const last = state ? state.lastCleared : null;
  const text = last?.utc
    ? `${T("Son temizleme")}: ${fmtTime(last.utc)} (${last.source || "—"})`
    : "";
  const logs = $("logs-cleared");
  const audit = $("audit-cleared");
  if (logs) logs.textContent = text;
  if (audit) audit.textContent = text;
}
async function fetchLogs(manual) {
  if (logsUi.loading || busy) return;
  logsUi.loading = true;
  if (manual) $("logs-state").textContent = T("Yükleniyor…");
  try {
    const res = await action({
      op: "logs-read",
      limit: LOGS_PAGE_SIZE,
      level: $("logs-level").value || undefined,
      source: $("logs-source").value || undefined,
      event: $("logs-event").value.trim() || undefined,
      text: $("logs-text").value.trim() || undefined,
      from: dateInputToUtc($("logs-from").value, false),
      to: dateInputToUtc($("logs-to").value, true),
    });
    logsUi.entries = Array.isArray(res.entries) ? res.entries : [];
    logsUi.corrupt = typeof res.corrupt === "number" ? res.corrupt : 0;
    logsUi.truncated = res.truncated === true;
    renderLogList();
    logsForget("logs");
  } catch (error) {
    const message = `${T("Kayıt okuma başarısız")}: ${error.message}`;
    $("logs-state").textContent = message;
    logsNote(message, "logs");
  } finally {
    logsUi.loading = false;
  }
}
async function fetchAudit(manual) {
  if (auditUi.loading || busy) return;
  auditUi.loading = true;
  if (manual) $("audit-state").textContent = T("Yükleniyor…");
  try {
    const res = await action({
      op: "audit-read",
      limit: LOGS_PAGE_SIZE,
      outcome: $("audit-outcome").value || undefined,
      event: $("audit-event").value.trim() || undefined,
      text: $("audit-text").value.trim() || undefined,
      from: dateInputToUtc($("audit-from").value, false),
      to: dateInputToUtc($("audit-to").value, true),
    });
    auditUi.entries = Array.isArray(res.entries) ? res.entries : [];
    auditUi.corrupt = typeof res.corrupt === "number" ? res.corrupt : 0;
    auditUi.truncated = res.truncated === true;
    renderAuditList();
    logsForget("audit");
  } catch (error) {
    const message = `${T("Kayıt okuma başarısız")}: ${error.message}`;
    $("audit-state").textContent = message;
    logsNote(message, "audit");
  } finally {
    auditUi.loading = false;
  }
}
async function refreshVisibleLogsQuiet() {
  // Visible-tab-only polling: the Logs/Audit tabs refresh their bounded
  // tail only while open, visible, and following. No extra timers are
  // created, so there is nothing to leak; leaving the tab stops the reads
  // and the next visit resets the error guard via the nav wiring below.
  if (busy || $("content").hidden) return;
  if (page === "logs" && $("logs-follow") && $("logs-follow").checked) await fetchLogs(false);
  else if (page === "audit" && $("audit-follow") && $("audit-follow").checked)
    await fetchAudit(false);
}
function closeClearModal() {
  $("clear-modal").hidden = true;
  $("clear-error").textContent = "";
  $("clear-phrase").value = "";
  clearCtx = null;
}
async function openClearModal(source) {
  if (busy || !$("clear-modal").hidden) return;
  if (source === "all" && !window.confirm(T("Tüm kayıtları temizle"))) return;
  $("clear-scope").textContent = `${T("Kayıtları temizle")}: ${source}`;
  $("clear-error").textContent = "";
  const needPhrase = source !== "resident";
  $("clear-phrase-row").hidden = !needPhrase;
  if (needPhrase) {
    $("clear-phrase-label").textContent =
      `${T("Onay için ifadeyi yazın")}: ${T("KAYITLARI TEMİZLE")}`;
    $("clear-phrase").value = "";
    $("clear-confirm").disabled = true;
  } else {
    $("clear-confirm").disabled = false;
  }
  $("clear-modal").hidden = false;
  clearCtx = { source, challenge: "" };
  try {
    const res = await action({ op: "logs-clear-challenge", source });
    if (!clearCtx || clearCtx.source !== source) return;
    clearCtx.challenge = res.challenge;
  } catch (error) {
    $("clear-error").textContent = `${T("Temizleme başlatılamadı")}: ${error.message}`;
  }
}
async function confirmClear() {
  if (!clearCtx?.challenge || busy) return;
  $("clear-confirm").disabled = true;
  try {
    await action({
      op: "logs-clear",
      source: clearCtx.source,
      challenge: clearCtx.challenge,
      ...(clearCtx.source === "resident" ? {} : { phrase: $("clear-phrase").value }),
    });
    const clearedSource = clearCtx.source;
    closeClearModal();
    // Cursor reset: back to the first page on the affected views.
    if (clearedSource === "audit") auditUi.page = 1;
    else if (clearedSource === "resident") logsUi.page = 1;
    else {
      logsUi.page = 1;
      auditUi.page = 1;
    }
    toast(T("Kayıtlar temizlendi."), "success");
    state = await requestState();
    render();
    renderClearedLine();
    if (page === "logs" || clearedSource !== "audit") void fetchLogs(true);
    if (page === "audit" || clearedSource !== "resident") void fetchAudit(true);
  } catch (error) {
    $("clear-error").textContent = `${T("Temizleme başarısız")}: ${error.message}`;
    // Strict single-use challenges are consumed by every attempt, so fetch
    // a fresh one transparently and require the phrase again.
    try {
      const res = await action({ op: "logs-clear-challenge", source: clearCtx.source });
      clearCtx.challenge = res.challenge;
      if (clearCtx.source !== "resident") {
        $("clear-phrase").value = "";
        $("clear-confirm").disabled = true;
      } else {
        $("clear-confirm").disabled = false;
      }
    } catch {
      $("clear-confirm").disabled = false;
    }
  }
}
$("logs-refresh").addEventListener("click", () => void fetchLogs(true));
$("audit-refresh").addEventListener("click", () => void fetchAudit(true));
$("logs-prev").addEventListener("click", () => {
  logsUi.page -= 1;
  renderLogList();
});
$("logs-next").addEventListener("click", () => {
  logsUi.page += 1;
  renderLogList();
});
$("audit-prev").addEventListener("click", () => {
  auditUi.page -= 1;
  renderAuditList();
});
$("audit-next").addEventListener("click", () => {
  auditUi.page += 1;
  renderAuditList();
});
for (const id of ["logs-level", "logs-source", "logs-event", "logs-text", "logs-from", "logs-to"]) {
  $(id).addEventListener("change", () => {
    logsUi.page = 1;
    void fetchLogs(true);
  });
}
for (const id of ["audit-outcome", "audit-event", "audit-text", "audit-from", "audit-to"]) {
  $(id).addEventListener("change", () => {
    auditUi.page = 1;
    void fetchAudit(true);
  });
}
$("logs-clear").addEventListener("click", () => void openClearModal("resident"));
$("logs-clear-all").addEventListener("click", () => void openClearModal("all"));
$("audit-clear").addEventListener("click", () => void openClearModal("audit"));
$("clear-cancel").addEventListener("click", () => closeClearModal());
$("clear-modal").addEventListener("click", (event) => {
  if (event?.target && event.target.id === "clear-modal") closeClearModal();
});
$("clear-phrase").addEventListener("input", () => {
  if (!clearCtx || clearCtx.source === "resident") return;
  // Unicode-normalized exact match; the button stays disabled until it matches.
  $("clear-confirm").disabled =
    normalizeClearPhrase($("clear-phrase").value) !== normalizeClearPhrase(T("KAYITLARI TEMİZLE"));
});
$("clear-confirm").addEventListener("click", () => void confirmClear());
document.addEventListener("keydown", (event) => {
  if (event && event.key === "Escape" && !$("clear-modal").hidden) closeClearModal();
});
for (const b of all(".nav")) {
  const target = b.dataset ? b.dataset.page : "";
  if (target === "logs" || target === "audit") {
    b.addEventListener("click", () => {
      // Fresh tab visit: reset the error guard, repaint metadata, fetch.
      logsForget(target);
      renderClearedLine();
      if (target === "logs") void fetchLogs(true);
      else void fetchAudit(true);
    });
  }
}
void init().catch((error) => {
  $("loading").hidden = true;
  toast(error.message, "error");
});
// Test hook for unit/browser coverage (no behavior change in the panel):
// exposes the toast manager so vitest can drive timing/clear/coalesce/
// keyboard paths with fake timers without a real browser.
try {
  if (typeof globalThis !== "undefined") {
    globalThis.__ackitPanelToast = {
      TOAST_TIMEOUTS,
      TOAST_COALESCE_WINDOW_MS,
      TOAST_MAX_VISIBLE,
      toast,
      clearToasts,
      dismissToast,
      notice,
      go,
      statusView,
      renderProfile,
      chatgptReadiness,
      publicStatusText,
      matchingWorkspace,
      get activeCount() {
        return activeToasts.size;
      },
      get lastPoll() {
        return lastPollError;
      },
    };
    // TASK-0152 policy contract for unit coverage without a real browser:
    // pure helpers plus draft/apply plumbing driven through the stubbed
    // action/status surface.
    globalThis.__ackitPolicy = {
      POLICY_CATS,
      POLICY_DECISIONS,
      POLICY_DURATIONS,
      pick: setPolicyDraft,
      policyCatName,
      policyDecisionLabel,
      policyDurationLabel,
      policyShortEntry,
      policyLiveOf,
      policyEntryState,
      policyDraftDoc,
      allowDraftEntry,
      describePolicyChange,
      get draft() {
        return policyDraft;
      },
      setDraft(doc) {
        policyDraft = newPolicyDraft(doc);
        policyDoc = JSON.parse(JSON.stringify(doc));
        policyBaseJson = JSON.stringify(doc);
        policyDirty = false;
        policyStale = false;
      },
      markDirty: markPolicyDirty,
      apply: applyPolicy,
      discard: discardPolicy,
      revoke: revokePolicyRow,
      fetchPolicy,
      renderRows: renderPolicyRows,
      updateStates: updatePolicyStates,
      renderOv: renderOvPermissions,
      toggleEditor: togglePolicyEditor,
      buildEditor: buildOverrideEditor,
      get dirty() {
        return policyDirty;
      },
      get stale() {
        return policyStale;
      },
      get connected() {
        return policyConnected;
      },
    };
    // Live-UI-only coverage for the guarded delete (modal open/close +
    // disabled-until-match); real deletes never run in live UI tests.
    globalThis.__ackitCredentialModal = {
      open: openForgetModal,
      close: closeForgetModal,
      sync: syncForgetConfirm,
      norm: normPhrase,
      expected: forgetExpected,
      isOpen: () => {
        try {
          return $("forget-modal-backdrop") ? !!$("forget-modal-backdrop").hidden === false : false;
        } catch {
          return false;
        }
      },
      isConfirmEnabled: () => {
        try {
          return $("forget-confirm") ? !$("forget-confirm").disabled : false;
        } catch {
          return false;
        }
      },
    };
  }
} catch {
  /* test hook only */
}
// Phase-2 test hook (task-5): exposes the logs/audit page contract for unit
// coverage without a real browser (page size, phrase normalization,
// date-range conversion, detail rendering).
try {
  if (typeof globalThis !== "undefined") {
    globalThis.__ackitPanelLogs = {
      LOGS_PAGE_SIZE,
      normalizeClearPhrase,
      dateInputToUtc,
      entryDetailText,
      get lastError() {
        return lastLogsError;
      },
    };
  }
} catch {
  /* test hook only */
}
// Phase-3 test hook (task-6): single-play preview contract without real
// audio. Drives stop/sync/play through the shared singleton so overlap,
// replay, mute and no-side-effect paths are unit-coverable with a stubbed
// Audio/FileReader/fetch.
try {
  if (typeof globalThis !== "undefined") {
    globalThis.__ackitSoundPreview = {
      play: playSoundPreview,
      stop: stopSoundPreview,
      sync: syncSoundPreview,
      isPlaying: () => previewPlaying,
    };
  }
} catch {
  /* test hook only */
}
