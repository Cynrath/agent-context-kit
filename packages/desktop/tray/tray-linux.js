// ACKit Desktop tray (Linux). Adapted from the reviewed `chatgpt-local-mcp`
// `control/tray-linux.js` (MIT, Eduard Ruzga and Desktop Commander
// Contributors) for the offline ACKit managed profile: ACKit brand/actions,
// no tunnel or web-panel items. Optional GJS + GTK3 + AppIndicator
// (Ayatana or legacy), no network.
imports.gi.versions.Gtk = "3.0";
const Gtk = imports.gi.Gtk,
  GLib = imports.gi.GLib;
let dict = {};
try {
  const [ok, data] = GLib.file_get_contents(GLib.getenv("ACKIT_DESKTOP_UI_CATALOG"));
  if (ok) {
    const c = JSON.parse(imports.byteArray.toString(data));
    dict = c.strings[GLib.getenv("ACKIT_DESKTOP_UI_LANGUAGE")] || c.strings.en;
  }
} catch {}
const tr = (key) => dict[key] || key;
let Indicator;
try {
  imports.gi.versions.AyatanaAppIndicator3 = "0.1";
  Indicator = imports.gi.AyatanaAppIndicator3;
} catch {
  imports.gi.versions.AppIndicator3 = "0.1";
  Indicator = imports.gi.AppIndicator3;
}
Gtk.init(null);
const pid = Number(ARGV[0]),
  file = ARGV[1];
if (!Number.isInteger(pid) || pid < 1 || !file) throw Error("Invalid parent");
const indicator = Indicator.Indicator.new(
  "ackit-desktop",
  "applications-development",
  Indicator.IndicatorCategory.APPLICATION_STATUS,
);
const menu = new Gtk.Menu();
const state = new Gtk.MenuItem({ label: "ACKit: " + tr("Kapalı") });
state.set_sensitive(false);
menu.append(state);
const actions = {};
for (const [label, action] of [
  [tr("Ayarlar"), "open"],
  [tr("Başlat"), "start"],
  [tr("Durdur"), "stop"],
  [tr("Yeniden başlat"), "restart"],
  [tr("Bekleyen onaylar"), "approvals"],
  [tr("İzinler"), "permissions"],
  [tr("Denetim kayıtları"), "audit"],
  [tr("Oturum açıldığında başlat"), "autostart"],
  [tr("Güncelle"), "update"],
  [tr("Otomatik güncelle (boştayken)"), "auto-update"],
  [tr("Tamamen çık"), "quit"],
]) {
  const m = new Gtk.MenuItem({ label });
  m.connect("activate", () => print(action));
  menu.append(m);
  actions[action] = m;
}
menu.show_all();
indicator.set_menu(menu);
indicator.set_status(Indicator.IndicatorStatus.ACTIVE);
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
  if (!GLib.file_test("/proc/" + pid, GLib.FileTest.EXISTS)) {
    Gtk.main_quit();
    return GLib.SOURCE_REMOVE;
  }
  try {
    const [ok, bytes] = GLib.file_get_contents(file);
    if (ok) {
      const s = JSON.parse(imports.byteArray.toString(bytes));
      state.set_label(
        "ACKit: " + (s.ready ? tr("Hazır") : s.running ? tr("Başlatılıyor") : tr("Kapalı")),
      );
      actions.start.set_sensitive(!s.running && !s.busy);
      actions.stop.set_sensitive(s.running && !s.busy);
      actions.restart.set_sensitive(s.canRestart && !s.busy);
      actions.approvals.set_label(tr("Bekleyen onaylar") + " (" + s.pending + ")");
      actions.autostart.set_label(
        tr("Oturum açıldığında başlat") + " (" + tr(s.autostart ? "Açık" : "Kapalı") + ")",
      );
      actions.update.set_sensitive(!s.busy && s.pending === 0);
      actions["auto-update"].set_label(
        tr("Otomatik güncelle (boştayken)") + " (" + tr(s.updateEnabled ? "Açık" : "Kapalı") + ")",
      );
    }
  } catch {}
  return GLib.SOURCE_CONTINUE;
});
print("ready");
Gtk.main();
