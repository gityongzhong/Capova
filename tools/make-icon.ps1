Add-Type -AssemblyName System.Drawing

$size = 512
$bmp = New-Object System.Drawing.Bitmap($size, $size)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit

$bg = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 26, 26, 25))
$g.FillRectangle($bg, 0, 0, $size, $size)

$teal = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 93, 202, 165))
$g.FillEllipse($teal, 56, 56, 400, 400)

$font = New-Object System.Drawing.Font("Microsoft YaHei", 210, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
$ink = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 10, 52, 42))
$fmt = New-Object System.Drawing.StringFormat
$fmt.Alignment = [System.Drawing.StringAlignment]::Center
$fmt.LineAlignment = [System.Drawing.StringAlignment]::Center
$rect = New-Object System.Drawing.RectangleF(56, 48, 400, 400)
$g.DrawString("谱", $font, $ink, $rect, $fmt)

$g.Dispose()
$bmp.Save("D:\WorkBuddy Date\2026-11-09-00-00-27\tabdesk\tmp\icon-src.png", [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output "icon written"
