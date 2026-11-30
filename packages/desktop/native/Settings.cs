// ACKit Desktop native settings application (Windows, WinForms).
//
// Original ACKit work (MIT, see packages/desktop/LICENSE): a reusable native
// management form for the offline ACKit managed profile under ADR-0036.
// Modeled on the reviewed `chatgpt-local-mcp` `control/windows/Approval.cs`
// protocol patterns (MIT, Eduard Ruzga and Desktop Commander Contributors;
// source revision `c399fd3`): stdin JSON snapshot, single-line stdout result,
// `--validate` layout check, GUI-subsystem execution, TR/EN/DE catalog labels,
// dark/light/high-contrast support. The reference settings UI is a hosted web
// panel, excluded per ADR-0036; this form is the native replacement and shares
// no web code. Validation and persistence stay in the Node resident; this
// executable only collects explicit user input and never writes state itself.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

public sealed class SettingsUi {
    public string brand { get; set; }
    public string language { get; set; }
    public Dictionary<string, string> strings { get; set; }
    public Dictionary<string, string> languages { get; set; }
}

public sealed class RuleRow {
    public string id { get; set; }
    public string pattern { get; set; }
    public string decision { get; set; }
    public bool enabled { get; set; }
}

public sealed class PendingRow {
    public string id { get; set; }
    public string action { get; set; }
    public string target { get; set; }
    public string preview { get; set; }
    public long expiresInSec { get; set; }
}

public sealed class SettingsSnapshot {
    public string product { get; set; }
    public string productVersion { get; set; }
    public string stateDir { get; set; }
    public string brokerDir { get; set; }
    public string nativeDigest { get; set; }
    public bool nativeValid { get; set; }
    public bool running { get; set; }
    public bool ready { get; set; }
    public int pending { get; set; }
    public bool autostart { get; set; }
    public bool autoUpdate { get; set; }
    public string language { get; set; }
    public string accessText { get; set; }
    public string categoriesText { get; set; }
    public List<RuleRow> rules { get; set; }
    public List<PendingRow> approvals { get; set; }
    public List<string> audit { get; set; }
    public string initialTab { get; set; }
    public SettingsUi ui { get; set; }
}

public sealed class DecisionRow {
    public string id { get; set; }
    public string choice { get; set; }
}

internal static class SettingsTheme {
    internal static bool IsDark() {
        try {
            object v = Registry.GetValue(
                "HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
                "AppsUseLightTheme", 1);
            return Convert.ToInt32(v) == 0;
        } catch { return false; }
    }
    internal static void Apply(Control root, bool dark, bool high) {
        Color bg = high ? SystemColors.Window : (dark ? Color.FromArgb(0x24, 0x26, 0x28) : Color.White);
        Color fg = high ? SystemColors.WindowText : (dark ? Color.FromArgb(0xE7, 0xED, 0xEA) : Color.FromArgb(0x24, 0x30, 0x2B));
        Color field = high ? SystemColors.Window : (dark ? Color.FromArgb(0x2E, 0x33, 0x31) : Color.White);
        ApplyTo(root, bg, fg, field, high);
    }
    static void ApplyTo(Control c, Color bg, Color fg, Color field, bool high) {
        if (c is TextBox || c is ComboBox || c is ListView) {
            c.BackColor = field; c.ForeColor = fg;
            if (c is ListView) { ((ListView)c).BackColor = field; ((ListView)c).ForeColor = fg; }
        } else if (!(c is Button)) {
            c.BackColor = bg; c.ForeColor = fg;
        } else if (high) {
            c.BackColor = SystemColors.Control; c.ForeColor = SystemColors.ControlText;
        }
        foreach (Control child in c.Controls) ApplyTo(child, bg, fg, field, high);
    }
}

internal sealed class SettingsForm : Form {
    readonly SettingsSnapshot snap;
    readonly Dictionary<string, string> strings;
    readonly List<DecisionRow> decisions = new List<DecisionRow>();
    CheckBox autostartBox;
    CheckBox autoUpdateBox;
    ListView rulesView;
    TextBox patternBox;
    ComboBox decisionBox;
    CheckBox ruleEnabledBox;
    ListView approvalsView;
    TextBox approvalPreview;
    TextBox auditBox;
    readonly TabControl tabs;
    readonly ToolTip tips = new ToolTip();
    readonly bool useDark;
    readonly bool useHigh;
    internal bool WasShown;

    string T(string key) {
        string v;
        if (strings != null && strings.TryGetValue(key, out v)) return v;
        return key;
    }

