# Shared ACKit tray icon (Windows). No external assets or network downloads.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class AckitIconNative {
 [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr icon);
}
'@
function Get-AckitDarkTheme {
    try { return (Get-ItemPropertyValue -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' -Name AppsUseLightTheme -ErrorAction Stop) -eq 0 } catch { return $false }
}
function New-AckitIcon([bool]$Ready=$false) {
    $bitmap=New-Object System.Drawing.Bitmap(64,64)
    $g=[System.Drawing.Graphics]::FromImage($bitmap)
    $g.SmoothingMode=[System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $bg=New-Object System.Drawing.SolidBrush([System.Drawing.ColorTranslator]::FromHtml('#1c4a44'))
    $pen=New-Object System.Drawing.Pen([System.Drawing.ColorTranslator]::FromHtml('#e6f5ef'),5)
    $pen.StartCap=$pen.EndCap=[System.Drawing.Drawing2D.LineCap]::Round
    $pen.LineJoin=[System.Drawing.Drawing2D.LineJoin]::Round
    $dot=New-Object System.Drawing.SolidBrush($(if($Ready){[System.Drawing.ColorTranslator]::FromHtml('#71d9aa')}else{[System.Drawing.ColorTranslator]::FromHtml('#9ba9a5')}))
    $shape=New-Object System.Drawing.Drawing2D.GraphicsPath
    foreach($a in @(@(3,3,180),@(35,3,270),@(35,35,0),@(3,35,90))){$shape.AddArc($a[0],$a[1],26,26,$a[2],90)}
    $shape.CloseFigure()
    try {
        $g.FillPath($bg,$shape)
        $points=[System.Drawing.Point[]]@((New-Object System.Drawing.Point(16,22)),(New-Object System.Drawing.Point(32,22)),(New-Object System.Drawing.Point(40,32)),(New-Object System.Drawing.Point(32,42)),(New-Object System.Drawing.Point(16,42)))
        $g.DrawLines($pen,$points);$g.DrawLine($pen,36,22,48,22);$g.DrawLine($pen,36,42,48,42)
        $g.FillEllipse($dot,45,28,8,8)
        $h=$bitmap.GetHicon()
        try { return [System.Drawing.Icon]([System.Drawing.Icon]::FromHandle($h).Clone()) } finally { [void][AckitIconNative]::DestroyIcon($h) }
    } finally { $shape.Dispose();$dot.Dispose();$pen.Dispose();$bg.Dispose();$g.Dispose();$bitmap.Dispose() }
}
