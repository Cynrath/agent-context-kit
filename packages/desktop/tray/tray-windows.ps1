param([Parameter(Mandatory=$true)][int]$ParentPid,[Parameter(Mandatory=$true)][string]$StateFile,[switch]$ValidateOnly,[switch]$TestDispatch)
# ACKit Desktop system tray (Windows).
#
# Adapted from the reviewed `chatgpt-local-mcp` `control/tray-windows.ps1`
# (MIT, Eduard Ruzga and Desktop Commander Contributors) for the offline ACKit
# managed profile under ADR-0036. Deliberate differences:
# - brand/catalog come from ACKit (`ACKIT_DESKTOP_UI_LANGUAGE`,
#   `ACKIT_DESKTOP_UI_CATALOG`); tunnel/web-panel items are replaced by ACKit
#   Desktop controls (settings summary, permissions, audit);
# - no hosted transport, provider credentials, network, telemetry or update
#   downloads; actions only print the selected protocol line to stdout.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
. (Join-Path $PSScriptRoot 'brand.ps1')
$catalogPath=if($env:ACKIT_DESKTOP_UI_CATALOG -and (Test-Path -LiteralPath $env:ACKIT_DESKTOP_UI_CATALOG -PathType Leaf)){$env:ACKIT_DESKTOP_UI_CATALOG}else{Join-Path $PSScriptRoot '..\assets\locales\catalog.json'}
$catalog=Get-Content -LiteralPath $catalogPath -Raw -Encoding UTF8 | ConvertFrom-Json
$lang=if($env:ACKIT_DESKTOP_UI_LANGUAGE){$env:ACKIT_DESKTOP_UI_LANGUAGE}else{[System.Globalization.CultureInfo]::CurrentUICulture.TwoLetterISOLanguageName}
$dict=$null
if($catalog.strings.PSObject.Properties[$lang]){$dict=$catalog.strings.PSObject.Properties[$lang].Value}
if(-not $dict){$dict=$catalog.strings.en}
function T([string]$key){$v=$dict.PSObject.Properties[$key];if($null -ne $v){return [string]$v.Value};return $key}
$brandName=[string]$catalog.brand
$dark=Get-AckitDarkTheme
$high=[System.Windows.Forms.SystemInformation]::HighContrast
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System.Drawing;
using System.Windows.Forms;
public sealed class AckitMenuColors : ProfessionalColorTable {
  readonly bool dark; public AckitMenuColors(bool d){dark=d;UseSystemColors=false;}
  Color C(string l,string d){return ColorTranslator.FromHtml(dark?d:l);}
  public override Color ToolStripDropDownBackground {get{return C("#ffffff","#242628");}}
  public override Color ImageMarginGradientBegin {get{return ToolStripDropDownBackground;}}
  public override Color ImageMarginGradientMiddle {get{return ToolStripDropDownBackground;}}
  public override Color ImageMarginGradientEnd {get{return ToolStripDropDownBackground;}}
  public override Color MenuBorder {get{return C("#c7cecc","#484e4c");}}
  public override Color MenuItemBorder {get{return MenuItemSelected;}}
  public override Color MenuItemSelected {get{return C("#e0eee8","#354640");}}
  public override Color SeparatorDark {get{return MenuBorder;}}
  public override Color SeparatorLight {get{return ToolStripDropDownBackground;}}
}
'@
$parent=[Diagnostics.Process]::GetProcessById($ParentPid)
$started=$parent.StartTime
$menu=New-Object System.Windows.Forms.ContextMenuStrip
$menu.Font=New-Object System.Drawing.Font('Segoe UI',10)
$menu.Padding=New-Object System.Windows.Forms.Padding(6)
$menu.ShowImageMargin=$false
$menu.ShowCheckMargin=$true
if(-not $high){$menu.Renderer=New-Object System.Windows.Forms.ToolStripProfessionalRenderer((New-Object AckitMenuColors($dark)));$menu.ForeColor=[System.Drawing.ColorTranslator]::FromHtml($(if($dark){'#e7edea'}else{'#24302b'}))}
$stateItem=$menu.Items.Add((T 'Bağlantı')+': '+(T 'Kapalı'))
$stateItem.Enabled=$false
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
function Emit-Action([string]$action) {
    [Console]::WriteLine([string]$action);[Console]::Out.Flush()
}
function Add-Action([string]$label,[string]$action) {
    $item=$menu.Items.Add((T $label))
    $item.Tag=$action
    $item.Padding=New-Object System.Windows.Forms.Padding(8,4,18,4)
    $item.ForeColor=$menu.ForeColor
    $item.Add_Click({param($sender,$event) Emit-Action ([string]$sender.Tag)})
    return $item
}
$open=Add-Action 'Ayarlar' 'open'
$start=Add-Action 'Başlat' 'start'
$stop=Add-Action 'Durdur' 'stop'
$restart=Add-Action 'Yeniden başlat' 'restart'
$approvals=Add-Action 'Bekleyen onaylar' 'approvals'
$permissions=Add-Action 'İzinler' 'permissions'
$audit=Add-Action 'Denetim kayıtları' 'audit'
$autostart=Add-Action 'Oturum açıldığında başlat' 'autostart'
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
$update=Add-Action 'Güncelle' 'update'
$autoUpdate=Add-Action 'Otomatik güncelle (boştayken)' 'auto-update'
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
$exit=Add-Action 'Tamamen çık' 'quit'
$icon=New-Object System.Windows.Forms.NotifyIcon
$offIcon=New-AckitIcon $false
$onIcon=New-AckitIcon $true
$icon.Icon=$offIcon
$script:lastMessage=''
$icon.Text=$brandName
$icon.ContextMenuStrip=$menu
$icon.Add_DoubleClick({Emit-Action 'open'})
if($ValidateOnly){
    if($menu.Items.Count -ne 15 -or $icon.ContextMenuStrip -ne $menu){exit 2}
    $icon.Dispose();$offIcon.Dispose();$onIcon.Dispose();$menu.Dispose();[Console]::WriteLine('validated');exit
}
if($TestDispatch){
    if($menu.Items.Count -ne 15 -or $icon.ContextMenuStrip -ne $menu){exit 2}
    foreach($mi in $menu.Items){
        if($mi -is [System.Windows.Forms.ToolStripMenuItem] -and [string]$mi.Tag -ne ''){$mi.PerformClick()}
    }
    Emit-Action 'open'
    $icon.Dispose();$offIcon.Dispose();$onIcon.Dispose();$menu.Dispose();[Console]::WriteLine('dispatched');exit
}
$context=New-Object System.Windows.Forms.ApplicationContext
$timer=New-Object System.Windows.Forms.Timer
$timer.Interval=1000
$timer.Add_Tick({
    try {
        $p=[Diagnostics.Process]::GetProcessById($ParentPid)
        if($p.HasExited -or $p.StartTime -ne $started){$context.ExitThread();return}
        $p.Dispose()
        if(Test-Path -LiteralPath $StateFile -PathType Leaf){
            $s=Get-Content -LiteralPath $StateFile -Raw -Encoding UTF8 | ConvertFrom-Json
            $state=if($s.updateBusy){T 'Güncelleniyor'}elseif($s.ready){T 'Hazır'}elseif($s.running){T 'Başlatılıyor'}else{T 'Kapalı'}
            $stateItem.Text=(T 'Bağlantı')+': '+$state
            $icon.Text=($brandName+' - '+$state).Substring(0,[Math]::Min(63,($brandName+' - '+$state).Length))
            $icon.Icon=if($s.ready){$onIcon}else{$offIcon}
            if($s.message -and $s.message.id -ne $script:lastMessage){$script:lastMessage=$s.message.id;$icon.ShowBalloonTip(4000,$brandName,(T ([string]$s.message.text)),[System.Windows.Forms.ToolTipIcon]::Info)}
            $start.Enabled=(-not $s.running -and -not $s.busy)
            $stop.Enabled=($s.running -and -not $s.busy)
            $restart.Enabled=($s.canRestart -and -not $s.busy)
            $approvals.Text=(T 'Bekleyen onaylar')+' ('+[int]$s.pending+')'
            $autostart.Checked=[bool]$s.autostart
            $update.Enabled=(-not $s.busy -and $s.pending -eq 0)
            $autoUpdate.Checked=[bool]$s.updateEnabled
            $autoUpdate.Enabled=(-not $s.updateBusy)
        }
    } catch {
        try { [Console]::WriteLine('tray-error');[Console]::Out.Flush() } catch {}
        try { if($parent.HasExited){$context.ExitThread()} } catch {$context.ExitThread()}
    }
})
# Progress marker (normal path only; ValidateOnly/TestDispatch exit above and
# keep their exact stdout contracts). The host records the last pre-ready
# line and attaches it to the startup-timeout report, so a silent helper can
# be localized to init (no marker: Add-Type/menu/icon creation) vs tick loop
# entry (marker present, no ready: Visible/timer/ready or the message loop).
[Console]::WriteLine('tray-boot');[Console]::Out.Flush()
try{
    $icon.Visible=$true
    $timer.Start()
    [Console]::WriteLine('ready');[Console]::Out.Flush()
    [System.Windows.Forms.Application]::Run($context)
}finally{$timer.Stop();$timer.Dispose();$icon.Visible=$false;$icon.Dispose();$offIcon.Dispose();$onIcon.Dispose();$menu.Dispose();$context.Dispose();$parent.Dispose()}