    public SettingsForm(SettingsSnapshot s, string theme) {
        snap = s;
        strings = (s.ui != null && s.ui.strings != null) ? s.ui.strings : new Dictionary<string, string>();
        string brand = (s.ui != null && !string.IsNullOrEmpty(s.ui.brand)) ? s.ui.brand : "ACKit";
        string pref = theme ?? "System";
        useDark = pref == "Dark" ? true : pref == "Light" ? false : SettingsTheme.IsDark();
        useHigh = SystemInformation.HighContrast;
        Font = new Font(SystemFonts.MessageBoxFont.FontFamily, 10);
        Text = brand + " " + T("Ayarlar");
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(1000, 680);
        MinimumSize = new Size(880, 620);
        try {
            Rectangle area = Screen.PrimaryScreen.WorkingArea;
            if (ClientSize.Width > area.Width || ClientSize.Height > area.Height) {
                ClientSize = new Size(Math.Min(ClientSize.Width, area.Width), Math.Min(ClientSize.Height, area.Height));
            }
        } catch { }
        MinimizeBox = false;
        MaximizeBox = true;

        tabs = new TabControl {
            Dock = DockStyle.Fill,
            DrawMode = TabDrawMode.OwnerDrawFixed,
            SizeMode = TabSizeMode.Fixed,
            ItemSize = new Size(150, 34),
            Font = new Font(SystemFonts.MessageBoxFont.FontFamily, 11),
        };
        tabs.DrawItem += DrawTabHeader;
        tabs.TabPages.Add(BuildSettingsTab());
        tabs.TabPages.Add(BuildPermissionsTab());
        tabs.TabPages.Add(BuildApprovalsTab());
        tabs.TabPages.Add(BuildAuditTab());
        string tab = (s.initialTab ?? "settings").ToLowerInvariant();
        foreach (TabPage page in tabs.TabPages) {
            if ((string)page.Tag == tab) tabs.SelectedTab = page;
        }
        Controls.Add(tabs);

        var buttons = new FlowLayoutPanel {
            Dock = DockStyle.Bottom, Height = 60, FlowDirection = FlowDirection.RightToLeft, Padding = new Padding(12)
        };
        var cancel = new Button { Text = CancelText(), Width = 120, Height = 36, DialogResult = DialogResult.Cancel, Margin = new Padding(8, 8, 0, 8) };
        var save = new Button { Text = SaveText(), Width = 120, Height = 36, DialogResult = DialogResult.OK, Margin = new Padding(8, 8, 0, 8) };
        buttons.Controls.Add(cancel);
        buttons.Controls.Add(save);
        Controls.Add(buttons);
        AcceptButton = save;
        CancelButton = cancel;
        SettingsTheme.Apply(this, useDark, useHigh);
        Shown += (o, e) => {
            WasShown = true;
            Activate();
            try { Console.WriteLine("shown"); Console.Out.Flush(); } catch { }
        };
    }

    void DrawTabHeader(object sender, DrawItemEventArgs e) {
        TabPage page = tabs.TabPages[e.Index];
        bool sel = e.Index == tabs.SelectedIndex;
        Color bg;
        Color fg;
        if (useHigh) { bg = SystemColors.Window; fg = SystemColors.WindowText; }
        else if (useDark) {
            bg = sel ? Color.FromArgb(0x3A, 0x40, 0x3C) : Color.FromArgb(0x24, 0x26, 0x28);
            fg = Color.FromArgb(0xE7, 0xED, 0xEA);
        } else {
            bg = sel ? Color.White : SystemColors.Control;
            fg = SystemColors.ControlText;
        }
        using (SolidBrush b = new SolidBrush(bg)) e.Graphics.FillRectangle(b, e.Bounds);
        TextRenderer.DrawText(e.Graphics, page.Text, tabs.Font, e.Bounds, fg,
            TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis);
        if (sel) {
            Color accent = useHigh ? SystemColors.Highlight
                : (useDark ? Color.FromArgb(0x6E, 0x9E, 0x7E) : Color.FromArgb(0x2E, 0x7A, 0x4E));
            using (Pen p = new Pen(accent, 2)) {
                e.Graphics.DrawLine(p, e.Bounds.Left + 4, e.Bounds.Bottom - 2, e.Bounds.Right - 4, e.Bounds.Bottom - 2);
            }
        }
    }

    string LanguageDisplay() {
        string code = snap.language ?? "";
        string name = null;
        if (snap.ui != null && snap.ui.languages != null) snap.ui.languages.TryGetValue(code, out name);
        if (string.IsNullOrEmpty(name)) return code;
        return name + " (" + code + ")";
    }

