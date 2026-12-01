// Local management client. All requests are same-origin; never persist provider credentials.
const $ = (id) => document.getElementById(id);
const all = (selector) => Array.from(document.querySelectorAll(selector));
let state;
let page = "settings";
let session = "";
let busy = false;
let editingRoot = null;
const extra = {
  "Yerel yönetim": ["Local control", "Lokale Verwaltung"],
  "Genel bakış": ["Overview", "Übersicht"],
  "Yalnızca yerel erişim": ["Local access only", "Nur lokaler Zugriff"],
  "Tünel": ["Tunnel", "Tunnel"],
  "Dosya yazma ve düzenleme (yerel onay gerekli)": ["File writes and edits (local approval required)", "Dateiänderungen (lokale Bestätigung erforderlich)"],
  "Dosya ve içerik araması (yerel onay gerekli)": ["File and content search (local approval required)", "Datei- und Inhaltssuche (lokale Bestätigung erforderlich)"],
  "Süreç çalışıyor": ["Process running", "Prozess läuft"],
  "Süreç durumu, canlı MCP doğrulaması değildir.": ["Process state is not live MCP verification.", "Prozessstatus ist kein Live-MCP-Nachweis."],
  "Onaylar yerel güvenlik penceresinde verilir.": ["Approve in the native security window.", "Im nativen Sicherheitsfenster genehmigen."],
  "Yerel işlem yönetimi": ["Manage the local broker", "Lokalen Broker verwalten"],
  "Bağlantı yalnızca açık onay ile başlatılır.": ["Connection is explicitly opt-in.", "Verbindung nur nach ausdrücklicher Bestätigung."],
  "Profil": ["Profile", "Profil"],
  "Çalışma dizini": ["Working directory", "Arbeitsverzeichnis"],
  "Gözat": ["Browse", "Durchsuchen"],
  "Bağlantı anahtarı": ["Runtime credential", "Verbindungsschlüssel"],
  "Anahtarı Windows güvenli kasasında sakla": ["Remember in the Windows encrypted vault", "Im Windows-Tresor speichern"],
  "Kayıtlı anahtarı sil": ["Forget saved credential", "Gespeicherten Schlüssel löschen"],
  "Yetkili proje kökleri": ["Authorized workspaces", "Freigegebene Arbeitsbereiche"],
  "Yeni dizinler açık onaydan sonra kaydedilir.": ["New roots require explicit authorization.", "Neue Ordner ausdrücklich freigeben."],
  "Önceki seçimler": ["Recent choices", "Letzte Auswahl"],
  "Erişim politikası": ["Access policy", "Zugriffsrichtlinie"],
  "Eşleşmeyen komutlar": ["Unmatched commands", "Nicht erfasste Befehle"],
  "Harici dizinler için onay": ["Require approval for external directories", "Externe Ordner bestätigen"],
  "Kategori izinleri": ["Category permissions", "Kategorieberechtigungen"],
  "Komut kuralları": ["Command rules", "Befehlsregeln"],
  "Görünüm": ["Appearance", "Darstellung"],
  "Bildirimler": ["Notifications", "Benachrichtigungen"],
  "Onay sesi": ["Approval sound", "Bestätigungston"],
  "Varsayılan zil": ["Default chime", "Standardton"],
  "Yumuşak zil": ["Soft chime", "Sanfter Ton"],
  "Tek ton": ["Single tone", "Einzelton"],
  "Özel URL": ["Custom URL", "Eigene URL"],
  "Ses dosyası URL": ["Sound file URL", "Audiodatei-URL"],
  "Sesi yükle": ["Import sound", "Ton importieren"],
  "HTTPS WAV, en fazla 5 saniye / 512 KiB. Yerelde saklanır.": ["HTTPS WAV, maximum 5 seconds / 512 KiB. Cached locally.", "HTTPS WAV, maximal 5 Sekunden / 512 KiB. Lokal gespeichert."],
  "Açık": ["Light", "Hell"],
  "Koyu": ["Dark", "Dunkel"],
  "Başlangıç ve güncellemeler": ["Startup and updates", "Start und Updates"],
  "Otomatik ürün kontrolü": ["Automatic product checks", "Automatische Produktprüfungen"],
  "Güncellemeleri kontrol et": ["Check for updates", "Nach Updates suchen"],
  "Güncelle ve yeniden başlat": ["Update and restart", "Aktualisieren und neu starten"],
  "Önceki sürüme dön": ["Roll back", "Zurücksetzen"],
  "Kanal": ["Channel", "Kanal"],
  "Geliştirme dalı": ["Development branch", "Entwicklungs-Branch"],
  "Kontrol aralığı": ["Check interval", "Prüfintervall"],
  "Otomatik yeniden başlat": ["Restart automatically", "Automatisch neu starten"],
  "Yerel hazırlık: ackit-desktop prepare": ["Local preparation: ackit-desktop prepare", "Lokale Vorbereitung: ackit-desktop prepare"],
  "Aday": ["Candidate", "Kandidat"],
  "Son kontrol": ["Last check", "Letzte Prüfung"],
  "Etkin": ["Active", "Aktiv"],
  "Önceki": ["Previous", "Vorherig"],
  "Yerel hazırlık otomatik: açık (yalnızca yerel)": ["Local auto-prepare: on (local only)", "Lokale Auto-Vorbereitung: an (nur lokal)"],
  "Sürüm düşürme onayı gerekli, yine de devam edilsin mi?": ["Downgrade consent required, continue anyway?", "Downgrade-Bestätigung erforderlich, trotzdem fortfahren?"],
  "Sistem bilgileri": ["System information", "Systeminformationen"],
  "Anahtar kayıtlı": ["Credential stored", "Schlüssel gespeichert"],
  "Anahtar kayıtlı değil": ["No stored credential", "Kein gespeicherter Schlüssel"],
  "İşlem başlatıldı, canlı bağlantı doğrulanmadı": ["Process started; live connection unverified", "Prozess gestartet; Live-Verbindung ungeprüft"],
  "Bu dizinin yetkisini kaldır?": ["Revoke access to this directory?", "Ordnerfreigabe widerrufen?"],
  "Bu dizine erişim yetkisi ver?": ["Authorize access to this directory?", "Zugriff auf diesen Ordner erlauben?"],
  "Kayıtlı bağlantı anahtarı silinsin mi?": ["Delete the stored connection credential?", "Gespeicherten Verbindungsschlüssel löschen?"],
  "ACKit tamamen kapatılsın mı?": ["Quit ACKit completely?", "ACKit vollständig beenden?"],
  "read": ["Read", "Lesen"],
  "write": ["Write", "Schreiben"],
  "network": ["Network", "Netzwerk"],
  "danger": ["Danger", "Gefährlich"],
  "other": ["Other", "Sonstige"],
  "allow": ["Allow", "Erlauben"],
  "ask": ["Ask", "Nachfragen"],
  "deny": ["Deny", "Ablehnen"],
};
const turkish = { read: "Okuma", write: "Yazma", network: "Ağ", danger: "Tehlikeli", other: "Diğer", allow: "İzin ver", ask: "Sor", deny: "Reddet" };
function T(key) {
  const lang = state?.language ?? "en";
  if (lang === "tr") return state?.ui?.strings?.[key] ?? turkish[key] ?? key;
  return state?.ui?.strings?.[key] ?? extra[key]?.[lang === "de" ? 1 : 0] ?? key;
}
function notice(message, kind = "info") {
  $("notice").textContent = message;
  $("notice").dataset.kind = kind;
  $("notice").hidden = !message;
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
  choices(select, ["deny", "ask", "allow"].map((v) => [v, T(v)]), value);
  return select;
}
async function requestState() {
  const response = await fetch("/api/state", { headers: { Authorization: "Bearer " + session }, cache: "no-store" });
  if (!response.ok) throw new Error("Open the panel from the ACKit tray.");
  return response.json();
}
async function action(input) {
  const response = await fetch("/api/action", {
    method: "POST",
    headers: { Authorization: "Bearer " + session, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "Local operation failed");
  return result;
}
function go(next) {
  const target = $("page-" + next);
  if (!target) return;
  page = next;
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
  const text = transport === "running" ? T("Süreç çalışıyor") : transport === "starting" ? T("Bağlanıyor") : transport === "failed" ? T("Yerel işlem başarısız") : T("Kapalı");
  $("broker-state").textContent = current.running ? T("Hazır") : T("Kapalı");
  $("broker-detail").textContent = current.ready ? T("Hazır") : T("Kapalı");
  $("transport-state").textContent = text;
  $("connection-pill").textContent = text;
  $("pending-count").textContent = String(current.pending ?? 0);
  $("transport-message").textContent = [current.statusMessage, transport === "running" ? T("İşlem başlatıldı, canlı bağlantı doğrulanmadı") : ""].filter(Boolean).join(" · ");
  $("start").disabled = busy || current.running;
  $("stop").disabled = busy || !current.running;
  $("restart").disabled = busy || !current.running;
  $("connect").disabled = busy || !current.ready || ["running", "starting"].includes(transport) || !$("tunnel-root").value;
  $("disconnect").disabled = busy || !["running", "starting"].includes(transport);
  for (const id of ["profile", "tunnel-root", "tunnel-cwd", "runtime-credential", "remember", "enable-write", "enable-search", "browse-tunnel"]) {
    $(id).disabled = busy || ["running", "starting"].includes(transport) || (id === "remember" && current.platform !== "win32") || (id === "browse-tunnel" && !current.folderPicker);
  }
  $("forget").disabled = busy || !current.credentialStored;
  $("credential-state").textContent = T(current.credentialStored ? "Anahtar kayıtlı" : "Anahtar kayıtlı değil");
  for (const id of ["browse-workspace", "browse-default"]) $(id).disabled = busy || !current.folderPicker;
}
function setBusy(value) {
  busy = value;
  for (const el of all("main button, main input, main select")) el.disabled = value;
  if (!value && state) statusView(state);
}
function renderWorkspaces() {
  const list = $("workspace-list");
  list.replaceChildren();
  for (const root of state.workspaces) {
    const row = node("div", undefined, "row");
    row.append(
      node("span", root, "path"),
      button(T("Düzenle"), () => {
        editingRoot = root;
        $("workspace-path").value = root;
        $("add-workspace").textContent = T("Güncelle");
        $("cancel-edit").hidden = false;
        $("workspace-path").focus();
      }),
      button(T("Sil"), () => {
        if (!window.confirm(T("Bu dizinin yetkisini kaldır?") + "\n\n" + root)) return;
        void patch({ workspaces: state.workspaces.filter((w) => w !== root), expectedWorkspaces: state.workspaces });
      }, "danger"),
    );
    list.append(row);
  }
  const recent = Array.from(new Set([...state.workspaces, ...(state.recentCwds ?? [])]));
  $("recent-paths").replaceChildren(...recent.map((v) => option(v)));
  $("recent-list").replaceChildren(...recent.map((v) => button(v, () => {
    $("default-cwd").value = v;
    void patch({ defaultCwd: v });
  })));
  $("default-cwd").value = state.defaultCwdValid ? state.defaultCwd ?? "" : "";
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
    const update = () => void patch({
      rules: state.rules.map((item) => item.id === rule.id ? { ...item, enabled: enabled.checked, pattern: pattern.value, decision: decision.value } : item),
      expectedRules: state.rules,
    });
    enabled.addEventListener("change", update);
    pattern.addEventListener("change", update);
    decision.addEventListener("change", update);
    row.append(enabled, pattern, decision, button(T("Sil"), () => {
      void patch({ rules: state.rules.filter((item) => item.id !== rule.id), expectedRules: state.rules });
    }, "danger"));
    list.append(row);
  }
  const cats = $("categories");
  cats.replaceChildren();
  for (const category of ["read", "write", "network", "danger", "other"]) {
    const label = node("label");
    const select = decisionSelect(state.categories[category] ?? (category === "danger" ? "deny" : "ask"));
    select.addEventListener("change", () => {
      const categories = Object.fromEntries(["read", "write", "network", "danger", "other"].map((k) => [k, state.categories[k] ?? (k === "danger" ? "deny" : "ask")]));
      categories[category] = select.value;
      void patch({ categories });
    });
    label.append(node("span", T(category)), select);
    cats.append(label);
  }
  choices($("unknown"), ["deny", "ask", "allow"].map((v) => [v, T(v)]), state.unknownDecision);
  choices($("new-decision"), ["ask", "deny", "allow"].map((v) => [v, T(v)]), "ask");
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
  $("pu-autorestart").checked = pu.autoRestart === true;
  const parts = [`${pu.version} · ${pu.channel} · ${pu.installationKind}`];
  if (pu.candidate) {
    parts.push(`${T("Aday")}: ${pu.candidate.tag}${pu.candidate.downgrade ? " (downgrade)" : ""}`);
  } else if (pu.checkFailed) {
    parts.push(`${T("Son kontrol")}: ${pu.checkFailed}`);
  }
  if (pu.lastCheck) parts.push(`${T("Son kontrol")}: ${pu.lastCheck.at} (${pu.lastCheck.result})`);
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
    row.append(detail, button(T("Reddet"), () => void run({ op: "deny-approval", id: item.id }), "danger"));
    list.append(row);
  }
  if (!list.children.length) list.append(node("p", T("Bekleyen işlem yok."), "muted"));
  $("audit-log").textContent = (current.audit ?? []).join("\n");
}
function renderPreferences() {
  choices($("language"), [["system", T("system")], ...Object.entries(state.ui.languages)], state.languageSetting);
  $("theme").value = state.theme;
  $("approvalSound").value = state.approvalSound ?? "chime";
  $("sound-url").value = state.customSoundUrl ?? "";
  $("autostart").checked = state.autostart;
  const info = $("system-info");
  info.replaceChildren();
  for (const [name, value] of [["Uygulama", state.productVersion], ["Durum dizini", state.stateDir], ["Yerel işlem", state.brokerDir], ["Yerel onay", state.nativeDigest ?? "—"]]) {
    info.append(node("dt", T(name)), node("dd", value));
  }
}
function render() {
  document.documentElement.lang = state.language;
  document.documentElement.dataset.theme = state.theme;
  for (const item of all("[data-t]")) item.textContent = T(item.dataset.t);
  $("version").textContent = "v" + state.productVersion;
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
  notice(T("Kontrol ediliyor"));
  try {
    const result = await action(input);
    if (after) after(result);
    if (input.op === "quit") {
      notice(T("Kapalı"), "success");
      $("content").hidden = true;
      return true;
    }
    state = await requestState();
    render();
    notice(T("Ayarlar kaydedildi."), "success");
    return true;
  } catch (error) {
    notice(error.message, "error");
    return false;
  } finally {
    setBusy(false);
  }
}
function patch(value) {
  return run({ op: "settings", patch: value });
}
async function saveWorkspace(value) {
  const chosen = value.trim();
  if (!chosen) return;
  if (!window.confirm(T("Bu dizine erişim yetkisi ver?") + "\n\n" + chosen)) return;
  const roots = [...state.workspaces];
  if (editingRoot !== null) roots.splice(roots.indexOf(editingRoot), 1, chosen);
  else if (!roots.includes(chosen)) roots.push(chosen);
  if (await patch({ workspaces: roots, expectedWorkspaces: state.workspaces, newRootsConfirmed: true })) {
    editingRoot = null;
    $("workspace-path").value = "";
    $("cancel-edit").hidden = true;
    $("add-workspace").textContent = T("Dizin ekle");
  }
}
async function browse(start) {
  if (busy) return null;
  setBusy(true);
  try {
    const result = await action({ op: "pick-folder", start: start || null });
    return result.path ?? null;
  } catch (error) {
    notice(error.message, "error");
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
    notice("");
  } catch (error) {
    notice(error.message, "error");
  }
}
async function init() {
  const fragment = location.hash.slice(1);
  const [ticket, initial] = fragment.split(":");
  history.replaceState(null, "", "/");
  if (initial && $("page-" + initial)) page = initial;
  if (/^[a-f0-9]{64}$/.test(ticket ?? "")) {
    const response = await fetch("/api/session", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticket }),
    });
    if (!response.ok) throw new Error("Open the panel from the ACKit tray.");
    session = (await response.json()).session;
    sessionStorage.setItem("ackit-panel-session", session);
  } else {
    session = sessionStorage.getItem("ackit-panel-session") ?? "";
  }
  if (!session) throw new Error("Open the panel from the ACKit tray.");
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
      state = { ...state, running: current.running, ready: current.ready, transport: current.transport, pending: current.pending, statusMessage: current.statusMessage, credentialStored: current.credentialStored, productUpdate: current.productUpdate };
    } catch {
      notice("Local connection unavailable. Reopen from the ACKit tray.", "error");
    }
  }, 2500);
}
for (const b of all(".nav")) b.addEventListener("click", () => go(b.dataset.page));
$("refresh").addEventListener("click", () => void refresh());
for (const op of ["start", "stop", "restart", "update"]) $(op).addEventListener("click", () => void run({ op }));
$("quit").addEventListener("click", () => { if (window.confirm(T("ACKit tamamen kapatılsın mı?"))) void run({ op: "quit" }); });
$("disconnect").addEventListener("click", () => void run({ op: "disconnect" }));
$("connect").addEventListener("click", () => {
  const secret = $("runtime-credential").value;
  $("runtime-credential").value = "";
  void run({ op: "connect", profile: profileValue(), credential: secret || undefined, remember: $("remember").checked });
});
$("forget").addEventListener("click", () => { if (window.confirm(T("Kayıtlı bağlantı anahtarı silinsin mi?"))) void run({ op: "forget-credential" }); });
$("tunnel-root").addEventListener("change", () => {
  $("tunnel-cwd").value = $("tunnel-root").value;
  void patch({ tunnelProfile: profileValue() });
});
for (const id of ["profile", "tunnel-cwd", "enable-write", "enable-search"]) $(id).addEventListener("change", () => void patch({ tunnelProfile: profileValue() }));
$("browse-tunnel").addEventListener("click", async () => {
  const selected = await browse($("tunnel-cwd").value);
  if (selected) { $("tunnel-cwd").value = selected; await patch({ tunnelProfile: profileValue() }); }
});
$("add-workspace").addEventListener("click", () => void saveWorkspace($("workspace-path").value));
$("browse-workspace").addEventListener("click", async () => {
  const selected = await browse($("workspace-path").value);
  if (selected) { $("workspace-path").value = selected; await saveWorkspace(selected); }
});
$("cancel-edit").addEventListener("click", () => {
  editingRoot = null;
  $("workspace-path").value = "";
  $("cancel-edit").hidden = true;
  $("add-workspace").textContent = T("Dizin ekle");
});
$("default-cwd").addEventListener("change", () => void patch({ defaultCwd: $("default-cwd").value.trim() || null }));
$("browse-default").addEventListener("click", async () => {
  const selected = await browse($("default-cwd").value);
  if (selected) { $("default-cwd").value = selected; await patch({ defaultCwd: selected }); }
});
$("unknown").addEventListener("change", () => void patch({ unknownDecision: $("unknown").value }));
$("external").addEventListener("change", () => void patch({ externalApproval: $("external").checked }));
$("add-rule").addEventListener("click", async () => {
  const pattern = $("new-pattern").value.trim();
  if (!pattern) return;
  const rule = { id: crypto.randomUUID().replaceAll("-", ""), pattern, decision: $("new-decision").value, enabled: true };
  if (await patch({ rules: [...state.rules, rule], expectedRules: state.rules })) $("new-pattern").value = "";
});
$("import-sound").addEventListener("click", () => {
  const url = $("sound-url").value.trim();
  if (url) void run({ op: "import-sound", url });
});
for (const id of ["language", "theme", "approvalSound"]) $(id).addEventListener("change", () => void patch({ [id]: $(id).value }));
$("autostart").addEventListener("change", () => void patch({ autostart: $("autostart").checked }));
$("auto-update").addEventListener("change", () => void run({ op: "product-auto", autoUpdate: $("auto-update").checked }));
$("pu-channel").addEventListener("change", () => {
  if ($("pu-channel").value === "development" && !$("pu-branch").value.trim()) return;
  void run({ op: "product-channel", channel: $("pu-channel").value, branch: $("pu-branch").value.trim() || undefined });
});
$("pu-branch").addEventListener("change", () => {
  if ($("pu-channel").value !== "development") return;
  if (!$("pu-branch").value.trim()) return;
  void run({ op: "product-channel", channel: "development", branch: $("pu-branch").value.trim() });
});
$("pu-interval").addEventListener("change", () => void run({ op: "product-auto", autoUpdate: $("auto-update").checked, autoIntervalHours: Number($("pu-interval").value) }));
$("pu-autorestart").addEventListener("change", () => void run({ op: "product-auto", autoUpdate: $("auto-update").checked, autoRestart: $("pu-autorestart").checked }));
$("pu-apply").addEventListener("click", () => {
  const candidate = state.productUpdate?.candidate;
  const detail = candidate ? `\n\n${candidate.tag} (${candidate.channel})` : "";
  if (!window.confirm(T("Güncelle ve yeniden başlat") + detail)) return;
  const input = { op: "product-apply-restart" };
  if (candidate?.downgrade) {
    if (!window.confirm(T("Sürüm düşürme onayı gerekli, yine de devam edilsin mi?"))) return;
    input.allowDowngrade = true;
  }
  void run(input);
});
$("pu-rollback").addEventListener("click", () => {
  if (!state.productUpdate?.previousSlot) return;
  if (window.confirm(`${T("Önceki sürüme dön")}\n\n${state.productUpdate.previousSlot}`)) void run({ op: "product-rollback" });
});
void init().catch((error) => { $("loading").hidden = true; notice(error.message, "error"); });
