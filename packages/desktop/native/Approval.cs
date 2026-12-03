// ACKit Desktop native approval window (Windows, WinForms).
//
// Adapted from the reviewed `chatgpt-local-mcp` `control/windows/Approval.cs`
// (MIT, Eduard Ruzga and Desktop Commander Contributors; source revision
// `c399fd3`), rebranded for the offline ACKit managed profile under ADR-0036.
// Deliberate differences from the source:
// - default window/brand identity is `ACKit` (was `ChatGPT Local MCP`);
// - the clock data-sharing line uses the `ackitApprovalNotice` catalog key,
//   which states that results stay local to the device agent (the source line
//   described sharing results with ChatGPT through the hosted tunnel, a
//   feature that does not exist in the offline ACKit profile);
// - assembly identity is `ACKitDesktop.Approval` (see approval.manifest).
// All behavior is otherwise preserved: allow-once / ask / persisted
// allow-deny choices, denial, cancellation, 60s-class expiry, Ctrl+Alt+Enter
// once-only hotkey with held-key spillover guard, local two-note chime,
// accessibility (high-contrast, DPI scaling, keyboard focus), Light/Dark/
// System themes, translations via the injected UI catalog, responsive layout
// validation (`--validate`), CurrentUser DPAPI vault modes, and GUI-subsystem
// execution. New ACKit state uses a separate namespace; this helper never
// reads the standalone installation's live state.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Linq;
using System.Media;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

public sealed class ApprovalUi {
    public string brand { get; set; }
    public string language { get; set; }
    public Dictionary<string,string> strings { get; set; }
}
public sealed class ApprovalRequest {
    public string id { get; set; }
    public string kind { get; set; }
    public string action { get; set; }
    public string target { get; set; }
    public string preview { get; set; }
    public string[] choices { get; set; }
    public long expires { get; set; }
    public ApprovalUi ui { get; set; }
    public string displayAction { get; set; }
    public string displayPreview { get; set; }
    public string sound { get; set; }
    public string soundData { get; set; }
}

internal static class Native {
    [DllImport("user32.dll")] internal static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] internal static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] internal static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] internal static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] internal static extern bool FlashWindow(IntPtr h, bool invert);
    [DllImport("user32.dll")] internal static extern bool DestroyIcon(IntPtr h);
    [DllImport("user32.dll", SetLastError=true)] internal static extern bool RegisterHotKey(IntPtr h,int id,uint modifiers,uint key);
    [DllImport("user32.dll", SetLastError=true)] internal static extern bool UnregisterHotKey(IntPtr h,int id);
    [DllImport("user32.dll")] internal static extern short GetAsyncKeyState(int key);
    [DllImport("kernel32.dll")] internal static extern IntPtr GetConsoleWindow();
    [DllImport("uxtheme.dll", CharSet=CharSet.Unicode)] internal static extern int SetWindowTheme(IntPtr h, string app, string id);
    [DllImport("dwmapi.dll")] internal static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int value, int size);
}