    string SaveText() {
        string v; if (strings.TryGetValue("Kaydet", out v)) return v; return "Save";
    }
    string CancelText() {
        string lang = (snap.ui != null) ? (snap.ui.language ?? "") : "";
        if (lang == "de") return "Abbrechen";
        if (lang == "tr") return "Vazgeç";
        return "Cancel";
    }

    TabPage BuildSettingsTab() {
        var page = new TabPage(T("Ayarlar")) { Tag = "settings", Padding = new Padding(16) };
        var layout = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, AutoScroll = true };
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        int row = 0;
        AddRow(layout, T("Uygulama"), (snap.product ?? "ACKit Desktop") + " " + (snap.productVersion ?? ""), ref row);
        AddRow(layout, T("Bağlantı"), StatusText(), ref row);
        AddRow(layout, T("Çalışma dizini"), snap.stateDir ?? "", ref row);
        AddRow(layout, T("Yerel işlem"), BrokerText(), ref row);
        AddRow(layout, T("Yerel onay"), NativeText(), ref row);
        AddRow(layout, T("Dil"), LanguageDisplay(), ref row);
        page.Controls.Add(layout);
        var checks = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 64, FlowDirection = FlowDirection.TopDown };
        autostartBox = new CheckBox { Text = T("Oturum açıldığında başlat"), Checked = snap.autostart, AutoSize = true };
        autoUpdateBox = new CheckBox { Text = T("Otomatik güncelle (boştayken)"), Checked = snap.autoUpdate, AutoSize = true };
        checks.Controls.Add(autostartBox);
        checks.Controls.Add(autoUpdateBox);
        page.Controls.Add(checks);
        return page;
    }

    string StatusText() {
        if (snap.ready) return T("Hazır");
        if (snap.running) return T("Başlatılıyor");
        return T("Kapalı");
    }
    string BrokerText() {
        return (snap.brokerDir ?? "") + " · " + snap.pending + " " + T("Bekleyen onaylar").ToLowerInvariant();
    }
    string NativeText() {
        return (snap.nativeDigest ?? "—") + " · " + (snap.nativeValid ? T("Güncel") : T("Kontrol ediliyor"));
    }

    void AddRow(TableLayoutPanel layout, string label, string value, ref int row) {
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        var head = new Label {
            Text = label, AutoSize = true, Margin = new Padding(0, 8, 12, 8),
            Font = new Font(SystemFonts.MessageBoxFont.FontFamily, 10, FontStyle.Bold),
        };
        var v = new Label {
            Text = value ?? "", AutoSize = false, Dock = DockStyle.Fill,
            AutoEllipsis = true, Margin = new Padding(0, 8, 0, 8),
        };
        tips.SetToolTip(v, value ?? "");
        layout.Controls.Add(head, 0, row);
        layout.Controls.Add(v, 1, row);
        row++;
    }

    TabPage BuildPermissionsTab() {
        var page = new TabPage(T("İzinler")) { Tag = "permissions", Padding = new Padding(12) };
        var layout = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1 };
        layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        rulesView = new ListView { View = View.Details, CheckBoxes = true, FullRowSelect = true, Dock = DockStyle.Fill, MultiSelect = false };
        rulesView.Columns.Add("", 30);
        rulesView.Columns.Add(T("İzin"), 80);
        rulesView.Columns.Add(T("Komut deseni"), 420);
        foreach (RuleRow r in snap.rules ?? new List<RuleRow>()) {
            var item = new ListViewItem(new string[] { "", r.decision ?? "", r.pattern ?? "" }) { Checked = r.enabled, Tag = r.id ?? "" };
            rulesView.Items.Add(item);
        }
        rulesView.ItemChecked += (o, e) => { /* applied on save */ };
        rulesView.SelectedIndexChanged += (o, e) => FillRuleEditor();
        layout.Controls.Add(rulesView, 0, 0);
        var editor = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 5, AutoSize = true };
        patternBox = new TextBox { Dock = DockStyle.Fill };
        decisionBox = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Width = 90 };
        decisionBox.Items.AddRange(new object[] { "deny", "ask", "allow" });
        decisionBox.SelectedIndex = 1;
        ruleEnabledBox = new CheckBox { Text = T("Etkin"), Checked = true, AutoSize = true };
        var addBtn = new Button { Text = T("Kural ekle"), AutoSize = true };
        addBtn.Click += (o, e) => AddRule();
        var delBtn = new Button { Text = T("Sil"), AutoSize = true };
        delBtn.Click += (o, e) => DeleteRule();
        editor.Controls.Add(patternBox, 0, 0);
        editor.Controls.Add(decisionBox, 1, 0);
        editor.Controls.Add(ruleEnabledBox, 2, 0);
        editor.Controls.Add(addBtn, 3, 0);
        editor.Controls.Add(delBtn, 4, 0);
        layout.Controls.Add(editor, 0, 1);
        var info = new TextBox {
            Text = (snap.accessText ?? "") + "\r\n" + (snap.categoriesText ?? "") + "\r\n" + T("Açık engelleme kuralları her zaman önceliklidir."),
            ReadOnly = true, BorderStyle = BorderStyle.FixedSingle, Multiline = true, Height = 64, Dock = DockStyle.Bottom, ScrollBars = ScrollBars.Vertical
        };
        page.Controls.Add(layout);
        page.Controls.Add(info);
        info.BringToFront();
        return page;
    }

    void FillRuleEditor() {
        if (rulesView.SelectedItems.Count == 0) return;
        var item = rulesView.SelectedItems[0];
        patternBox.Text = item.SubItems[2].Text;
        string d = item.SubItems[1].Text;
        decisionBox.SelectedIndex = d == "deny" ? 0 : (d == "allow" ? 2 : 1);
        ruleEnabledBox.Checked = item.Checked;
    }

    void AddRule() {
        string pattern = (patternBox.Text ?? "").Trim();
        if (pattern.Length == 0) return;
        string decision = decisionBox.SelectedItem as string;
        if (decision != "deny" && decision != "ask" && decision != "allow") decision = "ask";
        var item = new ListViewItem(new string[] { "", decision, pattern }) { Checked = ruleEnabledBox.Checked, Tag = Guid.NewGuid().ToString("N") };
        rulesView.Items.Add(item);
        patternBox.Text = "";
    }

    void DeleteRule() {
        if (rulesView.SelectedItems.Count == 0) return;
        rulesView.Items.Remove(rulesView.SelectedItems[0]);
    }

    TabPage BuildApprovalsTab() {
        var page = new TabPage(T("Bekleyen onaylar")) { Tag = "approvals", Padding = new Padding(12) };
        var layout = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1 };
        layout.RowStyles.Add(new RowStyle(SizeType.Percent, 55));
        layout.RowStyles.Add(new RowStyle(SizeType.Percent, 45));
        approvalsView = new ListView { View = View.Details, FullRowSelect = true, Dock = DockStyle.Fill, MultiSelect = false };
        approvalsView.Columns.Add(T("İşlem onayı"), 160);
        approvalsView.Columns.Add(T("Çalışma dizini"), 380);
        approvalsView.Columns.Add(T("Kalan süre:"), 80);
        var rows = snap.approvals ?? new List<PendingRow>();
        if (rows.Count == 0) {
            var empty = new ListViewItem(new string[] { T("Bekleyen işlem yok."), "", "" });
            empty.ForeColor = SystemColors.GrayText;
            approvalsView.Items.Add(empty);
        }
        foreach (PendingRow r in rows) {
            var item = new ListViewItem(new string[] {
                r.action ?? "", r.target ?? "", r.expiresInSec.ToString() + " " + T("sn")
            }) { Tag = r.id ?? "" };
            approvalsView.Items.Add(item);
        }
        approvalsView.SelectedIndexChanged += (o, e) => FillApprovalPreview();
        layout.Controls.Add(approvalsView, 0, 0);
        var bottom = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1 };
        bottom.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        bottom.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        approvalPreview = new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, Dock = DockStyle.Fill };
        bottom.Controls.Add(approvalPreview, 0, 0);
        var deciders = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.RightToLeft, AutoSize = true };
        var deny = new Button { Text = T("Reddet"), AutoSize = true };
        deny.Click += (o, e) => DecideSelected("deny");
        var once = new Button { Text = T("Bir kez izin ver"), AutoSize = true };
        once.Click += (o, e) => DecideSelected("once");
        deciders.Controls.Add(deny);
        deciders.Controls.Add(once);
        bottom.Controls.Add(deciders, 0, 1);
        layout.Controls.Add(bottom, 0, 1);
        page.Controls.Add(layout);
        return page;
    }

    void FillApprovalPreview() {
        approvalPreview.Text = "";
        if (approvalsView.SelectedItems.Count == 0) return;
        string id = approvalsView.SelectedItems[0].Tag as string;
        if (string.IsNullOrEmpty(id)) return;
        foreach (PendingRow r in snap.approvals ?? new List<PendingRow>()) {
            if (r.id == id) {
                string preview = r.preview ?? "";
                approvalPreview.Text = preview.Length > 2000 ? preview.Substring(0, 2000) : preview;
                return;
            }
        }
    }

    void DecideSelected(string choice) {
        if (approvalsView.SelectedItems.Count == 0) return;
        var item = approvalsView.SelectedItems[0];
        string id = item.Tag as string;
        if (string.IsNullOrEmpty(id) || !Regex.IsMatch(id, "^[a-f0-9]{48}$")) return;
        foreach (DecisionRow d in decisions) { if (d.id == id) return; }
        decisions.Add(new DecisionRow { id = id, choice = choice });
        item.ForeColor = SystemColors.GrayText;
    }

    TabPage BuildAuditTab() {
        var page = new TabPage(T("Denetim kayıtları")) { Tag = "audit", Padding = new Padding(12) };
        var lines = snap.audit ?? new List<string>();
        auditBox = new TextBox {
            Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Both, Dock = DockStyle.Fill,
            Font = new Font(FontFamily.GenericMonospace, 9),
            Text = lines.Count == 0 ? T("Bekleyen işlem yok.") : string.Join("\r\n", lines.ToArray())
        };
        page.Controls.Add(auditBox);
        return page;
    }

    public string CollectResult() {
        var ser = new JavaScriptSerializer();
        var rules = new List<RuleRow>();
        foreach (ListViewItem item in rulesView.Items) {
            rules.Add(new RuleRow {
                id = item.Tag as string,
                decision = item.SubItems[1].Text,
                pattern = item.SubItems[2].Text,
                enabled = item.Checked
            });
        }
        var result = new Dictionary<string, object> {
            { "action", "save" },
            { "autostart", autostartBox.Checked },
            { "autoUpdate", autoUpdateBox.Checked },
            { "rules", rules },
            { "decisions", decisions }
        };
        return ser.Serialize(result);
    }

    public bool ValidateLayout() {
        if (tabs.TabPages.Count != 4) return false;
        foreach (TabPage p in tabs.TabPages) { if (p.Controls.Count == 0) return false; }
        if (rulesView.Columns.Count != 3 || approvalsView.Columns.Count != 3) return false;
        if (string.IsNullOrEmpty(Text)) return false;
        if (ClientSize.Width < 860 || ClientSize.Height < 600) return false;
        if (tabs.ItemSize.Height < 30) return false;
        if (autostartBox == null || autoUpdateBox == null) return false;
        if (patternBox == null || decisionBox == null || ruleEnabledBox == null) return false;
        if (approvalPreview == null || auditBox == null) return false;
        // Every labeled row must carry a readable label (localization present).
        foreach (TabPage p in tabs.TabPages) { if (string.IsNullOrEmpty(p.Text)) return false; }
        return true;
    }

    protected override void Dispose(bool disposing) {
        if (disposing) { tips.Dispose(); tabs.Dispose(); }
        base.Dispose(disposing);
    }
}

