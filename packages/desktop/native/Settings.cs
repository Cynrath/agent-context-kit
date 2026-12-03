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
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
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
    // Scoped consent metadata (TASK-0135). Absent on legacy/manual rules;
    // always round-tripped verbatim so a panel save never silently strips
    // (and thereby widens) an existing scoped grant.
    public string exe { get; set; }
    public string cwd { get; set; }
    public string scope { get; set; }
    public long expiresAt { get; set; }
    public long lastUsedAt { get; set; }
}

public sealed class ConsentRow {
    public string id { get; set; }
    public string root { get; set; }
    public long grantedAt { get; set; }
}

public sealed class ConsentLists {
    public List<ConsentRow> persistent { get; set; }
    public List<ConsentRow> blocked { get; set; }
}

public sealed class PendingRow {
    public string id { get; set; }
    public string action { get; set; }
    public string target { get; set; }
    public string preview { get; set; }
    public long expiresInSec { get; set; }
}

public sealed class TunnelProfileRow {
    public string profile { get; set; }
    public string root { get; set; }
    public string cwd { get; set; }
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
    public string languageSetting { get; set; }
    public string theme { get; set; }
    public string accessText { get; set; }
    public string categoriesText { get; set; }
    public List<string> workspaces { get; set; }
    public string unknownDecision { get; set; }
    public bool externalApproval { get; set; }
    public Dictionary<string, string> categories { get; set; }
    public string defaultCwd { get; set; }
    public bool defaultCwdValid { get; set; }
    public List<string> recentCwds { get; set; }
    public TunnelProfileRow tunnelProfile { get; set; }
    public bool tunnelProfileValid { get; set; }
    public string transport { get; set; }
    public List<RuleRow> rules { get; set; }
    public List<PendingRow> approvals { get; set; }
    public List<string> audit { get; set; }
    public ConsentLists readConsents { get; set; }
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

// Windows Shell common-item dialog (IFileDialog + FOS_PICKFOLDERS).
// Keeps the existing .NET Framework/C# 5 build dependency-free.
internal static class ExplorerFolderPicker {
    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ShellItem {
        void BindToHandler(IntPtr bindContext, ref Guid handler, ref Guid iid, out IntPtr result);
        void GetParent(out ShellItem parent);
        void GetDisplayName(uint kind, [MarshalAs(UnmanagedType.LPWStr)] out string name);
        void GetAttributes(uint mask, out uint attributes);
        void Compare(ShellItem item, uint hint, out int order);
    }