// Short, locally generated two-note chime. No external audio assets, system
// event sound, network access, or additional dependencies.
internal static class ApprovalChime {
    internal static MemoryStream Create(string sound = "chime") {
        const int rate=22050, count=7938;
        var stream=new MemoryStream(44+count*2);
        using(var w=new BinaryWriter(stream,Encoding.ASCII,true)) {
            w.Write(Encoding.ASCII.GetBytes("RIFF"));w.Write(36+count*2);
            w.Write(Encoding.ASCII.GetBytes("WAVEfmt "));w.Write(16);
            w.Write((short)1);w.Write((short)1);w.Write(rate);w.Write(rate*2);
            w.Write((short)2);w.Write((short)16);
            w.Write(Encoding.ASCII.GetBytes("data"));w.Write(count*2);
            for(int i=0;i<count;i++) {
                double t=(double)i/rate;
                double first=Tone(t,sound=="soft"?440:523.251,0.24),second=sound=="single"?0:Tone(t-0.085,sound=="soft"?554.365:659.255,0.27);
                w.Write((short)Math.Round(32767*(sound=="soft"?0.19:0.34)*(first+second)));
            }
        }
        stream.Position=0;return stream;
    }
    static double Tone(double t,double hz,double duration) {
        if(t<0||t>=duration)return 0;
        double attack=Math.Sin(Math.Min(1,t/0.018)*(Math.PI/2));
        double envelope=attack*Math.Pow(1-t/duration,2);
        return envelope*(Math.Sin(2*Math.PI*hz*t)+0.045*Math.Sin(4*Math.PI*hz*t));
    }
    internal static bool Validate() {
        using(var stream=Create())using(var r=new BinaryReader(stream)) {
            if(Encoding.ASCII.GetString(r.ReadBytes(4))!="RIFF"||r.ReadInt32()!=stream.Length-8)return false;
            if(Encoding.ASCII.GetString(r.ReadBytes(8))!="WAVEfmt "||r.ReadInt32()!=16||r.ReadInt16()!=1||r.ReadInt16()!=1||r.ReadInt32()!=22050||r.ReadInt32()!=44100||r.ReadInt16()!=2||r.ReadInt16()!=16)return false;
            if(Encoding.ASCII.GetString(r.ReadBytes(4))!="data"||r.ReadInt32()!=stream.Length-44)return false;
            int peak=0;while(stream.Position<stream.Length)peak=Math.Max(peak,Math.Abs((int)r.ReadInt16()));
            return peak>=9000&&peak<=18000; // audible level with substantial headroom
        }
    }
}
internal sealed class ApprovalForm : Form {
    readonly ApprovalRequest request;
    readonly bool dark, highContrast, validateShown;
    readonly Color bg, fg, muted, field, border, neutral;
    readonly TableLayoutPanel layout, primary, secondary;
    readonly TextBox preview;
    readonly Label clock, shortcut;
    const int HotkeyId=0x4351, HotkeyMessage=0x0312;
    const uint HotkeyModifiers=0x4003, HotkeyKey=0x0d; // Ctrl+Alt+Enter, MOD_NOREPEAT
    bool hotkeyRegistered,hotkeyWaiting,confirming,closing,hotkeyFailureReported;
    MemoryStream chimeStream;
    SoundPlayer chime;
    readonly Timer timer;
    readonly Dictionary<string, Button> buttons = new Dictionary<string, Button>();
    readonly Rectangle area;
    readonly Icon brand;
    internal string Choice = "deny";
    internal bool WasShown;
    internal static long Now() { return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(); }
    static Color C(string s) { return ColorTranslator.FromHtml(s); }