internal static class Program {
    [STAThread] static int Main(string[] args) {
        try {
            string theme = "System";
            bool validate = false;
            string tab = null;
            for (int i = 0; i < args.Length; i++) {
                if (args[i] == "--theme" && i + 1 < args.Length) theme = args[++i];
                else if (args[i] == "--validate") validate = true;
                else if (args[i] == "--tab" && i + 1 < args.Length) tab = args[++i];
                else return 2;
            }
            if (theme != "System" && theme != "Light" && theme != "Dark") return 2;
            string raw = Console.In.ReadToEnd();
            if (raw.Length == 0 || raw.Length > 1048576) return 2;
            var ser = new JavaScriptSerializer();
            ser.MaxJsonLength = 1048576;
            SettingsSnapshot snap;
            try { snap = ser.Deserialize<SettingsSnapshot>(raw); } catch { return 2; }
            if (snap == null) return 2;
            if (!string.IsNullOrEmpty(tab)) snap.initialTab = tab;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var form = new SettingsForm(snap, theme)) {
                if (validate) {
                    if (!form.ValidateLayout()) return 3;
                    Console.WriteLine("validated");
                    return 0;
                }
                DialogResult r = form.ShowDialog();
                if (!form.WasShown) return 4;
                if (r == DialogResult.OK) Console.WriteLine(form.CollectResult());
                else Console.WriteLine("{\"action\":\"cancel\"}");
                Console.Out.Flush();
                return 0;
            }
        } catch (Exception ex) {
            // Bounded ASCII diagnostic on stderr; Node drains it without
            // dumping payloads. Type name only: no paths, tokens, or content.
            try { Console.Error.WriteLine("settings failed: " + ex.GetType().Name); } catch { }
            return 1;
        }
    }
}
