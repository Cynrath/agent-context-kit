// Local management client. All requests are same-origin; never persist provider credentials.
const $ = (id) => document.getElementById(id);
const all = (selector) => Array.from(document.querySelectorAll(selector));
let state;
let page = "settings";
let session = "";
let busy = false;
const extra = {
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
  "Ses dosyası URL": ["Sound file URL", "Audiodatei-URL"],
  "Sesi yükle": ["Import sound", "Ton importieren"],
  "HTTPS WAV, en fazla 5 saniye / 512 KiB. Yerelde saklanır.": [
    "HTTPS WAV, maximum 5 seconds / 512 KiB. Cached locally.",
    "HTTPS WAV, maximal 5 Sekunden / 512 KiB. Lokal gespeichert.",
  ],
  "Başlangıç ve güncellemeler": ["Startup and updates", "Start und Updates"],
  "Güncellemeleri kontrol et": ["Check for updates", "Nach Updates suchen"],
  "Güncelle ve yeniden başlat": ["Update and restart", "Aktualisieren und neu starten"],
  "Önceki sürüme dön": ["Roll back", "Zurücksetzen"],
  Kanal: ["Channel", "Kanal"],
  "Geliştirme dalı": ["Development branch", "Entwicklungs-Branch"],
  "Kontrol aralığı": ["Check interval", "Prüfintervall"],
  "Otomatik yeniden başlat": ["Restart automatically", "Automatisch neu starten"],
  "Yerel hazırlık: ackit-desktop prepare": [
    "Local preparation: ackit-desktop prepare",
    "Lokale Vorbereitung: ackit-desktop prepare",
  ],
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
  "ACKit tamamen kapatılsın mı?": ["Quit ACKit completely?", "ACKit vollständig beenden?"],
  read: ["Read", "Lesen"],
  write: ["Write", "Schreiben"],
  network: ["Network", "Netzwerk"],
  danger: ["Danger", "Gefährlich"],
  other: ["Other", "Sonstige"],
  allow: ["Allow", "Erlauben"],
  ask: ["Ask", "Nachfragen"],
  deny: ["Deny", "Ablehnen"],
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
  page = next;
  // Transient toasts never survive a tab switch.
  clearToasts();
  lastPollError = "";
  for (const section of all(".page")) section.hidden = section !== target;
  for (const b of all(".nav")) {
    const selected = b.dataset.page === next;
    b.classList.toggle("active", selected);
    b.setAttribute("aria-current", selected ? "page" : "false");
    if (selected) $("page-title").textContent = b.textContent;
  }
}
function statusView(current) {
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
  $("broker-state").textContent = current.running ? T("Süreç çalışıyor") : T("Kapalı");
  $("broker-detail").textContent = current.running
    ? T("İşlem başlatıldı, canlı bağlantı doğrulanmadı")
    : T("Süreç durumu, canlı MCP doğrulaması değildir.");
  $("transport-state").textContent = text;
  $("connection-pill").textContent = text;
  $("pending-count").textContent = String(current.pending ?? 0);
  $("transport-message").textContent = [
    current.statusMessage,
    transport === "running" ? T("İşlem başlatıldı, canlı bağlantı doğrulanmadı") : "",
  ]
    .filter(Boolean)
    .join(" · ");
  $("start").disabled = busy || current.running;
  $("stop").disabled = busy || !current.running;
  // Restart/quit live in Settings maintenance (secondary); guard when hidden.
  if ($("restart")) $("restart").disabled = busy || !current.running;
  // Single-connect overview: Connect is the only primary; broker start is
  // secondary and never double-starts (backend refuses active tunnel/broker).
  $("connect").disabled =
    busy ||
    !current.ready ||
    ["running", "starting"].includes(transport) ||
    !$("tunnel-root").value;
  $("disconnect").disabled = busy || !["running", "starting"].includes(transport);
  for (const id of [
    "profile",
    "tunnel-root",
    "tunnel-cwd",
    "runtime-credential",
    "remember",
    "enable-write",
    "enable-search",
    "browse-tunnel",
  ]) {
    $(id).disabled =
      busy ||
      ["running", "starting"].includes(transport) ||
      (id === "remember" && current.platform !== "win32") ||
      (id === "browse-tunnel" && !current.folderPicker);
  }
  $("forget").disabled = busy || !current.credentialStored;
  $("credential-state").textContent = T(
    current.credentialStored ? "Anahtar kayıtlı" : "Anahtar kayıtlı değil",
  );
  for (const id of ["browse-workspace"]) {
    const el = $(id);
    if (el) el.disabled = busy || !current.folderPicker;
  }
}
function setBusy(value) {
  busy = value;
  for (const el of all("main button, main input, main select")) el.disabled = value;
  if (!value && state) statusView(state);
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
function renderProfile() {
  const profile = state.tunnelProfileValid ? state.tunnelProfile : null;
  $("profile").value = profile?.profile ?? "local-readonly";
  const root = profile?.root ?? "";
  const roots = Array.from(new Set([...state.workspaces, ...(root ? [root] : [])]));
  choices($("tunnel-root"), [["", "—"], ...roots.map((v) => [v, v])], root);
  $("tunnel-cwd").value = profile?.cwd ?? root;
  $("enable-write").checked = profile?.enableWrite === true;
  $("enable-search").checked = profile?.enableSearch === true;
}
function profileValue() {
  const root = $("tunnel-root").value || null;
  return {
    profile: $("profile").value.trim() || "local-readonly",
    root,
    cwd: root ? $("tunnel-cwd").value.trim() || root : null,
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
function renderProduct(pu) {
  if (!pu) {
    $("pu-status").textContent = "—";
    return;
  }
  $("auto-update").checked = pu.autoUpdate === true;
  $("pu-channel").value = pu.channel;
  $("pu-branch").value = pu.developmentBranch ?? "";
  $("pu-branch-row").hidden = pu.channel !== "development";
  $("pu-interval").value = String(pu.autoIntervalHours ?? 24);
  renderIntervalOptions();
  $("pu-autorestart").checked = pu.autoRestart === true;
  const parts = [`${pu.version} · ${pu.channel} · ${pu.installationKind}`];
  if (pu.candidate) {
    parts.push(`${T("Aday")}: ${pu.candidate.tag}${pu.candidate.downgrade ? " (downgrade)" : ""}`);
  } else if (pu.checkFailed) {
    parts.push(`${T("Son kontrol")}: ${pu.checkFailed}`);
  }
  if (pu.lastCheck)
    parts.push(`${T("Son kontrol")}: ${fmtTime(pu.lastCheck.at)} (${pu.lastCheck.result})`);
  if (pu.pendingActivation) parts.push(`${T("Hazır")}: ${pu.pendingActivation}`);
  else if (pu.activeSlot) parts.push(`${T("Etkin")}: ${pu.activeSlot}`);
  if (pu.previousSlot) parts.push(`${T("Önceki")}: ${pu.previousSlot}`);
  if (pu.legacyLocalPrepareAuto) parts.push(T("Yerel hazırlık otomatik: açık (yalnızca yerel)"));
  $("pu-status").textContent = parts.join(" · ");
  $("pu-apply").disabled = busy;
  $("pu-rollback").disabled = busy || !pu.previousSlot;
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
  $("audit-log").textContent = (current.audit ?? []).join("\n");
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
  $("sound-url").value = state.customSoundUrl ?? "";
  $("autostart").checked = state.autostart;
  const info = $("system-info");
  info.replaceChildren();
  for (const [name, value] of [
    ["Uygulama", state.productVersion],
    ["Durum dizini", state.stateDir],
    ["Yerel işlem", state.brokerDir],
    ["Yerel onay", state.nativeDigest ?? "—"],
  ]) {
    info.append(node("dt", T(name)), node("dd", value));
  }
}
function render() {
  document.documentElement.lang = state.language;
  document.documentElement.dataset.theme = state.theme;
  for (const item of all("[data-t]")) item.textContent = T(item.dataset.t);
  $("version").textContent = `v${state.productVersion}`;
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
    if (input.op === "connect") toast(T("Süreç çalışıyor"), "success");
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
      // Keep permission/editor baselines until an explicit refresh or save.
      state = {
        ...state,
        running: current.running,
        ready: current.ready,
        transport: current.transport,
        pending: current.pending,
        statusMessage: current.statusMessage,
        credentialStored: current.credentialStored,
        productUpdate: current.productUpdate,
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
$("refresh").addEventListener("click", () => void refresh());
for (const op of ["start", "stop", "restart", "update"])
  $(op).addEventListener("click", () => void run({ op }));
$("quit").addEventListener("click", () => {
  if (window.confirm(T("ACKit tamamen kapatılsın mı?"))) void run({ op: "quit" });
});
$("disconnect").addEventListener("click", () => void run({ op: "disconnect" }));
$("connect").addEventListener("click", () => {
  const secret = $("runtime-credential").value;
  $("runtime-credential").value = "";
  void run({
    op: "connect",
    profile: profileValue(),
    credential: secret || undefined,
    remember: $("remember").checked,
  });
});
$("forget").addEventListener("click", () => {
  if (window.confirm(T("Kayıtlı bağlantı anahtarı silinsin mi?")))
    void run({ op: "forget-credential" });
});
$("tunnel-root").addEventListener("change", () => {
  $("tunnel-cwd").value = $("tunnel-root").value;
  void patch({ tunnelProfile: profileValue() });
});
for (const id of ["profile", "tunnel-cwd", "enable-write", "enable-search"])
  $(id).addEventListener("change", () => void patch({ tunnelProfile: profileValue() }));
$("browse-tunnel").addEventListener("click", async () => {
  const selected = await browse($("tunnel-cwd").value);
  if (selected) {
    $("tunnel-cwd").value = selected;
    await patch({ tunnelProfile: profileValue() });
  }
});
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
$("import-sound").addEventListener("click", () => {
  const url = $("sound-url").value.trim();
  if (url) void run({ op: "import-sound", url });
});
for (const id of ["language", "theme", "approvalSound"])
  $(id).addEventListener("change", () => void patch({ [id]: $(id).value }));
// Time format is a local display preference (stored ui-prefs timeFormat is
// the native/next-window source; server persistence wiring is a lead
// handoff). It applies instantly to open forms without losing other prefs.
$("time-format").addEventListener("change", () => {
  try {
    localStorage.setItem("ackit-time-format", $("time-format").value);
  } catch {
    /* private mode: keep session-only */
  }
  render();
});
$("autostart").addEventListener("change", () => void patch({ autostart: $("autostart").checked }));
$("auto-update").addEventListener(
  "change",
  () => void run({ op: "product-auto", autoUpdate: $("auto-update").checked }),
);
$("pu-channel").addEventListener("change", () => {
  if ($("pu-channel").value === "development" && !$("pu-branch").value.trim()) return;
  void run({
    op: "product-channel",
    channel: $("pu-channel").value,
    branch: $("pu-branch").value.trim() || undefined,
  });
});
$("pu-branch").addEventListener("change", () => {
  if ($("pu-channel").value !== "development") return;
  if (!$("pu-branch").value.trim()) return;
  void run({ op: "product-channel", channel: "development", branch: $("pu-branch").value.trim() });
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
      get activeCount() {
        return activeToasts.size;
      },
      get lastPoll() {
        return lastPollError;
      },
    };
  }
} catch {
  /* test hook only */
}