    static bool Dark(string theme) {
        if (theme == "Dark") return true;
        if (theme == "Light") return false;
        try {
            return Convert.ToInt32(Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "AppsUseLightTheme", 1)) == 0;
        } catch { return false; }
    }
    static Icon Brand() {
        using (var b = new Bitmap(64,64))
        using (var g = Graphics.FromImage(b))
        using (var bgBrush = new SolidBrush(C("#1c4a44")))
        using (var pen = new Pen(C("#e6f5ef"),5))
        using (var dot = new SolidBrush(C("#71d9aa"))) {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.FillEllipse(bgBrush,2,2,60,60);
            pen.StartCap = pen.EndCap = LineCap.Round; pen.LineJoin=LineJoin.Round;
            g.DrawLines(pen,new[]{new Point(16,22),new Point(32,22),new Point(40,32),new Point(32,42),new Point(16,42)});
            g.DrawLine(pen,36,22,48,22);g.DrawLine(pen,36,42,48,42);
            g.FillEllipse(dot,45,28,8,8);
            var h=b.GetHicon();
            try { using(var borrowed=Icon.FromHandle(h)) return (Icon)borrowed.Clone(); }
            finally { Native.DestroyIcon(h); }
        }
    }
    string T(string key) { string value; return request.ui!=null&&request.ui.strings!=null&&request.ui.strings.TryGetValue(key,out value)?value:key; }
    static string Title(string action) {
        switch ((action ?? "").ToUpperInvariant()) {
            case "LIST DIRECTORY": return "Dizin listeleme";
            case "READ FILE": return "Dosya okuma";
            case "WRITE FILE": return "Dosya yazma";
            case "RUN COMMAND": return "Komut çalıştırma";
            case "RG SEARCH": return "İçerik arama";
            default: return "İşlem onayı";
        }
    }
    TableLayoutPanel Row(string[] options) {
        var row=new TableLayoutPanel {Dock=DockStyle.Fill, Margin=Padding.Empty, RowCount=1, ColumnCount=Math.Max(1,options.Length)};
        row.RowStyles.Add(new RowStyle(SizeType.Percent,100));
        for(int i=0;i<options.Length;i++) {
            row.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100f/options.Length));
            string option=options[i];
            var labels=new Dictionary<string,string>{{"deny","Reddet"},{"once","Bir kez izin ver"},{"session","Oturum boyunca"},{"15m","15 dakika"},{"1h","1 saat"},{"24h","24 saat"},{"persistent","Kalıcı oku"},{"ask","Her seferinde sor"},{"always","Kalıcı izin"},{"block","Kalıcı engelle"}};
            var button=new Button {Text=T(labels[option]),Dock=DockStyle.Fill,Margin=new Padding(i==0?0:3,0,i==options.Length-1?0:3,0),Tag=option,TabStop=true};
            if (!highContrast) {
                button.FlatStyle=FlatStyle.Flat;button.FlatAppearance.BorderColor=border;
                button.BackColor=neutral;button.ForeColor=fg;
                if(option=="once"||option=="deny"||option=="always") {
                    button.BackColor=C(option=="once"?"#176a43":option=="deny"?"#a52d36":"#235a8c");
                    button.ForeColor=Color.White;button.FlatAppearance.BorderColor=button.BackColor;
                } else if(option=="block") button.ForeColor=C(dark?"#ffb4ba":"#a52d36");
            }
            button.Click += Decide;
            buttons.Add(option,button);row.Controls.Add(button,i,0);
            if(option=="deny") CancelButton=button;
        }
        return row;
    }
    internal ApprovalForm(ApprovalRequest r,string theme,bool testShown) {
        request=r; validateShown=testShown; dark=Dark(theme); highContrast=SystemInformation.HighContrast;
        bg=highContrast?SystemColors.Window:C(dark?"#202321":"#f7f8f7");
        fg=highContrast?SystemColors.WindowText:C(dark?"#e6ece8":"#202923");
        muted=highContrast?fg:C(dark?"#aebbb3":"#59645d");
        field=highContrast?bg:C(dark?"#151916":"#ffffff");
        border=highContrast?fg:C(dark?"#48554d":"#c7d0c9");
        neutral=highContrast?SystemColors.Control:C(dark?"#333c36":"#e8ede9");
        Text=r.ui!=null&&!String.IsNullOrEmpty(r.ui.brand)?r.ui.brand:"ACKit"; brand=Brand(); Icon=brand; TopMost=true; ShowInTaskbar=true;
        StartPosition=FormStartPosition.Manual; WindowState=FormWindowState.Normal;
        FormBorderStyle=FormBorderStyle.FixedDialog; MaximizeBox=false; MinimizeBox=false;
        AutoScaleDimensions=new SizeF(96,96); AutoScaleMode=AutoScaleMode.Dpi;
        Font=new Font("Segoe UI",9.5f); BackColor=bg;ForeColor=fg;
        area=Screen.FromPoint(Cursor.Position).WorkingArea;
        var main=new[]{"deny","once"}.Where(x=>r.choices.Contains(x)).ToArray();
        var extra=new[]{"session","15m","1h","24h","persistent","ask","always","block"}.Where(x=>r.choices.Contains(x)).ToArray();
        string full=((r.target??"")+"\n\n"+(r.displayPreview??r.preview??"")).Replace("\r\n","\n").Replace("\n","\r\n");
        // Compact for ordinary reads; scroll, never truncate the approved content.
        int detailHeight=Math.Min(150,Math.Max(76, (full.Split('\n').Length + full.Length/72)*17));
        int height=14+30+detailHeight+27+22+32+14+(extra.Length>0?38:0);
        ClientSize=new Size(470,height);
        Location=new Point(area.Left+(area.Width-Width)/2,area.Top+(area.Height-Height)/2);
        layout=new TableLayoutPanel {Dock=DockStyle.Fill,Padding=new Padding(14,10,14,12),ColumnCount=1,RowCount=extra.Length>0?6:5,BackColor=bg};
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));
        layout.RowStyles.Add(new RowStyle(SizeType.Absolute,30));
        layout.RowStyles.Add(new RowStyle(SizeType.Percent,100));
        layout.RowStyles.Add(new RowStyle(SizeType.Absolute,26));
        layout.RowStyles.Add(new RowStyle(SizeType.Absolute,22));
        layout.RowStyles.Add(new RowStyle(SizeType.Absolute,32));
        if(extra.Length>0)layout.RowStyles.Add(new RowStyle(SizeType.Absolute,38));
        Controls.Add(layout);
        var title=new Label {Text=r.displayAction??T(Title(r.action)),Dock=DockStyle.Fill,Font=new Font("Segoe UI",12,FontStyle.Bold),ForeColor=fg,Margin=Padding.Empty,TextAlign=ContentAlignment.MiddleLeft};
        layout.Controls.Add(title,0,0);
        preview=new TextBox {Multiline=true,ReadOnly=true,ScrollBars=detailHeight>=150?ScrollBars.Vertical:ScrollBars.None,WordWrap=true,Dock=DockStyle.Fill,BackColor=field,ForeColor=fg,BorderStyle=BorderStyle.FixedSingle,Font=new Font("Consolas",9),Margin=Padding.Empty,Text=full,TabStop=true};
        preview.Select(0,0);layout.Controls.Add(preview,0,1);
        if(dark&&!highContrast)preview.HandleCreated+=(s,e)=>{try{Native.SetWindowTheme(preview.Handle,"DarkMode_Explorer",null);}catch{}};
        // Show the scroll bar whenever the wrapped content exceeds the viewport.
        preview.SizeChanged+=(s,e)=>{if(preview.Height>0&&TextRenderer.MeasureText(preview.Text,preview.Font,new Size(Math.Max(1,preview.Width-16),Int32.MaxValue),TextFormatFlags.WordBreak|TextFormatFlags.TextBoxControl).Height>preview.Height-6)preview.ScrollBars=ScrollBars.Vertical;};
        clock=new Label {Dock=DockStyle.Fill,ForeColor=muted,Margin=Padding.Empty,TextAlign=ContentAlignment.MiddleLeft,AutoEllipsis=true,Font=new Font("Segoe UI",8.5f)};
        layout.Controls.Add(clock,0,2);
        shortcut=new Label {Dock=DockStyle.Fill,ForeColor=muted,Margin=Padding.Empty,TextAlign=ContentAlignment.MiddleLeft,AutoEllipsis=true,Font=new Font("Segoe UI",8.5f)};
        layout.Controls.Add(shortcut,0,3);
        primary=Row(main);layout.Controls.Add(primary,0,4);
        secondary=Row(extra);
        if(extra.Length>0) {secondary.Margin=new Padding(0,6,0,0);layout.Controls.Add(secondary,0,5);}
        timer=new Timer{Interval=200};timer.Tick+=(s,e)=>{UpdateClock();if(hotkeyWaiting&&!closing)TryRegisterShortcut();};
        FormClosing+=(s,e)=>{closing=true;ReleaseShortcut();};
        Shown+=OnShown;
        UpdateClock();
    }
    void UpdateClock() {
        long left=request.expires-Now();
        clock.Text=T("ackitApprovalNotice")+"   ·   "+Math.Max(0,(long)Math.Ceiling(left/1000.0))+" "+T("sn");
        if(left<=0){Choice="deny";Close();}
    }
    static bool KeyDown(int key) { return (Native.GetAsyncKeyState(key)&0x8000)!=0; }
    static bool ChordReleased() { return !KeyDown(0x11)&&!KeyDown(0x12)&&!KeyDown(0x0d); }
    void ReleaseShortcut() {
        hotkeyWaiting=false;
        if(hotkeyRegistered) {
            hotkeyRegistered=false;
            if(IsHandleCreated)Native.UnregisterHotKey(Handle,HotkeyId);
        }
    }
    void TryRegisterShortcut() {
        if(closing||confirming||!WasShown||!Visible||Now()>=request.expires||!request.choices.Contains("once"))return;
        if(hotkeyRegistered)return;
        // Do not transfer a held key chord from one queued request to the next.
        if(!ChordReleased()){hotkeyWaiting=true;shortcut.Text=T("Kısayol için tuşları bırakın.");return;}
        hotkeyWaiting=false;
        hotkeyRegistered=Native.RegisterHotKey(Handle,HotkeyId,HotkeyModifiers,HotkeyKey);
        shortcut.Text=T(hotkeyRegistered?"Ctrl + Alt + Enter: Bir kez izin ver":"Kısayol kullanılamıyor; düğmeleri kullanın.");
        if(!hotkeyRegistered)hotkeyWaiting=true;
        if(hotkeyRegistered||!hotkeyFailureReported){
            hotkeyFailureReported=!hotkeyRegistered;
            Console.Error.WriteLine(hotkeyRegistered?"NATIVE_HOTKEY_READY":"NATIVE_HOTKEY_UNAVAILABLE");Console.Error.Flush();
        }
    }
    static bool CanApproveShortcut(bool registered,bool shown,bool visible,bool enabled,bool modal,bool ending,bool test,long now,long expires,string[] choices) {
        return registered&&shown&&visible&&enabled&&!modal&&!ending&&!test&&now<expires&&choices.Contains("once");
    }
    protected override void WndProc(ref Message m) {
        if(m.Msg==HotkeyMessage&&m.WParam.ToInt64()==HotkeyId) {
            if(CanApproveShortcut(hotkeyRegistered,WasShown,Visible,Enabled,confirming,closing,validateShown,Now(),request.expires,request.choices)){
                Choice="once";Close();
            }
            return;
        }
        base.WndProc(ref m);
    }
    void Decide(object sender,EventArgs e) {
        string option=(string)((Button)sender).Tag;
        if(closing||confirming||Now()>=request.expires){Close();return;}
        if(option=="always"){
            confirming=true;ReleaseShortcut();
            DialogResult result;
            try{result=MessageBox.Show(this,T("Bu komut için kalıcı izin kaydedilsin mi?"),T("Kalıcı izin"),MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2);}
            finally{confirming=false;}
            if(closing||Now()>=request.expires){Choice="deny";Close();return;}
            if(result!=DialogResult.Yes){TryRegisterShortcut();return;}
        }
        if(Now()<request.expires)Choice=option;
        Close();
    }
    void OnShown(object sender,EventArgs e) {
        // Actual HWND visible, not a console window or shell host.
        if(Width>area.Width-24||Height>area.Height-24)Size=new Size(Math.Min(Width,area.Width-24),Math.Min(Height,area.Height-24));
        Location=new Point(area.Left+(area.Width-Width)/2,area.Top+(area.Height-Height)/2);
        if(!highContrast)try{int flag=dark?1:0;if(Native.DwmSetWindowAttribute(Handle,20,ref flag,4)!=0)Native.DwmSetWindowAttribute(Handle,19,ref flag,4);}catch{}
        Native.ShowWindow(Handle,5);Native.SetWindowPos(Handle,new IntPtr(-1),0,0,0,0,0x0043);
        Activate();BringToFront();if(!Native.SetForegroundWindow(Handle))Native.FlashWindow(Handle,true);
        WasShown=Native.IsWindowVisible(Handle);
        Console.Error.WriteLine(WasShown?"NATIVE_SHOWN":"NATIVE_NOT_VISIBLE");Console.Error.Flush();
        if(!WasShown){Close();return;}
        if(CancelButton!=null)((Control)CancelButton).Select();
        if(Now()>=request.expires){Close();return;}
        if(request.choices.Contains("once"))TryRegisterShortcut();
        if(!validateShown&&request.sound!="off") {
            try {
                if(request.sound=="custom"&&!String.IsNullOrEmpty(request.soundData)) {
                    byte[] bytes=Convert.FromBase64String(request.soundData);
                    if(bytes.Length<44||bytes.Length>524288)throw new InvalidDataException();
                    chimeStream=new MemoryStream(bytes,false);
                } else chimeStream=ApprovalChime.Create(request.sound);
                chime=new SoundPlayer(chimeStream);chime.Load();chime.Play();
            } catch {
                try {
                    if(chime!=null)chime.Dispose();
                    if(chimeStream!=null)chimeStream.Dispose();
                    chimeStream=ApprovalChime.Create();chime=new SoundPlayer(chimeStream);chime.Load();chime.Play();
                } catch {}
            }
        }
        UpdateClock();if(!closing)timer.Start();
        if(validateShown)BeginInvoke(new Action(()=>{Choice="deny";Close();}));
    }
    internal bool ValidateLayout() {
        PerformLayout();layout.PerformLayout();primary.PerformLayout();secondary.PerformLayout();
        float dpiScale;using(var g=CreateGraphics())dpiScale=Math.Max(1,g.DpiX/96f);
        string[] allow={"deny","once"},deny={"deny"};
        bool shortcutGuards=CanApproveShortcut(true,true,true,true,false,false,false,1,2,allow)&&
            !CanApproveShortcut(false,true,true,true,false,false,false,1,2,allow)&&
            !CanApproveShortcut(true,true,false,true,false,false,false,1,2,allow)&&
            !CanApproveShortcut(true,true,true,false,false,false,false,1,2,allow)&&
            !CanApproveShortcut(true,true,true,true,true,false,false,1,2,allow)&&
            !CanApproveShortcut(true,true,true,true,false,true,false,1,2,allow)&&
            !CanApproveShortcut(true,true,true,true,false,false,true,1,2,allow)&&
            !CanApproveShortcut(true,true,true,true,false,false,false,2,2,allow)&&
            !CanApproveShortcut(true,true,true,true,false,false,false,1,2,deny);
        return shortcutGuards&&ApprovalChime.Validate()&&Native.GetConsoleWindow()==IntPtr.Zero&&TopMost&&preview.ReadOnly&&CancelButton!=null&&
            ClientSize.Width<=520*dpiScale&&ClientSize.Height<=360*dpiScale&&
            buttons.Count==request.choices.Length&&
            (!buttons.ContainsKey("once")||highContrast||buttons["once"].BackColor.ToArgb()==C("#176a43").ToArgb())&&
            preview.Text.Replace("\r\n","\n").Contains((request.target??"").Replace("\r\n","\n"))&&preview.Text.Replace("\r\n","\n").Contains((request.displayPreview??request.preview??"").Replace("\r\n","\n"))&&
            buttons.Values.All(b=>b.Width>0&&b.Height>0&&b.Right<=b.Parent.ClientSize.Width&&b.Bottom<=b.Parent.ClientSize.Height);
    }
    protected override void Dispose(bool disposing) {
        if(disposing){closing=true;ReleaseShortcut();timer.Stop();timer.Dispose();if(chime!=null){chime.Stop();chime.Dispose();}if(chimeStream!=null)chimeStream.Dispose();brand.Dispose();if(secondary.Parent==null)secondary.Dispose();}
        base.Dispose(disposing);
    }
}
internal static class Program {
    [STAThread] static int Main(string[] args) {
        try {
            if(args.Length==1&&(args[0]=="--vault-protect"||args[0]=="--vault-unprotect")){
                // DPAPI CurrentUser, same blob format as the previous CryptProtectData implementation.
                // Only redirected stdin/stdout carry data; no credential in command line or error logs.
                char[] input=new char[21849]; int n=0;
                while(n<input.Length){int count=Console.In.Read(input,n,input.Length-n);if(count==0)break;n+=count;}
                if(n==0||n>=input.Length)return 2;
                byte[] bytes=Convert.FromBase64String(new string(input,0,n));
                Array.Clear(input,0,input.Length);
                if(bytes.Length==0||bytes.Length>16384)return 2;
                byte[] result=null;
                try{
                    result=args[0]=="--vault-protect"?
                        System.Security.Cryptography.ProtectedData.Protect(bytes,null,System.Security.Cryptography.DataProtectionScope.CurrentUser):
                        System.Security.Cryptography.ProtectedData.Unprotect(bytes,null,System.Security.Cryptography.DataProtectionScope.CurrentUser);
                    if(result.Length==0||result.Length>16384)return 2;
                    Console.WriteLine(Convert.ToBase64String(result));Console.Out.Flush();return 0;
                }finally{Array.Clear(bytes,0,bytes.Length);if(result!=null)Array.Clear(result,0,result.Length);}
            }
            if(args.Length==1&&args[0]=="--locale"){Console.WriteLine(System.Globalization.CultureInfo.CurrentUICulture.Name);return 0;}
            string theme="System"; bool validate=false,show=false;
            for(int i=0;i<args.Length;i++){
                if(args[i]=="--validate")validate=true;
                else if(args[i]=="--validate-shown")show=true;
                else if(args[i]=="--theme"&&i+1<args.Length)theme=args[++i];
                else return 2;
            }
            if(!new[]{"System","Light","Dark"}.Contains(theme)||validate&&show)return 2;
            string raw=Console.In.ReadToEnd();
            if(raw.Length>1048576)return 2;
            var r=new JavaScriptSerializer().Deserialize<ApprovalRequest>(raw);
            if(r==null||!Regex.IsMatch(r.id??"","^[a-f0-9]{48}$")||r.choices==null||!r.choices.Contains("deny")||
               r.choices.Distinct().Count()!=r.choices.Length||r.choices.Any(x=>!new[]{"deny","once","session","15m","1h","24h","persistent","ask","always","block"}.Contains(x)))return 2;
            if(ApprovalForm.Now()>=r.expires){Console.WriteLine("deny");return 0;}
            Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
            using(var form=new ApprovalForm(r,theme,show)){
                if(validate){if(!form.ValidateLayout())return 3;Console.WriteLine("validated");return 0;}
                form.ShowDialog();
                if(!form.WasShown)return 4;
                Console.WriteLine(form.Choice);Console.Out.Flush();return 0;
            }
        } catch {return 5;}
    }
}