    [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface FileDialog {
        [PreserveSig] int Show(IntPtr owner);
        void SetFileTypes(uint count, IntPtr types);
        void SetFileTypeIndex(uint index);
        void GetFileTypeIndex(out uint index);
        void Advise(IntPtr events, out uint cookie);
        void Unadvise(uint cookie);
        void SetOptions(uint options);
        void GetOptions(out uint options);
        void SetDefaultFolder(ShellItem folder);
        void SetFolder(ShellItem folder);
        void GetFolder(out ShellItem folder);
        void GetCurrentSelection(out ShellItem item);
        void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
        void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string name);
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string text);
        void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string text);
        void GetResult(out ShellItem item);
        void AddPlace(ShellItem item, uint placement);
        void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string extension);
        void Close(int result);
        void SetClientGuid(ref Guid guid);
        void ClearClientData();
        void SetFilter(IntPtr filter);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern int SHCreateItemFromParsingName(
        [MarshalAs(UnmanagedType.LPWStr)] string path, IntPtr bindContext,
        ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out ShellItem item);

    internal static string Pick(IntPtr owner, string title, string start, int purpose) {
        FileDialog dialog = null;
        ShellItem initial = null;
        ShellItem selected = null;
        try {
            dialog = (FileDialog)Activator.CreateInstance(Type.GetTypeFromCLSID(
                new Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")));
            // Different stable client identities keep Shell recent-folder state
            // separate for workspace, default cwd, tunnel root and tunnel cwd.
            Guid client = new Guid(0x6c731209, 0x37e1, 0x4bfd, 0x81, 0x43, 0xa5, 0x1d, 0x18, 0x61, 0x55, (byte)purpose);
            dialog.SetClientGuid(ref client);
            uint opts;
            dialog.GetOptions(out opts);
            // NOCHANGEDIR | PICKFOLDERS | FORCEFILESYSTEM | PATHMUSTEXIST.
            dialog.SetOptions(opts | 0x8u | 0x20u | 0x40u | 0x800u);
            dialog.SetTitle(title);
            if (!string.IsNullOrEmpty(start) && System.IO.Directory.Exists(start)) {
                Guid iid = typeof(ShellItem).GUID;
                if (SHCreateItemFromParsingName(start, IntPtr.Zero, ref iid, out initial) >= 0 && initial != null)
                    dialog.SetFolder(initial);
            }
            int hr = dialog.Show(owner);
            if (hr == unchecked((int)0x800704C7)) return null; // user cancelled
            Marshal.ThrowExceptionForHR(hr);
            dialog.GetResult(out selected);
            string path;
            selected.GetDisplayName(0x80058000u, out path); // SIGDN_FILESYSPATH
            return System.IO.Directory.Exists(path) ? path : null;
        } finally {
            if (selected != null) Marshal.ReleaseComObject(selected);
            if (initial != null) Marshal.ReleaseComObject(initial);
            if (dialog != null) Marshal.ReleaseComObject(dialog);
        }
    }
}

internal sealed class SettingsForm : Form {
    readonly SettingsSnapshot snap;
    readonly Dictionary<string, string> strings;
    readonly List<DecisionRow> decisions = new List<DecisionRow>();
    CheckBox autostartBox;
    CheckBox autoUpdateBox;
    ComboBox languageBox;
    ComboBox themeBox;
    Button startBtn;
    Button stopBtn;
    Button restartBtn;
    Button refreshBtn;
    Button quitBtn;
    Label lifecycleMessage;
    Label connValue;
    Label brokerValue;
    Label nativeValue;
    GroupBox tunnelGroup;
    TableLayoutPanel tunnelPanel;
    Label tunnelValue;
    Label tunnelValidityValue;
    TextBox tunnelNameBox;
    ComboBox tunnelRootBox;
    ComboBox tunnelCwdBox;
    Button tunnelRootBrowseBtn;
    Button tunnelCwdBrowseBtn;
    Button tunnelConnectBtn;
    Button tunnelDisconnectBtn;
    bool lifecycleBusy;
    bool tunnelBusy;
    bool saveBusy;
    bool applyingSnapshot;
    Button saveButton;
    Button closeButton;
    Label saveStatus;
    readonly object respLock = new object();
    Dictionary<string, string> responses = new Dictionary<string, string>();
    bool readerStarted;
    ListView workspacesView;
    Button wsAddBtn;
    Button wsEditBtn;
    Button wsRemoveBtn;
    ComboBox defaultCwdBox;
    Button defaultBrowseBtn;
    CheckBox newRootsConfirmBox;
    ComboBox unknownBox;
    CheckBox externalBox;
    ComboBox readCatBox;
    ComboBox writeCatBox;
    ComboBox networkCatBox;
    ComboBox dangerCatBox;
    ComboBox otherCatBox;
    TableLayoutPanel workspacePanel;
    TableLayoutPanel categoryPanel;
    ListView rulesView;
    TextBox patternBox;
    ComboBox decisionBox;
    CheckBox ruleEnabledBox;
    Button addRuleBtn;
    Button updateRuleBtn;
    Button delRuleBtn;
    TableLayoutPanel editorPanel;
    TextBox infoBox;
    // Scoped-rule source of truth (TASK-0135): the ListView is only a
    // filtered projection; saves serialize this list so filtering, column
    // display and metadata (exe/cwd/scope/expiry) never drop data.
    List<RuleRow> ruleSource = new List<RuleRow>();
    TextBox ruleFilterBox;
    Label ruleScopeValue;
    ListView persistentView;
    ListView blockedView;
    Button revokeLiveBtn;
    Button revokeAllBtn;
    Button revokePersistentBtn;
    Button removeBlockBtn;
    ListView approvalsView;
    TextBox approvalPreview;
    TableLayoutPanel bottomPanel;
    Button denyBtn;
    Button onceBtn;
    TextBox auditBox;
    readonly TabControl tabs;
    readonly ToolTip tips = new ToolTip();
    readonly bool useDark;
    readonly bool useHigh;
    internal bool WasShown;
    bool quietShown;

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
        closeButton = new Button { Text = T("Kapat"), Width = 120, Height = 36, DialogResult = DialogResult.Cancel, Margin = new Padding(8, 8, 0, 8) };
        saveButton = new Button { Text = SaveText(), Width = 120, Height = 36, Margin = new Padding(8, 8, 0, 8) };
        saveButton.Click += (o, e) => SavePatch(new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(CollectResult()));
        saveStatus = new Label { AutoSize = true, MaximumSize = new Size(420, 36), Margin = new Padding(8, 12, 0, 0) };
        buttons.Controls.Add(closeButton);
        buttons.Controls.Add(saveButton);
        buttons.Controls.Add(saveStatus);
        Controls.Add(buttons);
        CancelButton = closeButton;
        FormClosing += (o, e) => { if (saveBusy && e.CloseReason == CloseReason.UserClosing) e.Cancel = true; };
        SettingsTheme.Apply(this, useDark, useHigh);
        SyncWorkspaceChoices();
        UpdateActionButtons();
        languageBox.SelectionChangeCommitted += (o, e) => SavePreference("language", SelectedLanguage());
        themeBox.SelectionChangeCommitted += (o, e) => SavePreference("theme", SelectedTheme());
        defaultCwdBox.SelectionChangeCommitted += (o, e) => SavePreference("defaultCwd", String.IsNullOrWhiteSpace(defaultCwdBox.Text) ? null : defaultCwdBox.Text);
        autostartBox.CheckedChanged += (o, e) => SavePreference("autostart", autostartBox.Checked);
        autoUpdateBox.CheckedChanged += (o, e) => SavePreference("autoUpdate", autoUpdateBox.Checked);
        Shown += (o, e) => {
            WasShown = true;
            Activate();
            if (!quietShown) {
                try { Console.WriteLine("shown"); Console.Out.Flush(); } catch { }
            }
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

    // Language and theme are real selectors, not display labels. The stored
    // values ("system" or a catalog code; "System"/"Light"/"Dark") round-trip
    // through CollectResult and are re-validated by the Node resident.
    void AddSelectorRow(TableLayoutPanel layout, string label, Control box, ref int row) {
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        var head = new Label {
            Text = label, AutoSize = true, Margin = new Padding(0, 8, 12, 8),
            Font = new Font(SystemFonts.MessageBoxFont.FontFamily, 10, FontStyle.Bold),
        };
        layout.Controls.Add(head, 0, row);
        layout.Controls.Add(box, 1, row);
        row++;
    }

    ComboBox BuildLanguageBox() {
        languageBox = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Dock = DockStyle.Top };
        languageBox.Items.Add(T("system"));
        var names = new List<string>();
        if (snap.ui != null && snap.ui.languages != null) {
            foreach (string name in snap.ui.languages.Values) {
                if (!names.Contains(name)) names.Add(name);
            }
        }
        names.Sort();
        foreach (string name in names) languageBox.Items.Add(name);
        string setting = snap.languageSetting ?? "system";
        int sel = 0;
        if (setting != "system") {
            string want = null;
            if (snap.ui != null && snap.ui.languages != null) snap.ui.languages.TryGetValue(setting, out want);
            if (want == null) want = setting;
            for (int i = 1; i < languageBox.Items.Count; i++) {
                if (string.Equals(languageBox.Items[i] as string, want, StringComparison.Ordinal)) { sel = i; break; }
            }
        }
        languageBox.SelectedIndex = sel;
        return languageBox;
    }

    ComboBox BuildThemeBox() {
        themeBox = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Dock = DockStyle.Top };
        themeBox.Items.AddRange(new object[] { "System", "Light", "Dark" });
        string want = snap.theme ?? "System";
        int sel = 0;
        for (int i = 0; i < themeBox.Items.Count; i++) {
            if (string.Equals(themeBox.Items[i] as string, want, StringComparison.OrdinalIgnoreCase)) { sel = i; break; }
        }
        themeBox.SelectedIndex = sel;
        return themeBox;
    }

    string SelectedLanguage() {
        if (languageBox == null || languageBox.SelectedIndex <= 0) return "system";
        string name = languageBox.SelectedItem as string;
        if (snap.ui != null && snap.ui.languages != null) {
            foreach (KeyValuePair<string, string> kv in snap.ui.languages) {
                if (string.Equals(kv.Value, name, StringComparison.Ordinal)) return kv.Key;
            }
        }
        return "system";
    }

    string SelectedTheme() {
        if (themeBox == null) return "System";
        string v = themeBox.SelectedItem as string;
        if (v == "Light" || v == "Dark") return v;
        return "System";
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
        connValue = AddRow(layout, T("Bağlantı"), StatusText(), ref row);
        AddRow(layout, T("Durum dizini"), snap.stateDir ?? "", ref row);
        brokerValue = AddRow(layout, T("Yerel işlem"), BrokerText(), ref row);
        nativeValue = AddRow(layout, T("Yerel onay"), NativeText(), ref row);
        AddSelectorRow(layout, T("Dil"), BuildLanguageBox(), ref row);
        AddSelectorRow(layout, T("Tema"), BuildThemeBox(), ref row);
        // Lifecycle management: same controller transitions as the tray
        // (Start/Stop/Restart/Quit/Refresh). Requests go over stdout, answers
        // arrive on stdin; the UI never blocks while waiting.
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        var mgmtHead = new Label {
            Text = T("Yönetim"), AutoSize = true, Margin = new Padding(0, 8, 12, 8),
            Font = new Font(SystemFonts.MessageBoxFont.FontFamily, 10, FontStyle.Bold),
        };
        layout.Controls.Add(mgmtHead, 0, row);
        layout.SetColumnSpan(mgmtHead, 2);
        row++;
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        var btns = new FlowLayoutPanel {
            Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink,
            FlowDirection = FlowDirection.LeftToRight, Margin = new Padding(0, 0, 0, 0)
        };
        startBtn = LifecycleButton(T("Başlat"), "start");
        stopBtn = LifecycleButton(T("Durdur"), "stop");
        restartBtn = LifecycleButton(T("Yeniden başlat"), "restart");
        refreshBtn = LifecycleButton(T("Yenile"), "refresh");
        quitBtn = LifecycleButton(T("Tamamen çık"), "quit");
        btns.Controls.Add(startBtn);
        btns.Controls.Add(stopBtn);
        btns.Controls.Add(restartBtn);
        btns.Controls.Add(refreshBtn);
        btns.Controls.Add(quitBtn);
        layout.Controls.Add(btns, 0, row);
        layout.SetColumnSpan(btns, 2);
        row++;
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        lifecycleMessage = new Label {
            Text = "", AutoSize = true, Margin = new Padding(0, 4, 0, 8),
            ForeColor = SystemColors.GrayText, MaximumSize = new Size(900, 0)
        };
        layout.Controls.Add(lifecycleMessage, 0, row);
        layout.SetColumnSpan(lifecycleMessage, 2);
        row++;
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        tunnelGroup = BuildTunnelGroup();
        layout.Controls.Add(tunnelGroup, 0, row);
        layout.SetColumnSpan(tunnelGroup, 2);
        row++;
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

    string TunnelStatusText() {
        string t = snap.transport ?? "stopped";
        if (t == "running") return T("Bağlı");
        if (t == "starting") return T("Bağlanıyor");
        if (t == "failed") return T("Yerel işlem başarısız");
        if (t == "stopped") return T("Kapalı");
        return t;
    }

    string TunnelValidityText() {
        if (snap.tunnelProfile == null) return T("Yok");
        return snap.tunnelProfileValid ? T("Güncel") : T("Kontrol ediliyor");
    }

    GroupBox BuildTunnelGroup() {
        var group = new GroupBox { Text = T("Bağlantı profili"), Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Margin = new Padding(0, 0, 0, 8) };
        tunnelPanel = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink };
        tunnelPanel.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        tunnelPanel.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        int row = 0;
        tunnelPanel.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        var statusHead = new Label {
            Text = T("Bağlantı"), AutoSize = true, Margin = new Padding(0, 8, 12, 0),
            Font = new Font(SystemFonts.MessageBoxFont.FontFamily, 10, FontStyle.Bold),
        };
        tunnelPanel.Controls.Add(statusHead, 0, row);
        var statusRow = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, ColumnCount = 2, Margin = new Padding(0, 0, 0, 0) };
        statusRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        statusRow.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        tunnelValue = new Label { Text = TunnelStatusText(), AutoSize = true, Margin = new Padding(0, 8, 0, 0) };
        statusRow.Controls.Add(tunnelValue, 0, 0);
        tunnelValidityValue = new Label { Text = TunnelValidityText(), AutoSize = true, Margin = new Padding(12, 8, 0, 0), ForeColor = SystemColors.GrayText };
        statusRow.Controls.Add(tunnelValidityValue, 1, 0);
        tunnelPanel.Controls.Add(statusRow, 1, row);
        row++;
        tunnelPanel.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        var nameHead = new Label {
            Text = T("Profil adı"), AutoSize = true, Margin = new Padding(0, 8, 12, 0),
            Font = new Font(SystemFonts.MessageBoxFont.FontFamily, 10, FontStyle.Bold),
        };
        tunnelPanel.Controls.Add(nameHead, 0, row);
        tunnelNameBox = new TextBox { Dock = DockStyle.Fill, MinimumSize = new Size(200, 0), Margin = new Padding(0, 4, 0, 0) };
        tunnelNameBox.Text = (snap.tunnelProfile != null && !string.IsNullOrEmpty(snap.tunnelProfile.profile)) ? snap.tunnelProfile.profile : "local-readonly";
        tunnelPanel.Controls.Add(tunnelNameBox, 1, row);
        row++;
        tunnelPanel.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        var rootHead = new Label {
            Text = T("Yetkili proje kökü"), AutoSize = true, Margin = new Padding(0, 8, 12, 0),
            Font = new Font(SystemFonts.MessageBoxFont.FontFamily, 10, FontStyle.Bold),
        };
        tunnelPanel.Controls.Add(rootHead, 0, row);
        var rootRow = PickRow(out tunnelRootBox, out tunnelRootBrowseBtn, TunnelRootChoices(), TunnelStoredRoot());
        tunnelRootBrowseBtn.Click += (o, e) => BrowseTunnelRoot();
        tunnelRootBox.SelectionChangeCommitted += (o, e) => SyncWorkspaceChoices();
        tunnelPanel.Controls.Add(rootRow, 1, row);
        row++;
        tunnelPanel.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        var cwdHead = new Label {
            Text = T("Çalışma dizini"), AutoSize = true, Margin = new Padding(0, 8, 12, 0),
            Font = new Font(SystemFonts.MessageBoxFont.FontFamily, 10, FontStyle.Bold),
        };
        tunnelPanel.Controls.Add(cwdHead, 0, row);
        var cwdRow = PickRow(out tunnelCwdBox, out tunnelCwdBrowseBtn, TunnelCwdChoices(), TunnelStoredCwd());
        tunnelCwdBrowseBtn.Click += (o, e) => BrowseTunnelCwd();
        tunnelPanel.Controls.Add(cwdRow, 1, row);
        row++;
        tunnelPanel.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        var connBtns = new FlowLayoutPanel {
            Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink,
            FlowDirection = FlowDirection.LeftToRight, Margin = new Padding(0, 6, 0, 0)
        };
        tunnelConnectBtn = new Button { Text = T("Bağlan"), Tag = "tunnel-connect", AutoSize = true, MinimumSize = new Size(88, 32) };
        tunnelConnectBtn.Click += TunnelClicked;
        tunnelDisconnectBtn = new Button { Text = T("Bağlantıyı kes"), Tag = "tunnel-disconnect", AutoSize = true, MinimumSize = new Size(88, 32) };
        tunnelDisconnectBtn.Click += TunnelClicked;
        connBtns.Controls.Add(tunnelConnectBtn);
        connBtns.Controls.Add(tunnelDisconnectBtn);
        tunnelPanel.Controls.Add(new Label { Text = "", AutoSize = true }, 0, row);
        tunnelPanel.Controls.Add(connBtns, 1, row);
        row++;
        group.Controls.Add(tunnelPanel);
        return group;
    }

    TableLayoutPanel PickRow(out ComboBox box, out Button browse, System.Collections.IEnumerable choices, string current) {
        var row = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, ColumnCount = 2, Margin = new Padding(0, 0, 0, 0) };
        row.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        row.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        box = new ComboBox { Dock = DockStyle.Fill, MinimumSize = new Size(200, 0), Margin = new Padding(0, 4, 0, 0) };
        box.Items.Add("");
        if (choices != null) {
            foreach (object c in choices) {
                string s = c as string;
                if (!string.IsNullOrEmpty(s) && !box.Items.Contains(s)) box.Items.Add(s);
            }
        }
        box.Text = current ?? "";
        tips.SetToolTip(box, T("Mutlak dizin yolu"));
        browse = new Button { Text = "...", AutoSize = true, MinimumSize = new Size(44, 0), Margin = new Padding(4, 4, 0, 0) };
        tips.SetToolTip(browse, T("Dizin ekle"));
        row.Controls.Add(box, 0, 0);
        row.Controls.Add(browse, 1, 0);
        return row;
    }

    System.Collections.ArrayList TunnelRootChoices() {
        var list = new System.Collections.ArrayList();
        if (snap.workspaces != null) foreach (string w in snap.workspaces) list.Add(w);
        return list;
    }

    string TunnelStoredRoot() {
        return snap.tunnelProfile != null ? snap.tunnelProfile.root : null;
    }

    System.Collections.ArrayList TunnelCwdChoices() {
        var list = new System.Collections.ArrayList();
        if (snap.workspaces != null) foreach (string w in snap.workspaces) list.Add(w);
        if (snap.tunnelProfile != null && !string.IsNullOrEmpty(snap.tunnelProfile.cwd)) list.Add(snap.tunnelProfile.cwd);
        if (!string.IsNullOrEmpty(snap.defaultCwd)) list.Add(snap.defaultCwd);
        return list;
    }

    string TunnelStoredCwd() {
        return snap.tunnelProfile != null ? snap.tunnelProfile.cwd : null;
    }

    void BrowseTunnelRoot() {
        string picked = PickFolder(string.IsNullOrEmpty(tunnelRootBox.Text) ? null : tunnelRootBox.Text, 3);
        if (string.IsNullOrEmpty(picked)) return;
        var roots = new List<string>();
        foreach (ListViewItem item in workspacesView.Items) roots.Add(item.Text);
        if (!WithinAny(roots, picked)) {
            MessageBox.Show(this, T("Yetkili proje kökü"), T("Mutlak dizin yolu"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }
        AddChoice(tunnelRootBox, picked);
        tunnelRootBox.Text = picked;
        SyncWorkspaceChoices();
    }

    void BrowseTunnelCwd() {
        string picked = PickFolder(string.IsNullOrEmpty(tunnelCwdBox.Text) ? null : tunnelCwdBox.Text, 4);
        if (string.IsNullOrEmpty(picked)) return;
        if (!UnderRoot(tunnelRootBox.Text, picked)) {
            MessageBox.Show(this, T("Yetkili proje kökü"), T("Mutlak dizin yolu"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }
        AddChoice(tunnelCwdBox, picked);
        tunnelCwdBox.Text = picked;
    }

    void TunnelClicked(object sender, EventArgs e) {
        Button b = sender as Button;
        if (b == null) return;
        string op = b.Tag as string;
        if (op != "tunnel-connect" && op != "tunnel-disconnect") return;
        BeginListen();
        SetLifecycleBusy(true);
        SetTunnelBusy(true);
        SetMessage("");
        Dictionary<string, object> profile = op == "tunnel-connect" ? CollectTunnelProfile() : null;
        Thread worker = new Thread(delegate() {
            LifecycleRequest(op, profile);
            try {
                if (!IsDisposed) Invoke(new Action(delegate { SetTunnelBusy(false); }));
            } catch { try { SetTunnelBusy(false); } catch { } }
        });
        worker.IsBackground = true;
        worker.Start();
    }

    void SetTunnelBusy(bool busy) {
        tunnelBusy = busy;
        UpdateActionButtons();
    }

    string BrokerText() {
        return (snap.brokerDir ?? "") + " · " + snap.pending + " " + T("Bekleyen onaylar").ToLowerInvariant();
    }
    string NativeText() {
        return (snap.nativeDigest ?? "—") + " · " + (snap.nativeValid ? T("Güncel") : T("Kontrol ediliyor"));
    }

    Label AddRow(TableLayoutPanel layout, string label, string value, ref int row) {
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
        return v;
    }

    Button LifecycleButton(string text, string op) {
        var b = new Button { Text = text, Tag = op, AutoSize = true, MinimumSize = new Size(88, 32) };
        b.Click += LifecycleClicked;
        return b;
    }

    public void BeginListen() {
        if (readerStarted) return;
        readerStarted = true;
        Thread reader = new Thread(ReadLoop);
        reader.IsBackground = true;
        reader.Start();
    }

    void ReadLoop() {
        try {
            string line;
            while ((line = Console.In.ReadLine()) != null) {
                HandleIncoming(line);
            }
        } catch { }
    }

    void HandleIncoming(string line) {
        string s = line.Trim();
        if (s.Length == 0 || !s.StartsWith("{")) return;
        try {
            var ser = new JavaScriptSerializer();
            var doc = ser.Deserialize<Dictionary<string, object>>(s);
            if (doc == null) return;
            if (doc.ContainsKey("navigate")) {
                var nav = doc["navigate"] as Dictionary<string, object>;
                string tab = nav != null && nav.ContainsKey("tab") ? nav["tab"] as string : null;
                if (string.IsNullOrEmpty(tab)) return;
                try { BeginInvoke(new Action(delegate { SelectTab(tab); })); } catch { }
                return;
            }
            if (doc.ContainsKey("response")) {
                var resp = doc["response"] as Dictionary<string, object>;
                string id = resp != null && resp.ContainsKey("id") ? resp["id"] as string : null;
                if (string.IsNullOrEmpty(id)) return;
                lock (respLock) {
                    responses[id] = s;
                    Monitor.PulseAll(respLock);
                }
            }
        } catch { }
    }

    void SelectTab(string tab) {
        foreach (TabPage p in tabs.TabPages) {
            if ((string)p.Tag == tab) {
                tabs.SelectedTab = p;
                return;
            }
        }
    }

    void LifecycleClicked(object sender, EventArgs e) {
        Button b = sender as Button;
        if (b == null) return;
        string op = b.Tag as string;
        if (string.IsNullOrEmpty(op)) return;
        BeginListen();
        SetLifecycleBusy(true);
        SetMessage("");
        Thread worker = new Thread(delegate() { LifecycleRequest(op); });
        worker.IsBackground = true;
        worker.Start();
    }

    void SetLifecycleBusy(bool busy) {
        lifecycleBusy = busy;
        UpdateActionButtons();
    }

    void StyleAction(Button button, bool enabled, Color activeColor) {
        if (button == null || button.IsDisposed) return;
        button.Enabled = enabled;
        if (useHigh) return;
        button.FlatStyle = FlatStyle.Flat;
        button.FlatAppearance.BorderSize = 0;
        button.UseVisualStyleBackColor = false;
        button.BackColor = enabled ? activeColor : (useDark ? Color.FromArgb(55, 57, 59) : Color.FromArgb(230, 230, 230));
        button.ForeColor = enabled ? Color.White : (useDark ? Color.FromArgb(155, 155, 155) : Color.FromArgb(100, 100, 100));
    }

    void UpdateActionButtons() {
        bool idle = !lifecycleBusy && !tunnelBusy && !saveBusy;
        if (saveButton != null) saveButton.Enabled = idle;
        if (closeButton != null) closeButton.Enabled = !saveBusy;
        bool connecting = snap.transport == "starting";
        bool connected = snap.transport == "running";
        Color green = Color.FromArgb(16, 112, 69);
        Color red = Color.FromArgb(177, 45, 54);
        StyleAction(startBtn, idle && !snap.running, green);
        StyleAction(stopBtn, idle && snap.running, red);
        if (restartBtn != null) restartBtn.Enabled = idle && snap.running;
        if (refreshBtn != null) refreshBtn.Enabled = idle;
        if (quitBtn != null) quitBtn.Enabled = idle;
        StyleAction(tunnelConnectBtn, idle && snap.ready && !connected && !connecting, green);
        StyleAction(tunnelDisconnectBtn, idle && (connected || connecting), red);
    }

    void SetMessage(string text) {
        try {
            if (lifecycleMessage == null || lifecycleMessage.IsDisposed) return;
            if (lifecycleMessage.InvokeRequired) {
                lifecycleMessage.Invoke(new Action(delegate { SetMessage(text); }));
                return;
            }
            lifecycleMessage.Text = text ?? "";
        } catch { }
    }

    string WaitResponse(string id, int timeoutMs) {
        long end = Environment.TickCount + timeoutMs;
        lock (respLock) {
            while (!responses.ContainsKey(id)) {
                int left = (int)(end - Environment.TickCount);
                if (left <= 0) return null;
                Monitor.Wait(respLock, left);
            }
            string r = responses[id];
            responses.Remove(id);
            return r;
        }
    }

    // Wait for the resident to acknowledge each save; do not close the
    // window or discard the draft merely because the request was sent.
    void SavePreference(string key, object value) {
        if (!WasShown || quietShown || applyingSnapshot || saveBusy) return;
        SavePatch(new Dictionary<string, object> { { key, value } });
    }

    List<string> CurrentWorkspaces() {
        var roots = new List<string>();
        foreach (ListViewItem item in workspacesView.Items)
            if (!String.IsNullOrWhiteSpace(item.Text)) roots.Add(item.Text);
        return roots;
    }

    bool ConfirmWorkspace(string path) {
        return MessageBox.Show(this, T("Yeni köklere açık onay veriyorum") + "\r\n\r\n" + path,
            T("Yetkili proje kökü"), MessageBoxButtons.YesNo, MessageBoxIcon.Warning,
            MessageBoxDefaultButton.Button2) == DialogResult.Yes;
    }

    void SaveWorkspaces() {
        SavePatch(new Dictionary<string, object> {
            { "workspaces", CurrentWorkspaces() },
            { "newRootsConfirmed", newRootsConfirmBox.Checked }
        });
    }

    static string AsciiJson(object value) {
        return Regex.Replace(new JavaScriptSerializer().Serialize(value), "[\\u007f-\\uffff]",
            delegate(Match m) { return "\\u" + ((int)m.Value[0]).ToString("x4"); });
    }

    void SavePatch(Dictionary<string, object> patch) {
        if (!WasShown || quietShown || applyingSnapshot || saveBusy || lifecycleBusy || tunnelBusy) return;
        if (patch.ContainsKey("workspaces")) patch["expectedWorkspaces"] = snap.workspaces ?? new List<string>();
        if (patch.ContainsKey("rules")) patch["expectedRules"] = snap.rules ?? new List<RuleRow>();
        saveBusy = true;
        tabs.Enabled = false;
        UpdateActionButtons();
        saveStatus.Text = T("Kontrol ediliyor");
        SetMessage("");
        string id = Guid.NewGuid().ToString("N");
        var envelope = new Dictionary<string, object> {
            { "request", new Dictionary<string, object> { { "id", id }, { "op", "save-settings" }, { "patch", patch } } }
        };
        string payload = AsciiJson(envelope);
        Thread worker = new Thread(delegate() {
            Dictionary<string, object> response = null;
            string error = T("Yerel işlem başarısız");
            try {
                Console.WriteLine(payload);
                Console.Out.Flush();
                string raw = WaitResponse(id, 15000);
                if (raw == null) error += ": " + T("Yerel işlem zaman aşımı");
                else {
                    var doc = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(raw);
                    response = doc["response"] as Dictionary<string, object>;
                }
            } catch { }
            try {
                if (!IsDisposed) BeginInvoke(new Action(delegate { FinishSave(patch, response, error); }));
            } catch { }
        });
        worker.IsBackground = true;
        worker.Start();
    }

    void FinishSave(Dictionary<string, object> patch, Dictionary<string, object> response, string error) {
        saveBusy = false;
        tabs.Enabled = true;
        UpdateActionButtons();
        object v;
        bool ok = response != null && response.TryGetValue("ok", out v) && v is bool && (bool)v;
        string message = response != null && response.TryGetValue("message", out v) ? v as string : error;
        if (!ok) {
            saveStatus.Text = T("Yerel işlem başarısız");
            SetMessage(message ?? error);
            MessageBox.Show(this, message ?? error, T("Yerel işlem başarısız"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }
        // Update only the saved fields. Never overwrite other unsaved edits
        // with a complete snapshot just because a single preference changed.
        var fresh = response.TryGetValue("snapshot", out v) ? v as Dictionary<string, object> : null;
        applyingSnapshot = true;
        try {
            if (fresh != null && patch.ContainsKey("workspaces") && fresh.TryGetValue("workspaces", out v)) {
                var rows = v as System.Collections.IEnumerable;
                if (rows != null) {
                    var canonical = new System.Collections.ArrayList();
                    foreach (object row in rows) if (row is string) canonical.Add(row);
                    ReplaceWorkspaces(canonical);
                    newRootsConfirmBox.Checked = false;
                }
            }
            if (fresh != null && patch.ContainsKey("defaultCwd") && fresh.TryGetValue("defaultCwd", out v)) {
                ApplyDefaultCwd(v as string);
                if (fresh.TryGetValue("recentCwds", out v)) {
                    snap.recentCwds = new List<string>();
                    var rows = v as System.Collections.IEnumerable;
                    if (rows != null) foreach (object row in rows) if (row is string) snap.recentCwds.Add((string)row);
                }
            }
            if (fresh != null && patch.ContainsKey("rules") && fresh.TryGetValue("rules", out v)) {
                var rows = v as System.Collections.IEnumerable;
                if (rows != null) {
                    var canonical = new System.Collections.ArrayList();
                    foreach (object row in rows) canonical.Add(row);
                    ReplaceRules(canonical);
                }
            }
            if (patch.ContainsKey("decisions")) decisions.Clear();
        } finally { applyingSnapshot = false; }
        saveStatus.Text = T("Ayarlar kaydedildi.");
        SetMessage(message ?? T("Ayarlar kaydedildi."));
        // A root change can select or clear a default directory. Persist it
        // only after the root authorization succeeded, as its own narrow save.
        if (fresh != null && patch.ContainsKey("workspaces") && !patch.ContainsKey("defaultCwd")) {
            object stored;
            string previous = fresh.TryGetValue("defaultCwd", out stored) ? stored as string : null;
            string selected = String.IsNullOrWhiteSpace(defaultCwdBox.Text) ? null : defaultCwdBox.Text;
            if (!String.Equals(previous, selected, StringComparison.OrdinalIgnoreCase)) {
                SavePreference("defaultCwd", selected);
            }
        }
    }

    void LifecycleRequest(string op, Dictionary<string, object> profile = null, string target = null) {
        string id = Guid.NewGuid().ToString("N");
        try {
            var request = new Dictionary<string, object> { { "id", id }, { "op", op } };
            if (profile != null) request["profile"] = profile;
            if (!string.IsNullOrEmpty(target)) request["target"] = target;
            var envelope = new Dictionary<string, object> { { "request", request } };
            Console.WriteLine(AsciiJson(envelope));
            Console.Out.Flush();
        } catch {
            FinishLifecycle(T("Yerel işlem başarısız"));
            return;
        }
        string raw = WaitResponse(id, 15000);
        if (raw == null) {
            FinishLifecycle(T("Yerel işlem başarısız") + ": " + T("Yerel işlem zaman aşımı"));
            return;
        }
        try {
            var ser = new JavaScriptSerializer();
            var doc = ser.Deserialize<Dictionary<string, object>>(raw);
            var resp = doc["response"] as Dictionary<string, object>;
            bool ok = resp.ContainsKey("ok") && resp["ok"] is bool && (bool)resp["ok"];
            string message = resp.ContainsKey("message") ? resp["message"] as string : "";
            if (!ok) {
                FinishLifecycle(string.IsNullOrEmpty(message) ? T("Yerel işlem başarısız") : message);
                return;
            }
            if (resp.ContainsKey("snapshot")) {
                ApplySnapshot(resp["snapshot"] as Dictionary<string, object>, message);
                return;
            }
            if (resp.ContainsKey("state")) {
                ApplyState(resp["state"] as Dictionary<string, object>, message);
                return;
            }
            FinishLifecycle(string.IsNullOrEmpty(message) ? StatusText() : message);
        } catch {
            FinishLifecycle(T("Yerel işlem başarısız"));
        }
    }

    void FinishLifecycle(string message) {
        try {
            if (IsDisposed) return;
            if (InvokeRequired) {
                Invoke(new Action(delegate { FinishLifecycle(message); }));
                return;
            }
            SetLifecycleBusy(false);
            SetMessage(message ?? "");
        } catch { }
    }

    void ApplyState(Dictionary<string, object> state, string message) {
        try {
            if (IsDisposed) return;
            if (InvokeRequired) {
                Invoke(new Action(delegate { ApplyState(state, message); }));
                return;
            }
            if (state != null) {
                snap.running = state.ContainsKey("running") && state["running"] is bool && (bool)state["running"];
                snap.ready = state.ContainsKey("ready") && state["ready"] is bool && (bool)state["ready"];
                try { snap.pending = Convert.ToInt32(state.ContainsKey("pending") ? state["pending"] : snap.pending); } catch { }
                object tv;
                if (state.TryGetValue("transport", out tv) && tv is string) snap.transport = (string)tv;
                if (connValue != null && !connValue.IsDisposed) connValue.Text = StatusText();
                if (brokerValue != null && !brokerValue.IsDisposed) brokerValue.Text = BrokerText();
                if (tunnelValue != null && !tunnelValue.IsDisposed) tunnelValue.Text = TunnelStatusText();
            }
            SetLifecycleBusy(false);
            SetMessage(string.IsNullOrEmpty(message) ? StatusText() : message);
        } catch { }
    }

    void ApplySnapshot(Dictionary<string, object> snapDoc, string message) {
        try {
            if (IsDisposed) return;
            if (InvokeRequired) {
                Invoke(new Action(delegate { ApplySnapshot(snapDoc, message); }));
                return;
            }
            applyingSnapshot = true;
            if (snapDoc != null) {
                object v;
                if (snapDoc.TryGetValue("running", out v) && v is bool) snap.running = (bool)v;
                if (snapDoc.TryGetValue("ready", out v) && v is bool) snap.ready = (bool)v;
                if (snapDoc.TryGetValue("pending", out v)) {
                    try { snap.pending = Convert.ToInt32(v); } catch { }
                }
                if (connValue != null && !connValue.IsDisposed) connValue.Text = StatusText();
                if (brokerValue != null && !brokerValue.IsDisposed) brokerValue.Text = BrokerText();
                if (snapDoc.TryGetValue("rules", out v)) ReplaceRules(v as System.Collections.ArrayList);
                if (snapDoc.TryGetValue("approvals", out v)) ReplaceApprovals(v as System.Collections.ArrayList);
                if (snapDoc.TryGetValue("recentCwds", out v)) {
                    snap.recentCwds = new List<string>();
                    var recent = v as System.Collections.ArrayList;
                    if (recent != null) foreach (object entry in recent) if (entry is string) snap.recentCwds.Add((string)entry);
                }
                if (snapDoc.TryGetValue("workspaces", out v)) ReplaceWorkspaces(v as System.Collections.ArrayList);
                if (snapDoc.TryGetValue("unknownDecision", out v)) ApplyUnknown(v as string);
                if (snapDoc.TryGetValue("externalApproval", out v) && v is bool) ApplyExternal((bool)v);
                if (snapDoc.TryGetValue("categories", out v)) ApplyCategories(v as Dictionary<string, object>);
                if (snapDoc.TryGetValue("defaultCwd", out v)) ApplyDefaultCwd(v as string);
                if (snapDoc.TryGetValue("transport", out v)) ApplyTransport(v as string);
                if (snapDoc.TryGetValue("readConsents", out v)) {
                    try {
                        var ser = new JavaScriptSerializer();
                        string raw = ser.Serialize(v);
                        var lists = ser.Deserialize<ConsentLists>(raw);
                        if (lists != null) {
                            if (lists.persistent == null) lists.persistent = new List<ConsentRow>();
                            if (lists.blocked == null) lists.blocked = new List<ConsentRow>();
                            snap.readConsents = lists;
                        }
                    } catch { }
                    ReplaceConsents();
                }
                if (snapDoc.TryGetValue("tunnelProfile", out v)) ReplaceTunnelProfile(v as Dictionary<string, object>);
                if (snapDoc.TryGetValue("tunnelProfileValid", out v) && v is bool) ApplyTunnelValidity((bool)v);
                SyncWorkspaceChoices();
                if (snapDoc.TryGetValue("audit", out v)) {
                    var lines = v as System.Collections.ArrayList;
                    if (auditBox != null && !auditBox.IsDisposed && lines != null) {
                        var sb = new StringBuilder();
                        foreach (object o in lines) sb.Append(o as string).Append("\r\n");
                        auditBox.Text = sb.ToString();
                    }
                }
            }
            SetLifecycleBusy(false);
            SetMessage(string.IsNullOrEmpty(message) ? StatusText() : message);
        } catch { } finally { applyingSnapshot = false; }
    }

    string ScopeText(RuleRow r) {
        string s = r.scope ?? "";
        if (s != "session" && s != "persistent") return "";
        if (r.expiresAt > 0) return s + " " + T("(süreli)");
        return s;
    }

    static string RuleTip(RuleRow r) {
        var sb = new StringBuilder();
        if (!string.IsNullOrEmpty(r.exe)) sb.Append("exe: ").Append(r.exe).Append("\r\n");
        if (!string.IsNullOrEmpty(r.cwd)) sb.Append("cwd: ").Append(r.cwd).Append("\r\n");
        if (!string.IsNullOrEmpty(r.scope)) sb.Append("scope: ").Append(r.scope);
        if (r.expiresAt > 0) {
            try { sb.Append(" until ").Append(new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddMilliseconds(r.expiresAt).ToLocalTime().ToString("g")); } catch { }
        }
        if (r.lastUsedAt > 0) {
            try { sb.Append("\r\nlast: ").Append(new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddMilliseconds(r.lastUsedAt).ToLocalTime().ToString("g")); } catch { }
        }
        return sb.ToString();
    }

    void ReplaceRules(System.Collections.ArrayList rows) {
        if (rulesView == null || rulesView.IsDisposed || rows == null) return;
        ruleSource = new List<RuleRow>();
        foreach (object o in rows) {
            var r = o as Dictionary<string, object>;
            if (r == null) continue;
            object v;
            string pid = r.TryGetValue("id", out v) ? v as string : "";
            string pattern = r.TryGetValue("pattern", out v) ? v as string : "";
            string decision = r.TryGetValue("decision", out v) ? v as string : "ask";
            bool enabled = !(r.TryGetValue("enabled", out v) && v is bool) || (bool)v;
            if (decision != "deny" && decision != "ask" && decision != "allow") decision = "ask";
            string scope = r.TryGetValue("scope", out v) ? v as string : null;
            if (scope != "session" && scope != "persistent") scope = null;
            long expires = 0;
            long used = 0;
            if (r.TryGetValue("expiresAt", out v)) { try { expires = Convert.ToInt64(v); } catch { } }
            if (r.TryGetValue("lastUsedAt", out v)) { try { used = Convert.ToInt64(v); } catch { } }
            if (expires < 0) expires = 0;
            if (used < 0) used = 0;
            ruleSource.Add(new RuleRow {
                id = pid, pattern = pattern, decision = decision, enabled = enabled,
                exe = r.TryGetValue("exe", out v) ? v as string : null,
                cwd = r.TryGetValue("cwd", out v) ? v as string : null,
                scope = scope, expiresAt = expires, lastUsedAt = used
            });
        }
        snap.rules = new List<RuleRow>(ruleSource);
        ApplyRuleFilter();
    }

    void ApplyRuleFilter() {
        if (rulesView == null || rulesView.IsDisposed) return;
        string needle = "";
        try { needle = (ruleFilterBox != null && !ruleFilterBox.IsDisposed ? ruleFilterBox.Text ?? "" : "").Trim(); } catch { }
        rulesView.BeginUpdate();
        try {
            rulesView.Items.Clear();
            foreach (RuleRow r in ruleSource) {
                if (needle.Length > 0 && (r.pattern ?? "").IndexOf(needle, StringComparison.OrdinalIgnoreCase) < 0) continue;
                var item = new ListViewItem(new string[] { "", r.decision ?? "", r.pattern ?? "", ScopeText(r) }) { Checked = r.enabled, Tag = r };
                string tip = RuleTip(r);
                if (tip.Length > 0) item.ToolTipText = tip;
                rulesView.Items.Add(item);
            }
        } finally { rulesView.EndUpdate(); }
        if (ruleScopeValue != null && !ruleScopeValue.IsDisposed) ruleScopeValue.Text = "";
    }

    void ReplaceApprovals(System.Collections.ArrayList rows) {
        if (approvalsView == null || approvalsView.IsDisposed || rows == null) return;
        approvalsView.Items.Clear();
        if (rows.Count == 0) {
            var empty = new ListViewItem(new string[] { T("Bekleyen işlem yok."), "", "" });
            empty.ForeColor = SystemColors.GrayText;
            approvalsView.Items.Add(empty);
            return;
        }
        foreach (object o in rows) {
            var r = o as Dictionary<string, object>;
            if (r == null) continue;
            object v;
            string pid = r.TryGetValue("id", out v) ? v as string : "";
            string action = r.TryGetValue("action", out v) ? v as string : "";
            string target = r.TryGetValue("target", out v) ? v as string : "";
            object e;
            long exp = 0;
            if (r.TryGetValue("expiresInSec", out e)) {
                try { exp = Convert.ToInt64(e); } catch { }
            }
            approvalsView.Items.Add(new ListViewItem(new string[] {
                action ?? "", target ?? "", exp.ToString() + " " + T("sn")
            }) { Tag = pid ?? "" });
        }
    }

    void ReplaceWorkspaces(System.Collections.ArrayList rows) {
        if (workspacesView == null || workspacesView.IsDisposed || rows == null) return;
        workspacesView.Items.Clear();
        snap.workspaces = new List<string>();
        foreach (object o in rows) {
            string w = o as string;
            if (string.IsNullOrEmpty(w)) continue;
            workspacesView.Items.Add(new ListViewItem(new string[] { w }) { Tag = w });
            snap.workspaces.Add(w);
        }
        SyncWorkspaceChoices();
    }

    static bool UnderRoot(string root, string candidate) {
        if (string.IsNullOrWhiteSpace(root) || string.IsNullOrWhiteSpace(candidate)) return false;
        try {
            string r = System.IO.Path.GetFullPath(root).TrimEnd('\\', '/');
            string c = System.IO.Path.GetFullPath(candidate).TrimEnd('\\', '/');
            return string.Equals(r, c, StringComparison.OrdinalIgnoreCase) ||
                c.StartsWith(r + System.IO.Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase);
        } catch { return false; }
    }

    static bool WithinAny(List<string> roots, string candidate) {
        foreach (string root in roots) if (UnderRoot(root, candidate)) return true;
        return false;
    }

    static void AddChoice(ComboBox box, string value) {
        if (box == null || string.IsNullOrWhiteSpace(value)) return;
        foreach (object existing in box.Items)
            if (string.Equals(existing as string, value, StringComparison.OrdinalIgnoreCase)) return;
        box.Items.Add(value);
    }

    static void FillChoices(ComboBox box, List<string> choices, string keep) {
        if (box == null || box.IsDisposed) return;
        box.BeginUpdate();
        try {
            box.Items.Clear();
            box.Items.Add("");
            foreach (string choice in choices) AddChoice(box, choice);
            AddChoice(box, keep);
            box.Text = keep ?? "";
        } finally { box.EndUpdate(); }
    }

    // These are draft UI choices only. Node still validates real paths, explicit
    // root consent and current authorization before any save or connection.
    void SyncWorkspaceChoices(string preferred = null) {
        if (workspacesView == null) return;
        var roots = new List<string>();
        foreach (ListViewItem item in workspacesView.Items)
            if (!string.IsNullOrEmpty(item.Text)) roots.Add(item.Text);
        var cwdChoices = new List<string>(roots);
        foreach (string recent in snap.recentCwds ?? new List<string>())
            if (WithinAny(roots, recent) && System.IO.Directory.Exists(recent)) cwdChoices.Add(recent);
        string cwd = defaultCwdBox != null ? defaultCwdBox.Text : null;
        if (!WithinAny(roots, cwd)) cwd = null;
        if (cwd == null && WithinAny(roots, preferred)) cwd = preferred;
        FillChoices(defaultCwdBox, cwdChoices, cwd);
        string rootChoice = tunnelRootBox != null ? tunnelRootBox.Text : null;
        if (!WithinAny(roots, rootChoice)) rootChoice = null;
        if (rootChoice == null && WithinAny(roots, preferred)) rootChoice = preferred;
        FillChoices(tunnelRootBox, roots, rootChoice);
        string tunnelCwd = tunnelCwdBox != null ? tunnelCwdBox.Text : null;
        if (!UnderRoot(rootChoice, tunnelCwd)) tunnelCwd = rootChoice;
        var tunnelChoices = new List<string>();
        foreach (string choice in cwdChoices)
            if (UnderRoot(rootChoice, choice)) tunnelChoices.Add(choice);
        FillChoices(tunnelCwdBox, tunnelChoices, tunnelCwd);
    }

    void ApplyUnknown(string u) {
        if (unknownBox == null || unknownBox.IsDisposed) return;
        if (u != "deny" && u != "ask" && u != "allow") return;
        unknownBox.SelectedIndex = u == "deny" ? 0 : (u == "allow" ? 2 : 1);
        snap.unknownDecision = u;
    }

    void ApplyExternal(bool v) {
        if (externalBox == null || externalBox.IsDisposed) return;
        externalBox.Checked = v;
        snap.externalApproval = v;
    }

    void ApplyCategories(Dictionary<string, object> cats) {
        if (cats == null) return;
        ApplyOneCategory(readCatBox, cats, "read");
        ApplyOneCategory(writeCatBox, cats, "write");
        ApplyOneCategory(networkCatBox, cats, "network");
        ApplyOneCategory(dangerCatBox, cats, "danger");
        ApplyOneCategory(otherCatBox, cats, "other");
    }

    void ApplyOneCategory(ComboBox box, Dictionary<string, object> cats, string key) {
        if (box == null || box.IsDisposed || !cats.ContainsKey(key)) return;
        string v = cats[key] as string;
        if (v != "deny" && v != "ask" && v != "allow") return;
        box.SelectedIndex = v == "deny" ? 0 : (v == "allow" ? 2 : 1);
    }

    void ApplyDefaultCwd(string cwd) {
        if (defaultCwdBox == null || defaultCwdBox.IsDisposed) return;
        if (string.IsNullOrEmpty(cwd)) {
            defaultCwdBox.Text = "";
            return;
        }
        if (!defaultCwdBox.Items.Contains(cwd)) defaultCwdBox.Items.Add(cwd);
        defaultCwdBox.Text = cwd;
        snap.defaultCwd = cwd;
    }

    void ApplyTransport(string transport) {
        if (transport != "stopped" && transport != "starting" && transport != "running" && transport != "failed") return;
        snap.transport = transport;
        if (tunnelValue != null && !tunnelValue.IsDisposed) tunnelValue.Text = TunnelStatusText();
    }

    void ReplaceTunnelProfile(Dictionary<string, object> prof) {
        if (tunnelNameBox == null || tunnelNameBox.IsDisposed) return;
        if (prof == null) return;
        object v;
        string name = prof.TryGetValue("profile", out v) ? v as string : null;
        string root = prof.TryGetValue("root", out v) ? v as string : null;
        string cwd = prof.TryGetValue("cwd", out v) ? v as string : null;
        if (!string.IsNullOrEmpty(name)) {
            tunnelNameBox.Text = name;
            if (snap.tunnelProfile == null) snap.tunnelProfile = new TunnelProfileRow();
            snap.tunnelProfile.profile = name;
        }
        if (tunnelRootBox != null && !tunnelRootBox.IsDisposed) {
            if (!string.IsNullOrEmpty(root)) {
                if (!tunnelRootBox.Items.Contains(root)) tunnelRootBox.Items.Add(root);
                tunnelRootBox.Text = root;
            } else {
                tunnelRootBox.Text = "";
            }
            if (snap.tunnelProfile == null) snap.tunnelProfile = new TunnelProfileRow();
            snap.tunnelProfile.root = root;
        }
        if (tunnelCwdBox != null && !tunnelCwdBox.IsDisposed) {
            if (!string.IsNullOrEmpty(cwd)) {
                if (!tunnelCwdBox.Items.Contains(cwd)) tunnelCwdBox.Items.Add(cwd);
                tunnelCwdBox.Text = cwd;
            } else {
                tunnelCwdBox.Text = "";
            }
            if (snap.tunnelProfile == null) snap.tunnelProfile = new TunnelProfileRow();
            snap.tunnelProfile.cwd = cwd;
        }
    }

    void ApplyTunnelValidity(bool valid) {
        snap.tunnelProfileValid = valid;
        if (tunnelValidityValue != null && !tunnelValidityValue.IsDisposed) {
            tunnelValidityValue.Text = TunnelValidityText();
        }
    }

    TabPage BuildPermissionsTab() {
        var page = new TabPage(T("İzinler")) { Tag = "permissions", Padding = new Padding(12) };
        // Root grid owns every row so no box overlays another: workspace
        // group, category group, rules list (remaining space), editor, info.
        var scroll = new Panel { Dock = DockStyle.Fill, AutoScroll = true };
        var root = new TableLayoutPanel { Dock = DockStyle.Top, ColumnCount = 1, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink };
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        root.RowStyles.Add(new RowStyle(SizeType.Absolute, 150));
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        root.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        root.Controls.Add(BuildWorkspaceGroup(), 0, 0);
        root.Controls.Add(BuildCategoryGroup(), 0, 1);
        rulesView = new ListView { View = View.Details, CheckBoxes = true, FullRowSelect = true, Dock = DockStyle.Fill, MultiSelect = false, MinimumSize = new Size(0, 130), ShowItemToolTips = true };
        rulesView.Columns.Add("", 30);
        rulesView.Columns.Add(T("İzin"), 80);
        rulesView.Columns.Add(T("Komut deseni"), 380);
        rulesView.Columns.Add(T("Kapsam"), 120);
        ruleSource = new List<RuleRow>(snap.rules ?? new List<RuleRow>());
        snap.rules = new List<RuleRow>(ruleSource);
        rulesView.ItemChecked += (o, e) => {
            var li = e.Item as ListViewItem;
            if (li == null) return;
            var row = li.Tag as RuleRow;
            if (row != null) { row.enabled = li.Checked; }
        };
        rulesView.SelectedIndexChanged += (o, e) => FillRuleEditor();
        var filterRow = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, FlowDirection = FlowDirection.LeftToRight, Margin = new Padding(0, 6, 0, 0) };
        filterRow.Controls.Add(new Label { Text = T("Süz:"), AutoSize = true, Margin = new Padding(0, 6, 6, 0) });
        ruleFilterBox = new TextBox { Width = 420 };
        ruleFilterBox.TextChanged += (o, e) => ApplyRuleFilter();
        filterRow.Controls.Add(ruleFilterBox);
        root.Controls.Add(filterRow, 0, 3);
        root.Controls.Add(rulesView, 0, 4);
        ruleScopeValue = new Label { AutoSize = true, Dock = DockStyle.Top, MaximumSize = new Size(560, 0) };
        root.Controls.Add(ruleScopeValue, 0, 5);
        // Editor row: pattern stretches, the rest sizes to content. Explicit
        // column styles plus Dock.Top/GrowAndShrink keep every control inside
        // the row at any page size (the old Dock.Fill + style-less grid
        // collapsed and clipped this row).
        editorPanel = new TableLayoutPanel {
            Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink,
            ColumnCount = 6, Margin = new Padding(0, 6, 0, 0)
        };
        editorPanel.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        for (int i = 0; i < 5; i++) editorPanel.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        patternBox = new TextBox { Dock = DockStyle.Fill, MinimumSize = new Size(120, 0) };
        tips.SetToolTip(patternBox, T("Örnek: git status * — joker yalnızca son ayrı kelime olabilir. Sıra korunur."));
        decisionBox = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Width = 90 };
        decisionBox.Items.AddRange(new object[] { "deny", "ask", "allow" });
        decisionBox.SelectedIndex = 1;
        ruleEnabledBox = new CheckBox { Text = T("Etkin"), Checked = true, AutoSize = true };
        addRuleBtn = new Button { Text = T("Kural ekle"), AutoSize = true };
        addRuleBtn.Click += (o, e) => AddRule();
        updateRuleBtn = new Button { Text = T("Güncelle"), AutoSize = true };
        updateRuleBtn.Click += (o, e) => UpdateRule();
        delRuleBtn = new Button { Text = T("Sil"), AutoSize = true };
        delRuleBtn.Click += (o, e) => DeleteRule();
        editorPanel.Controls.Add(patternBox, 0, 0);
        editorPanel.Controls.Add(decisionBox, 1, 0);
        editorPanel.Controls.Add(ruleEnabledBox, 2, 0);
        editorPanel.Controls.Add(addRuleBtn, 3, 0);
        editorPanel.Controls.Add(updateRuleBtn, 4, 0);
        editorPanel.Controls.Add(delRuleBtn, 5, 0);
        root.Controls.Add(editorPanel, 0, 2);
        string cwdNote = string.IsNullOrEmpty(snap.defaultCwd)
            ? T("Yok")
            : (snap.defaultCwdValid ? snap.defaultCwd : snap.defaultCwd + " (" + T("Kontrol ediliyor") + ")");
        infoBox = new TextBox {
            Text = (snap.accessText ?? "") + "\r\n" + (snap.categoriesText ?? "") + "\r\n" + T("Açık engelleme kuralları her zaman önceliklidir.") + "\r\n" + cwdNote,
            ReadOnly = true, BorderStyle = BorderStyle.FixedSingle, Multiline = true, Height = 80, Dock = DockStyle.Top, ScrollBars = ScrollBars.Vertical
        };
        root.Controls.Add(infoBox, 0, 6);
        root.Controls.Add(BuildConsentGroup(), 0, 7);
        scroll.Controls.Add(root);
        page.Controls.Add(scroll);
        // Populate rules + consents now that every control exists.
        ApplyRuleFilter();
        ReplaceConsents();
        return page;
    }

    GroupBox BuildConsentGroup() {
        var group = new GroupBox { Text = T("Okuma izinleri"), Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Margin = new Padding(0, 8, 0, 0) };
        var layout = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink };
        for (int i = 0; i < 6; i++) layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        var pHead = new Label {
            Text = T("Kalıcı okuma izinleri"), AutoSize = true, Margin = new Padding(0, 4, 0, 0),
            Font = new Font(SystemFonts.MessageBoxFont.FontFamily, 10, FontStyle.Bold),
        };
        layout.Controls.Add(pHead, 0, 0);
        persistentView = new ListView { View = View.Details, FullRowSelect = true, Dock = DockStyle.Top, MultiSelect = false, Height = 64 };
        persistentView.Columns.Add(T("Kök"), 380);
        persistentView.Columns.Add(T("Veriliş"), 140);
        layout.Controls.Add(persistentView, 0, 1);
        var pBtns = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, FlowDirection = FlowDirection.LeftToRight, Margin = new Padding(0, 4, 0, 0) };
        revokeLiveBtn = new Button { Text = T("Canlı izni geri al"), AutoSize = true };
        revokeLiveBtn.Click += (o, e) => RevokeGrants(false);
        revokeAllBtn = new Button { Text = T("Tümünü geri al"), AutoSize = true };
        revokeAllBtn.Click += (o, e) => RevokeGrants(true);
        revokePersistentBtn = new Button { Text = T("Seçiliyi geri al"), AutoSize = true };
        revokePersistentBtn.Click += (o, e) => RemoveConsent("persistent");
        pBtns.Controls.Add(revokeLiveBtn);
        pBtns.Controls.Add(revokeAllBtn);
        pBtns.Controls.Add(revokePersistentBtn);
        layout.Controls.Add(pBtns, 0, 2);
        var bHead = new Label {
            Text = T("Engellenen okuma kökleri"), AutoSize = true, Margin = new Padding(0, 8, 0, 0),
            Font = new Font(SystemFonts.MessageBoxFont.FontFamily, 10, FontStyle.Bold),
        };
        layout.Controls.Add(bHead, 0, 3);
        blockedView = new ListView { View = View.Details, FullRowSelect = true, Dock = DockStyle.Top, MultiSelect = false, Height = 64 };
        blockedView.Columns.Add(T("Kök"), 380);
        blockedView.Columns.Add(T("Veriliş"), 140);
        layout.Controls.Add(blockedView, 0, 4);
        var bBtns = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, FlowDirection = FlowDirection.LeftToRight, Margin = new Padding(0, 4, 0, 0) };
        removeBlockBtn = new Button { Text = T("Engeli kaldır"), AutoSize = true };
        removeBlockBtn.Click += (o, e) => RemoveConsent("block");
        bBtns.Controls.Add(removeBlockBtn);
        layout.Controls.Add(bBtns, 0, 5);
        group.Controls.Add(layout);
        return group;
    }

    GroupBox BuildWorkspaceGroup() {
        var group = new GroupBox { Text = T("Çalışma alanları"), Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Margin = new Padding(0, 0, 0, 8) };
        workspacePanel = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink };
        workspacePanel.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        workspacePanel.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        int row = 0;
        workspacePanel.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        var wsHead = new Label {
            Text = T("Yetkili proje kökü"), AutoSize = true, Margin = new Padding(0, 8, 12, 0),
            Font = new Font(SystemFonts.MessageBoxFont.FontFamily, 10, FontStyle.Bold),
        };
        workspacePanel.Controls.Add(wsHead, 0, row);
        workspacesView = new ListView { View = View.Details, FullRowSelect = true, Dock = DockStyle.Top, MultiSelect = false, Height = 92 };
        workspacesView.Columns.Add(T("Yetkili proje kökü"), 460);
        foreach (string w in snap.workspaces ?? new List<string>()) {
            workspacesView.Items.Add(new ListViewItem(new string[] { w ?? "" }) { Tag = w ?? "" });
        }
        workspacePanel.Controls.Add(workspacesView, 1, row);
        row++;
        workspacePanel.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        var wsBtns = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, FlowDirection = FlowDirection.LeftToRight, Margin = new Padding(0, 4, 0, 0) };
        wsAddBtn = new Button { Text = T("Dizin ekle"), AutoSize = true };
        wsAddBtn.Click += (o, e) => AddWorkspace();
        wsEditBtn = new Button { Text = T("Düzenle"), AutoSize = true };
        wsEditBtn.Click += (o, e) => EditWorkspace();
        wsRemoveBtn = new Button { Text = T("Sil"), AutoSize = true };
        wsRemoveBtn.Click += (o, e) => RemoveWorkspace();
        wsBtns.Controls.Add(wsAddBtn);
        wsBtns.Controls.Add(wsEditBtn);
        wsBtns.Controls.Add(wsRemoveBtn);
        workspacePanel.Controls.Add(new Label { Text = "", AutoSize = true }, 0, row);
        workspacePanel.Controls.Add(wsBtns, 1, row);
        row++;
        workspacePanel.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        var cwdHead = new Label {
            Text = T("Varsayılan çalışma dizini"), AutoSize = true, Margin = new Padding(0, 8, 12, 0),
            Font = new Font(SystemFonts.MessageBoxFont.FontFamily, 10, FontStyle.Bold),
        };
        workspacePanel.Controls.Add(cwdHead, 0, row);
        var cwdRow = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, ColumnCount = 2, Margin = new Padding(0, 0, 0, 0) };
        cwdRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        cwdRow.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        defaultCwdBox = new ComboBox { Dock = DockStyle.Fill, MinimumSize = new Size(200, 0) };
        defaultCwdBox.Items.Add("");
        foreach (string w in snap.workspaces ?? new List<string>()) {
            if (!defaultCwdBox.Items.Contains(w)) defaultCwdBox.Items.Add(w);
        }
        if (!string.IsNullOrEmpty(snap.defaultCwd) && !defaultCwdBox.Items.Contains(snap.defaultCwd)) defaultCwdBox.Items.Add(snap.defaultCwd);
        defaultCwdBox.Text = snap.defaultCwd ?? "";
        tips.SetToolTip(defaultCwdBox, T("Mutlak dizin yolu"));
        defaultBrowseBtn = new Button { Text = "...", AutoSize = true, MinimumSize = new Size(44, 0) };
        defaultBrowseBtn.Click += (o, e) => BrowseDefaultCwd();
        tips.SetToolTip(defaultBrowseBtn, T("Dizin ekle"));
        cwdRow.Controls.Add(defaultCwdBox, 0, 0);
        cwdRow.Controls.Add(defaultBrowseBtn, 1, 0);
        workspacePanel.Controls.Add(cwdRow, 1, row);
        row++;
        workspacePanel.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        newRootsConfirmBox = new CheckBox { Text = T("Yeni köklere açık onay veriyorum"), Checked = false, AutoSize = true, Margin = new Padding(0, 6, 0, 0) };
        workspacePanel.Controls.Add(new Label { Text = "", AutoSize = true }, 0, row);
        workspacePanel.Controls.Add(newRootsConfirmBox, 1, row);
        row++;
        workspacePanel.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        var unknownHead = new Label {
            Text = T("Bilinmeyen komut"), AutoSize = true, Margin = new Padding(0, 8, 12, 0),
            Font = new Font(SystemFonts.MessageBoxFont.FontFamily, 10, FontStyle.Bold),
        };
        workspacePanel.Controls.Add(unknownHead, 0, row);
        unknownBox = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Width = 110, Margin = new Padding(0, 4, 0, 0) };
        unknownBox.Items.AddRange(new object[] { "deny", "ask", "allow" });
        string unknown = snap.unknownDecision ?? "ask";
        unknownBox.SelectedIndex = unknown == "deny" ? 0 : (unknown == "allow" ? 2 : 1);
        workspacePanel.Controls.Add(unknownBox, 1, row);
        row++;
        workspacePanel.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        externalBox = new CheckBox { Text = T("Harici çalışma alanlarında ayrıca onay iste"), Checked = snap.externalApproval, AutoSize = true, Margin = new Padding(0, 6, 0, 4) };
        workspacePanel.Controls.Add(new Label { Text = "", AutoSize = true }, 0, row);
        workspacePanel.Controls.Add(externalBox, 1, row);
        row++;
        group.Controls.Add(workspacePanel);
        return group;
    }

    GroupBox BuildCategoryGroup() {
        var group = new GroupBox { Text = T("Komut izinleri"), Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Margin = new Padding(0, 0, 0, 8) };
        categoryPanel = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink };
        categoryPanel.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        categoryPanel.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        AddCategoryRow(T("Salt okunur"), "read", out readCatBox);
        AddCategoryRow(T("Dosya / repo değişikliği"), "write", out writeCatBox);
        AddCategoryRow(T("Ağ / Git gönderimi"), "network", out networkCatBox);
        AddCategoryRow(T("Yüksek risk"), "danger", out dangerCatBox);
        AddCategoryRow(T("Diğer / belirsiz"), "other", out otherCatBox);
        group.Controls.Add(categoryPanel);
        return group;
    }

    void AddCategoryRow(string label, string key, out ComboBox box) {
        categoryPanel.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        int row = categoryPanel.RowCount++;
        var head = new Label { Text = label + " (" + key + ")", AutoSize = true, Margin = new Padding(0, 4, 12, 4) };
        box = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Width = 110, Margin = new Padding(0, 2, 0, 2) };
        box.Items.AddRange(new object[] { "deny", "ask", "allow" });
        box.SelectedIndex = 1;
        try {
            if (snap.categories != null && snap.categories.ContainsKey(key)) {
                string v = snap.categories[key];
                box.SelectedIndex = v == "deny" ? 0 : (v == "allow" ? 2 : 1);
            }
        } catch { }
        categoryPanel.Controls.Add(head, 0, row);
        categoryPanel.Controls.Add(box, 1, row);
    }

    string PickFolder(string start, int purpose = 1) {
        try {
            return ExplorerFolderPicker.Pick(Handle, T("Mutlak dizin yolu"), start, purpose);
        } catch {
            MessageBox.Show(this, T("Yerel işlem başarısız"), T("Mutlak dizin yolu"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return null;
        }
    }

    void AddWorkspace() {
        string picked = PickFolder(null);
        if (string.IsNullOrEmpty(picked)) return;
        foreach (ListViewItem item in workspacesView.Items) {
            if (string.Equals(item.Text, picked, StringComparison.OrdinalIgnoreCase)) {
                workspacesView.SelectedItems.Clear();
                item.Selected = true;
                item.Focused = true;
                item.EnsureVisible();
                workspacesView.Focus();
                SyncWorkspaceChoices(picked);
                return;
            }
        }
        if (!ConfirmWorkspace(picked)) return;
        var added = new ListViewItem(new string[] { picked }) { Tag = picked };
        workspacesView.Items.Add(added);
        workspacesView.SelectedItems.Clear();
        added.Selected = true;
        added.Focused = true;
        added.EnsureVisible();
        workspacesView.Focus();
        SyncWorkspaceChoices(picked);
        newRootsConfirmBox.Checked = true;
        SaveWorkspaces();
    }

    void EditWorkspace() {
        if (workspacesView.SelectedItems.Count == 0) return;
        var item = workspacesView.SelectedItems[0];
        string picked = PickFolder(item.Text);
        if (string.IsNullOrEmpty(picked)) return;
        foreach (ListViewItem other in workspacesView.Items) {
            if (other != item && string.Equals(other.Text, picked, StringComparison.OrdinalIgnoreCase)) return;
        }
        if (string.Equals(item.Text, picked, StringComparison.OrdinalIgnoreCase)) return;
        if (!ConfirmWorkspace(picked)) return;
        item.Text = picked;
        item.Tag = picked;
        SyncWorkspaceChoices(picked);
        newRootsConfirmBox.Checked = true;
        SaveWorkspaces();
    }

    void RemoveWorkspace() {
        if (workspacesView.SelectedItems.Count == 0) return;
        workspacesView.Items.Remove(workspacesView.SelectedItems[0]);
        SyncWorkspaceChoices();
        SaveWorkspaces();
    }

    void BrowseDefaultCwd() {
        string picked = PickFolder(string.IsNullOrEmpty(defaultCwdBox.Text) ? null : defaultCwdBox.Text, 2);
        if (string.IsNullOrEmpty(picked)) return;
        var roots = new List<string>();
        foreach (ListViewItem item in workspacesView.Items) roots.Add(item.Text);
        if (!WithinAny(roots, picked)) {
            MessageBox.Show(this, T("Yetkili proje kökü"), T("Mutlak dizin yolu"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }
        AddChoice(defaultCwdBox, picked);
        defaultCwdBox.Text = picked;
        SavePreference("defaultCwd", picked);
    }

    RuleRow SelectedRule() {
        if (rulesView.SelectedItems.Count == 0) return null;
        return rulesView.SelectedItems[0].Tag as RuleRow;
    }

    void FillRuleEditor() {
        var row = SelectedRule();
        if (row == null) return;
        patternBox.Text = row.pattern ?? "";
        decisionBox.SelectedIndex = row.decision == "deny" ? 0 : (row.decision == "allow" ? 2 : 1);
        ruleEnabledBox.Checked = row.enabled;
        if (ruleScopeValue != null && !ruleScopeValue.IsDisposed) {
            string scope = ScopeText(row);
            string detail = RuleTip(row).Replace("\r\n", " · ");
            ruleScopeValue.Text = scope.Length == 0 && detail.Length == 0
                ? T("Kapsam: genel (tüm exe/cwd)")
                : (scope.Length == 0 ? detail : T("Kapsam:") + " " + scope + (detail.Length == 0 ? "" : " · " + detail));
        }
    }

    void RefreshRuleView() {
        ApplyRuleFilter();
        if (ruleScopeValue != null && !ruleScopeValue.IsDisposed) ruleScopeValue.Text = "";
    }

    void AddRule() {
        string pattern = (patternBox.Text ?? "").Trim();
        if (pattern.Length == 0) return;
        string decision = decisionBox.SelectedItem as string;
        if (decision != "deny" && decision != "ask" && decision != "allow") decision = "ask";
        // Manual adds stay unscoped (no exe/cwd): scoping is granted only by
        // an explicit consent flow, never typed in by hand.
        ruleSource.Add(new RuleRow {
            id = Guid.NewGuid().ToString("N"), pattern = pattern, decision = decision,
            enabled = ruleEnabledBox.Checked
        });
        snap.rules = new List<RuleRow>(ruleSource);
        if (ruleFilterBox != null && !ruleFilterBox.IsDisposed) ruleFilterBox.Text = "";
        RefreshRuleView();
        patternBox.Text = "";
    }

    void UpdateRule() {
        var row = SelectedRule();
        if (row == null) return;
        string pattern = (patternBox.Text ?? "").Trim();
        if (pattern.Length == 0) return;
        string decision = decisionBox.SelectedItem as string;
        if (decision != "deny" && decision != "ask" && decision != "allow") decision = "ask";
        // Pattern/decision/enabled are edited; scoped metadata (exe/cwd/
        // scope/expiry) is preserved verbatim so a save never widens it.
        row.pattern = pattern;
        row.decision = decision;
        row.enabled = ruleEnabledBox.Checked;
        snap.rules = new List<RuleRow>(ruleSource);
        RefreshRuleView();
    }

    void DeleteRule() {
        var row = SelectedRule();
        if (row == null) return;
        ruleSource.Remove(row);
        snap.rules = new List<RuleRow>(ruleSource);
        RefreshRuleView();
    }

    static string ConsentDate(long grantedAt) {
        if (grantedAt <= 0) return "";
        try {
            return new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)
                .AddMilliseconds(grantedAt).ToLocalTime().ToString("g");
        } catch { return ""; }
    }

    void ReplaceConsents() {
        if (persistentView == null || persistentView.IsDisposed) return;
        persistentView.Items.Clear();
        if (blockedView != null && !blockedView.IsDisposed) blockedView.Items.Clear();
        var lists = snap.readConsents;
        if (lists == null) return;
        foreach (ConsentRow r in lists.persistent ?? new List<ConsentRow>()) {
            persistentView.Items.Add(new ListViewItem(new string[] {
                r.root ?? "", ConsentDate(r.grantedAt)
            }) { Tag = r.id ?? "" });
        }
        if (blockedView == null || blockedView.IsDisposed) return;
        foreach (ConsentRow r in lists.blocked ?? new List<ConsentRow>()) {
            blockedView.Items.Add(new ListViewItem(new string[] {
                r.root ?? "", ConsentDate(r.grantedAt)
            }) { Tag = r.id ?? "" });
        }
    }

    void RevokeGrants(bool all) {
        if (!WasShown || quietShown || applyingSnapshot || saveBusy || lifecycleBusy || tunnelBusy) return;
        LifecycleRequest(all ? "revoke-all-read-grants" : "revoke-read-grants");
    }

    void RemoveConsent(string kind) {
        if (!WasShown || quietShown || applyingSnapshot || saveBusy || lifecycleBusy || tunnelBusy) return;
        ListView view = kind == "block" ? blockedView : persistentView;
        if (view == null || view.IsDisposed || view.SelectedItems.Count == 0) return;
        string id = view.SelectedItems[0].Tag as string;
        if (string.IsNullOrEmpty(id) || !Regex.IsMatch(id, "^[a-f0-9]{32}$")) return;
        LifecycleRequest("remove-read-consent", null, kind + ":" + id);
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
        // Preview stretches, decision buttons size to content. The buttons
        // live in a Dock.Top/GrowAndShrink strip so they can never be pushed
        // to negative coordinates (the old Dock.Fill + AutoSize strip did).
        bottomPanel = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1 };
        bottomPanel.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        bottomPanel.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        approvalPreview = new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, Dock = DockStyle.Fill };
        bottomPanel.Controls.Add(approvalPreview, 0, 0);
        var deciders = new FlowLayoutPanel {
            Dock = DockStyle.Top, FlowDirection = FlowDirection.RightToLeft,
            AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Margin = new Padding(0, 6, 0, 0)
        };
        denyBtn = new Button { Text = T("Reddet"), AutoSize = true };
        denyBtn.Click += (o, e) => DecideSelected("deny");
        onceBtn = new Button { Text = T("Bir kez izin ver"), AutoSize = true };
        onceBtn.Click += (o, e) => DecideSelected("once");
        deciders.Controls.Add(denyBtn);
        deciders.Controls.Add(onceBtn);
        bottomPanel.Controls.Add(deciders, 0, 1);
        layout.Controls.Add(bottomPanel, 0, 1);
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

    Dictionary<string, object> CollectTunnelProfile() {
        string name = (tunnelNameBox.Text ?? "").Trim();
        string root = (tunnelRootBox.Text ?? "").Trim();
        string cwd = (tunnelCwdBox.Text ?? "").Trim();
        return new Dictionary<string, object> {
            { "profile", name.Length == 0 ? "local-readonly" : name },
            { "root", root.Length == 0 ? null : root },
            { "cwd", cwd.Length == 0 ? null : cwd }
        };
    }

    public string CollectResult() {
        var ser = new JavaScriptSerializer();
        // ruleSource is the single source of truth (full metadata preserved);
        // the ListView is only a filtered projection.
        var rules = new List<RuleRow>(ruleSource);
        var workspaces = new List<string>();
        try {
            if (workspacesView != null) {
                foreach (ListViewItem item in workspacesView.Items) {
                    string w = (item.Text ?? "").Trim();
                    if (w.Length > 0) workspaces.Add(w);
                }
            }
        } catch { }
        string unknown = "ask";
        try {
            if (unknownBox != null) {
                string u = unknownBox.SelectedItem as string;
                if (u == "deny" || u == "ask" || u == "allow") unknown = u;
            }
        } catch { }
        bool external = true;
        try { if (externalBox != null) external = externalBox.Checked; } catch { }
        var cats = new Dictionary<string, string>();
        try {
            cats["read"] = PickCategory(readCatBox);
            cats["write"] = PickCategory(writeCatBox);
            cats["network"] = PickCategory(networkCatBox);
            cats["danger"] = PickCategory(dangerCatBox);
            cats["other"] = PickCategory(otherCatBox);
        } catch { }
        object defaultCwd = null;
        try {
            if (defaultCwdBox != null) {
                string raw = (defaultCwdBox.Text ?? "").Trim();
                if (raw.Length > 0) defaultCwd = raw;
            }
        } catch { }
        bool confirmed = false;
        try { if (newRootsConfirmBox != null) confirmed = newRootsConfirmBox.Checked; } catch { }
        var tunnelProf = CollectTunnelProfile();
        var result = new Dictionary<string, object> {
            { "action", "save" },
            { "autostart", autostartBox.Checked },
            { "autoUpdate", autoUpdateBox.Checked },
            { "language", SelectedLanguage() },
            { "theme", SelectedTheme() },
            { "tunnelProfile", tunnelProf },
            { "workspaces", workspaces },
            { "unknownDecision", unknown },
            { "externalApproval", external },
            { "categories", cats },
            { "defaultCwd", defaultCwd },
            { "newRootsConfirmed", confirmed },
            { "rules", rules },
            { "decisions", decisions }
        };
        return ser.Serialize(result);
    }

    static string PickCategory(ComboBox box) {
        try {
            string v = box != null ? box.SelectedItem as string : null;
            if (v == "deny" || v == "ask" || v == "allow") return v;
        } catch { }
        return "ask";
    }

    bool ValidateActionStates() {
        bool running = snap.running, ready = snap.ready;
        string transport = snap.transport;
        try {
            snap.running = true; snap.ready = true; snap.transport = "stopped";
            UpdateActionButtons();
            if (startBtn.Enabled || !stopBtn.Enabled || !restartBtn.Enabled || !tunnelConnectBtn.Enabled || tunnelDisconnectBtn.Enabled) return false;
            snap.transport = "running";
            UpdateActionButtons();
            if (tunnelConnectBtn.Enabled || !tunnelDisconnectBtn.Enabled) return false;
            snap.running = false; snap.ready = false; snap.transport = "stopped";
            UpdateActionButtons();
            if (!startBtn.Enabled || stopBtn.Enabled || restartBtn.Enabled || tunnelConnectBtn.Enabled || tunnelDisconnectBtn.Enabled) return false;
            SetLifecycleBusy(true);
            if (startBtn.Enabled || stopBtn.Enabled || refreshBtn.Enabled || tunnelConnectBtn.Enabled || tunnelDisconnectBtn.Enabled) return false;
            return true;
        } finally {
            snap.running = running; snap.ready = ready; snap.transport = transport;
            SetLifecycleBusy(false);
        }
    }

    public bool ValidateLayout() {
        if (tabs.TabPages.Count != 4) return false;
        foreach (TabPage p in tabs.TabPages) { if (p.Controls.Count == 0) return false; }
        if (rulesView.Columns.Count != 4 || approvalsView.Columns.Count != 3) return false;
        if (persistentView.Columns.Count != 2 || blockedView.Columns.Count != 2) return false;
        if (string.IsNullOrEmpty(Text)) return false;
        if (ClientSize.Width < 860 || ClientSize.Height < 600) return false;
        if (tabs.ItemSize.Height < 30) return false;
        if (autostartBox == null || autoUpdateBox == null) return false;
        if (languageBox == null || themeBox == null) return false;
        if (languageBox.Items.Count < 2 || themeBox.Items.Count != 3) return false;
        if (languageBox.SelectedIndex < 0 || themeBox.SelectedIndex < 0) return false;
        if (languageBox.Bounds.Width <= 0 || languageBox.Bounds.Height <= 0) return false;
        if (themeBox.Bounds.Width <= 0 || themeBox.Bounds.Height <= 0) return false;
        if (startBtn == null || stopBtn == null || restartBtn == null || refreshBtn == null || quitBtn == null) return false;
        if (lifecycleMessage == null || connValue == null || brokerValue == null || nativeValue == null) return false;
        if (!ValidateActionStates()) return false;
        Button[] life = new Button[] { startBtn, stopBtn, restartBtn, refreshBtn, quitBtn };
        foreach (Button b in life) {
            if (b.Bounds.Width <= 0 || b.Bounds.Height <= 0) return false;
            string tag = b.Tag as string;
            if (tag != "start" && tag != "stop" && tag != "restart" && tag != "refresh" && tag != "quit") return false;
        }
        for (int i = 0; i < life.Length; i++) {
            for (int j = i + 1; j < life.Length; j++) {
                if (life[i].Bounds.IntersectsWith(life[j].Bounds)) return false;
            }
        }
        foreach (Button b in life) {
            Rectangle pr = PageRect(b);
            if (pr.X < 0 || pr.Y < 0) return false;
        }
        if (patternBox == null || decisionBox == null || ruleEnabledBox == null) return false;
        if (addRuleBtn == null || updateRuleBtn == null || delRuleBtn == null || editorPanel == null || infoBox == null) return false;
        if (workspacesView == null || wsAddBtn == null || wsEditBtn == null || wsRemoveBtn == null) return false;
        if (defaultCwdBox == null || defaultBrowseBtn == null || newRootsConfirmBox == null) return false;
        if (unknownBox == null || externalBox == null || workspacePanel == null || categoryPanel == null) return false;
        if (readCatBox == null || writeCatBox == null || networkCatBox == null || dangerCatBox == null || otherCatBox == null) return false;
        if (workspacesView.Columns.Count != 1) return false;
        if (unknownBox.Items.Count != 3 || unknownBox.SelectedIndex < 0) return false;
        ComboBox[] cats = new ComboBox[] { readCatBox, writeCatBox, networkCatBox, dangerCatBox, otherCatBox };
        foreach (ComboBox c in cats) {
            if (c.Items.Count != 3 || c.SelectedIndex < 0) return false;
            if (c.Bounds.Width <= 0 || c.Bounds.Height <= 0) return false;
        }
        if (string.IsNullOrEmpty(wsAddBtn.Text) || string.IsNullOrEmpty(wsEditBtn.Text) || string.IsNullOrEmpty(wsRemoveBtn.Text)) return false;
        if (string.IsNullOrEmpty(updateRuleBtn.Text)) return false;
        if (tunnelGroup == null || tunnelPanel == null || tunnelValue == null || tunnelValidityValue == null) return false;
        if (tunnelNameBox == null || tunnelRootBox == null || tunnelCwdBox == null) return false;
        if (tunnelRootBrowseBtn == null || tunnelCwdBrowseBtn == null) return false;
        if (tunnelConnectBtn == null || tunnelDisconnectBtn == null) return false;
        if (string.IsNullOrEmpty(tunnelConnectBtn.Text) || string.IsNullOrEmpty(tunnelDisconnectBtn.Text)) return false;
        if (denyBtn == null || onceBtn == null || bottomPanel == null) return false;
        if (approvalPreview == null || auditBox == null) return false;
        if (ruleFilterBox == null || ruleScopeValue == null) return false;
        if (persistentView == null || blockedView == null) return false;
        if (revokeLiveBtn == null || revokeAllBtn == null || revokePersistentBtn == null) return false;
        if (removeBlockBtn == null) return false;
        if (string.IsNullOrEmpty(revokeLiveBtn.Text) || string.IsNullOrEmpty(revokeAllBtn.Text)) return false;
        if (string.IsNullOrEmpty(revokePersistentBtn.Text) || string.IsNullOrEmpty(removeBlockBtn.Text)) return false;
        if (ruleFilterBox.Bounds.Width <= 0 || ruleFilterBox.Bounds.Height <= 0) return false;
        // Every labeled row must carry a readable label (localization present).
        foreach (TabPage p in tabs.TabPages) { if (string.IsNullOrEmpty(p.Text)) return false; }
        // Real geometry: show the form far off-screen (never visible to the
        // user, no taskbar entry), run the message pump so every tab lays
        // out exactly as on display, measure, then close. Showing needs a
        // window station; without one this honestly fails instead of
        // claiming an unchecked layout is valid.
        bool editorsOk = false;
        bool approvalsOk = false;
        bool workspaceOk = false;
        bool tunnelOk = false;
        bool shown = false;
        quietShown = true;
        try {
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            Location = new Point(-32000, -32000);
            Show();
            shown = true;
            Application.DoEvents();
            foreach (TabPage p in tabs.TabPages) {
                tabs.SelectedTab = p;
                Application.DoEvents();
            }
            if (tabs.TabPages.Count > 0) tabs.SelectedTab = tabs.TabPages[0];
            Application.DoEvents();
            editorsOk = EditorGeometryOk();
            approvalsOk = ApprovalsGeometryOk();
            workspaceOk = WorkspaceGeometryOk();
            tunnelOk = TunnelGeometryOk();
        } catch {
            return false;
        } finally {
            quietShown = false;
            if (shown) {
                try { Close(); } catch { }
            }
        }
        if (!editorsOk) return false;
        if (!approvalsOk) return false;
        if (!workspaceOk) return false;
        if (!tunnelOk) return false;
        return true;
    }

    static Rectangle PageRect(Control c) {
        int x = c.Bounds.X;
        int y = c.Bounds.Y;
        Control p = c.Parent;
        while (p != null && !(p is TabPage)) {
            x += p.Bounds.X;
            y += p.Bounds.Y;
            p = p.Parent;
        }
        return new Rectangle(x, y, c.Bounds.Width, c.Bounds.Height);
    }

    bool EditorGeometryOk() {
        Control[] editors = new Control[] { patternBox, decisionBox, ruleEnabledBox, addRuleBtn, updateRuleBtn, delRuleBtn };
        foreach (Control c in editors) {
            if (c.Bounds.Width <= 0 || c.Bounds.Height <= 0) return false;
        }
        for (int i = 0; i < editors.Length; i++) {
            for (int j = i + 1; j < editors.Length; j++) {
                if (editors[i].Bounds.IntersectsWith(editors[j].Bounds)) return false;
            }
        }
        // Distinct keyboard tab order across the editor row.
        for (int i = 0; i < editors.Length; i++) {
            for (int j = i + 1; j < editors.Length; j++) {
                if (editors[i].TabIndex == editors[j].TabIndex) return false;
            }
        }
        // The editor row must not intersect the info box: the previous
        // Dock.Bottom overlay covered exactly these controls.
        Rectangle row = PageRect(editorPanel);
        Rectangle info = PageRect(infoBox);
        if (info.Width <= 0 || info.Height <= 0) return false;
        if (row.IntersectsWith(info)) return false;
        if (row.X < 0 || row.Y < 0) return false;
        if (rulesView.Bounds.Width <= 0 || rulesView.Bounds.Height <= 0) return false;
        return true;
    }

    bool ApprovalsGeometryOk() {
        if (denyBtn.Bounds.Width <= 0 || denyBtn.Bounds.Height <= 0) return false;
        if (onceBtn.Bounds.Width <= 0 || onceBtn.Bounds.Height <= 0) return false;
        if (denyBtn.Bounds.IntersectsWith(onceBtn.Bounds)) return false;
        // Decision buttons must be on-screen in page coordinates: the old
        // strip pushed them to negative coordinates no user could reach.
        if (PageRect(denyBtn).Y < 0 || PageRect(onceBtn).Y < 0) return false;
        if (PageRect(denyBtn).X < 0 || PageRect(onceBtn).X < 0) return false;
        if (approvalPreview.Bounds.Width <= 0 || approvalPreview.Bounds.Height <= 0) return false;
        if (approvalsView.Bounds.Width <= 0 || approvalsView.Bounds.Height <= 0) return false;
        return true;
    }

    bool WorkspaceGeometryOk() {
        // Every workspace control must be reachable: non-zero size, no
        // overlap between sibling buttons, on-screen page coordinates, and
        // the workspace/category groups must not cover the rules editor.
        if (workspacesView.Bounds.Width <= 0 || workspacesView.Bounds.Height <= 0) return false;
        Button[] ws = new Button[] { wsAddBtn, wsEditBtn, wsRemoveBtn };
        foreach (Button b in ws) {
            if (b.Bounds.Width <= 0 || b.Bounds.Height <= 0) return false;
        }
        for (int i = 0; i < ws.Length; i++) {
            for (int j = i + 1; j < ws.Length; j++) {
                if (ws[i].Bounds.IntersectsWith(ws[j].Bounds)) return false;
            }
        }
        foreach (Button b in ws) {
            Rectangle pr = PageRect(b);
            if (pr.X < 0 || pr.Y < 0) return false;
        }
        if (defaultCwdBox.Bounds.Width <= 0 || defaultCwdBox.Bounds.Height <= 0) return false;
        if (defaultBrowseBtn.Bounds.Width <= 0 || defaultBrowseBtn.Bounds.Height <= 0) return false;
        if (defaultCwdBox.Bounds.IntersectsWith(defaultBrowseBtn.Bounds)) return false;
        if (PageRect(defaultCwdBox).X < 0 || PageRect(defaultCwdBox).Y < 0) return false;
        if (PageRect(defaultBrowseBtn).X < 0 || PageRect(defaultBrowseBtn).Y < 0) return false;
        if (unknownBox.Bounds.Width <= 0 || unknownBox.Bounds.Height <= 0) return false;
        if (PageRect(unknownBox).X < 0 || PageRect(unknownBox).Y < 0) return false;
        ComboBox[] cats = new ComboBox[] { readCatBox, writeCatBox, networkCatBox, dangerCatBox, otherCatBox };
        foreach (ComboBox c in cats) {
            if (c.Bounds.Width <= 0 || c.Bounds.Height <= 0) return false;
            if (PageRect(c).X < 0 || PageRect(c).Y < 0) return false;
        }
        // Groups must not swallow the editor row or the info box.
        Rectangle wpr = PageRect(workspacePanel);
        Rectangle erow = PageRect(editorPanel);
        Rectangle info = PageRect(infoBox);
        if (wpr.Width <= 0 || wpr.Height <= 0) return false;
        if (wpr.IntersectsWith(erow)) return false;
        if (wpr.IntersectsWith(info)) return false;
        if (PageRect(workspacesView).X < 0 || PageRect(workspacesView).Y < 0) return false;
        return true;
    }

    bool TunnelGeometryOk() {
        if (tunnelValue.Bounds.Width <= 0 || tunnelValue.Bounds.Height <= 0) return false;
        if (tunnelNameBox.Bounds.Width <= 0 || tunnelNameBox.Bounds.Height <= 0) return false;
        if (tunnelRootBox.Bounds.Width <= 0 || tunnelRootBox.Bounds.Height <= 0) return false;
        if (tunnelCwdBox.Bounds.Width <= 0 || tunnelCwdBox.Bounds.Height <= 0) return false;
        if (tunnelRootBrowseBtn.Bounds.Width <= 0 || tunnelRootBrowseBtn.Bounds.Height <= 0) return false;
        if (tunnelCwdBrowseBtn.Bounds.Width <= 0 || tunnelCwdBrowseBtn.Bounds.Height <= 0) return false;
        if (tunnelRootBox.Bounds.IntersectsWith(tunnelRootBrowseBtn.Bounds)) return false;
        if (tunnelCwdBox.Bounds.IntersectsWith(tunnelCwdBrowseBtn.Bounds)) return false;
        Button[] tb = new Button[] { tunnelConnectBtn, tunnelDisconnectBtn };
        foreach (Button b in tb) {
            if (b.Bounds.Width <= 0 || b.Bounds.Height <= 0) return false;
            if (PageRect(b).X < 0 || PageRect(b).Y < 0) return false;
        }
        if (tunnelConnectBtn.Bounds.IntersectsWith(tunnelDisconnectBtn.Bounds)) return false;
        // The tunnel group lives below the lifecycle row in the same
        // scrollable grid: it must not cover the lifecycle buttons or the
        // message line, and must itself be on-screen in page coordinates.
        Rectangle tg = PageRect(tunnelPanel);
        if (tg.Width <= 0 || tg.Height <= 0) return false;
        if (tg.X < 0 || tg.Y < 0) return false;
        foreach (Button b in new Button[] { startBtn, stopBtn, restartBtn, refreshBtn, quitBtn }) {
            if (tg.IntersectsWith(PageRect(b))) return false;
        }
        if (tg.IntersectsWith(PageRect(lifecycleMessage))) return false;
        if (PageRect(tunnelValue).X < 0 || PageRect(tunnelValue).Y < 0) return false;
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
            if (args.Length == 1 && args[0] == "--pick-folder") {
                string line = Console.In.ReadLine();
                if (line == null || line.Length > 32768) return 2;
                var serializer = new JavaScriptSerializer();
                var input = serializer.Deserialize<Dictionary<string, object>>(line);
                object start;
                string initial = input != null && input.TryGetValue("start", out start) ? start as string : null;
                Application.EnableVisualStyles();
                string selected = ExplorerFolderPicker.Pick(IntPtr.Zero, "Select folder", initial, 5);
                Console.WriteLine(Regex.Replace(serializer.Serialize(selected), "[\\u007f-\\uffff]",
                    delegate(Match m) { return "\\u" + ((int)m.Value[0]).ToString("x4"); }));
                Console.Out.Flush();
                return 0;
            }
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
            // The snapshot is the first stdin line (single-line ASCII JSON).
            // The pipe stays open afterwards for navigate/response lines; the
            // form reads them on a background thread (see BeginListen), so
            // ReadToEnd must never be used here — it would block forever.
            string raw = Console.In.ReadLine();
            if (raw == null || raw.Length == 0 || raw.Length > 1048576) return 2;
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
                form.BeginListen();
                form.ShowDialog();
                if (!form.WasShown) return 4;
                Console.WriteLine("{\"action\":\"cancel\"}");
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
