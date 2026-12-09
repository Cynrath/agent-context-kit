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
function grantLabel(category, until, sessionGrant) {
  const name =
    category === "read"
      ? T("Dosya okuma")
      : category === "file-write"
        ? T("Dosya yazma")
        : category === "doc-write"
          ? T("Belge yazma")
          : T("Arama");
  if (sessionGrant) return `${name} · ${T("Oturum boyunca etkin")}`;
  if (!until || until <= Date.now()) return "";
  const labelKey = category === "read" ? "Okuma izni etkin, bitiş" : "Etkin, bitiş";
  return `${name} · ${T(labelKey)}: ${fmtTime(new Date(until).toISOString())}`;
}
function liveDraftValue(id) {
  const el = $(id);
  const value = el && typeof el.value === "string" ? el.value : "off";
  return ["off", "session", "15m", "30m", "1h", "24h"].includes(value) ? value : "off";
}
function statusView(current) {
  const grant = $("read-grant-status");
  const until = current.readGrantUntil;
  const sessionGrant = current.readGrantSession === true;
  if (grant) {
    if (sessionGrant) {
      grant.hidden = false;
      grant.textContent = `${T("Oturum boyunca etkin")} · ${T("İptal etmek için bağlantıyı kesin")}`;
    } else {
      grant.hidden = !until || until <= Date.now();
      grant.textContent = grant.hidden
        ? ""
        : `${T("Okuma izni etkin, bitiş")}: ${fmtTime(new Date(until).toISOString())} · ${T("İptal etmek için bağlantıyı kesin")}`;
    }
  }
  // TASK-0149 per-category live grants (same canonical store as the popup).
  // Effective rows show the authoritative store; drafts stay in the selects
  // and are never overwritten here (snapshot never touches select values).
  const box = $("session-grants");
  if (box) {
    while (box.firstChild) box.removeChild(box.firstChild);
    const rows = [
      ["read", current.readGrantUntil, current.readGrantSession === true],
      ["file-write", current.fileGrantUntil, current.fileGrantSession === true],
      ["doc-write", current.docGrantUntil, current.docGrantSession === true],
      ["search", current.searchGrantUntil, current.searchGrantSession === true],
    ];
    for (const [category, catUntil, catSession] of rows) {
      const text = grantLabel(category, catUntil, catSession);
      if (!text) continue;
      const row = document.createElement("div");
      row.className = "row";
      const label = document.createElement("span");
      label.textContent = text;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "secondary";
      btn.textContent = T("İptal");
      btn.dataset.category = category;
      btn.addEventListener("click", () => {
        void action({ op: "revoke-grant", category }).catch(() => {});
      });
      row.append(label, btn);
      box.append(row);
    }
  }
  // TASK-0149 slice 5: draft vs effective. Selects are drafts; rows above are
  // effective. This line never writes select values, only reads them.
  const liveStatus = $("live-grant-status");
  if (liveStatus) {
    const transportNow = current.transport ?? "stopped";
    const liveActive = ["running", "starting"].includes(transportNow);
    if (!liveActive) {
      liveStatus.hidden = false;
      liveStatus.textContent = T("Bağlı değil: canlı izin yok");
    } else {
      const drafts = {
        read: liveDraftValue("read-grant"),
        "file-write": liveDraftValue("file-grant"),
        "doc-write": liveDraftValue("doc-grant"),
        search: liveDraftValue("search-grant"),
      };
      const effective = {
        read:
          current.readGrantSession === true
            ? "session"
            : current.readGrantUntil && current.readGrantUntil > Date.now()
              ? "timed"
              : "off",
        "file-write":
          current.fileGrantSession === true
            ? "session"
            : current.fileGrantUntil && current.fileGrantUntil > Date.now()
              ? "timed"
              : "off",
        "doc-write":
          current.docGrantSession === true
            ? "session"
            : current.docGrantUntil && current.docGrantUntil > Date.now()
              ? "timed"
              : "off",
        search:
          current.searchGrantSession === true
            ? "session"
            : current.searchGrantUntil && current.searchGrantUntil > Date.now()
              ? "timed"
              : "off",
      };
      const diff = Object.keys(drafts).filter((k) => {
        const d = drafts[k];
        const e = effective[k];
        // A timed draft over a timed effective still needs Apply to shorten
        // or renew (expiry differs); treat any non-off draft as a draft when
        // it does not exactly match a session or when effective is off.
        if (d === "off") return e !== "off";
        if (e === "off") return true;
        if (d === "session") return e !== "session";
        return true;
      });
      if (diff.length === 0) {
        liveStatus.hidden = true;
        liveStatus.textContent = "";
      } else {
        liveStatus.hidden = false;
        liveStatus.textContent = `${T("Taslak")}: ${diff.join(", ")} · ${T("Canlı izinleri uygula")}`;
      }
    }
  }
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
  for (const id of ["enable-write", "enable-search"]) {
    $(id).disabled = busy || active;
  }
  // TASK-0149 slice 5: open-connection drafts. `read-grant` stays enabled
  // both as the connect-time draft (inactive) and the live read draft
  // (active); the other three selects plus Apply are live-only.
  if ($("read-grant")) $("read-grant").disabled = busy;
  for (const id of ["file-grant", "doc-grant", "search-grant", "apply-live-grants"]) {
    const el = $(id);
    if (el) el.disabled = busy || !active;
  }
  if ($("revoke-all-grants")) $("revoke-all-grants").disabled = busy || !active;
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
          if (!window.confirm(message)) return;
          void patch({
            workspaces: state.workspaces.filter((w) => w !== root),
            expectedWorkspaces: state.workspaces,
          });
        },
        "danger",
      ),
    );
    list.append(row);
  });
  // Tunnel-root choices follow workspace changes. The datalist offers the
  // ordered roots only; there is no second default-CWD selector.
  $("recent-paths").replaceChildren(...state.workspaces.map((v) => option(v)));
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
  const stored = state.chatgpt?.profile ?? state.tunnelProfile;
  $("enable-write").checked = stored?.enableWrite === true;
  $("enable-search").checked = stored?.enableSearch === true;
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
  return {
    profile: $("cg-profile").value.trim() || "local-readonly",
    root,
    cwd: root ? $("cg-cwd").value.trim() || root : null,
    ...(tunnelId ? { tunnelId } : { tunnelId: null }),
    enableWrite: $("enable-write").checked,
    enableSearch: $("enable-search").checked,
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
  $("pu-apply").disabled =
    busy ||
    !pu ||
    productChannelDraft !== null ||
    !canApply ||
    pu.actionInFlight ||
    pu.channel === "development";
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
on("revoke-all-grants", "click", () => void run({ op: "revoke-all-grants" }));
// TASK-0149 slice 5: open-connection live grants. One explicit local action
// fans out to isolated per-category `set-grant` ops (no restart). Drafts live
// only in the selects; the snapshot never overwrites them (see statusView).
on("apply-live-grants", "click", () => {
  const drafts = [
    ["read", liveDraftValue("read-grant")],
    ["file-write", liveDraftValue("file-grant")],
    ["doc-write", liveDraftValue("doc-grant")],
    ["search", liveDraftValue("search-grant")],
  ];
  const changes = drafts.filter(([, duration]) => duration !== "off");
  const revokes = drafts.filter(([, duration]) => duration === "off");
  // Explicit local confirmation for any new or extended grant. Pure revokes
  // (`off`) need no confirm: they only narrow authority.
  if (changes.length > 0) {
    if (!window.confirm(T("Seçilen kategoride canlı izni seçilen süre boyunca veriyor musunuz?")))
      return;
  } else if (revokes.length === 0) {
    return;
  }
  void (async () => {
    if (busy) return;
    setBusy(true);
    try {
      for (const [category, duration] of drafts) {
        await action({ op: "set-grant", category, duration });
      }
      state = await requestState();
      render();
      toast(T("Canlı izin güncellendi"), "success");
    } catch (error) {
      toast(error.message, "error");
    } finally {
      setBusy(false);
    }
  })();
});
// Overview Connect uses the stored vault credential or a keyless deployment:
// persistent key entry lives in Settings → ChatGPT (cg-credential).
function connectOptions() {
  const grantSelect = $("read-grant");
  const readGrant =
    grantSelect && typeof grantSelect.value === "string" ? grantSelect.value : "off";
  return { grantSelect, readGrant };
}
function confirmReadGrant(readGrant) {
  return (
    readGrant === "off" ||
    window.confirm(
      T(
        "Seçilen proje kökündeki izinli dosya içerikleri bağlı MCP istemcisine onay penceresi olmadan iletilebilir. Seçilen süre boyunca bu izni veriyor musunuz?",
      ),
    )
  );
}
$("connect").addEventListener("click", () => {
  const { grantSelect, readGrant } = connectOptions();
  if (!confirmReadGrant(readGrant)) return;
  void run({ op: "connect", readGrant });
  if (grantSelect) grantSelect.value = "off";
});
on("open-chatgpt", "click", () => go("chatgpt"));
on("cg-connect", "click", () => {
  const { grantSelect, readGrant } = connectOptions();
  if (!confirmReadGrant(readGrant)) return;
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
    readGrant,
  });
  if (grantSelect) grantSelect.value = "off";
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
for (const id of ["cg-profile", "cg-tunnel-id", "cg-cwd", "enable-write", "enable-search"])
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
