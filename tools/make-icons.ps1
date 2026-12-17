# Generates the PWA icons under public/icons from a simple brand mark.
Add-Type -AssemblyName System.Drawing

function New-RoundRectPath([int]$x, [int]$y, [int]$w, [int]$h, [int]$r) {
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = 2 * $r
  $path.AddArc($x, $y, $d, $d, 180, 90)
  $path.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $path.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $path.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  return $path
}

function New-Icon([int]$size, [string]$outPath, [bool]$maskable) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  $g.Clear([System.Drawing.Color]::Transparent)

  $teal = [System.Drawing.Color]::FromArgb(255, 15, 118, 110)
  $tealDark = [System.Drawing.Color]::FromArgb(255, 17, 94, 89)
  $accent = [System.Drawing.Color]::FromArgb(255, 45, 212, 191)

  if ($maskable) {
    $g.FillRectangle((New-Object System.Drawing.SolidBrush($tealDark)), 0, 0, $size, $size)
    $pad = [int]($size * 0.22)
    $rect = New-Object System.Drawing.Rectangle($pad, $pad, ($size - 2 * $pad), ($size - 2 * $pad))
    $g.FillPath((New-Object System.Drawing.SolidBrush($teal)), (New-RoundRectPath $pad $pad ($size - 2 * $pad) ($size - 2 * $pad) ([int]($size * 0.09))))
    $fontSize = [single]($size * 0.24)
  } else {
    $pad = [int]($size * 0.06)
    $g.FillPath((New-Object System.Drawing.SolidBrush($teal)), (New-RoundRectPath $pad $pad ($size - 2 * $pad) ($size - 2 * $pad) ([int]($size * 0.2))))
    $fontSize = [single]($size * 0.34)
  }

  # accent bar under the letters
  $barW = [int]($size * 0.26)
  $barH = [int]($size * 0.035)
  $barX = [int](($size - $barW) / 2)
  $barY = [int]($size * 0.655)
  $g.FillPath((New-Object System.Drawing.SolidBrush($accent)), (New-RoundRectPath $barX $barY $barW $barH ([int]($barH / 2))))

  $font = New-Object System.Drawing.Font('Segoe UI', $fontSize, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
  $fmt = New-Object System.Drawing.StringFormat
  $fmt.Alignment = [System.Drawing.StringAlignment]::Center
  $fmt.LineAlignment = [System.Drawing.StringAlignment]::Center
  $rectText = New-Object System.Drawing.RectangleF(0, ([single]($size * 0.03)), $size, ([single]($size * 0.62)))
  $g.DrawString('LK', $font, (New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)), $rectText, $fmt)

  $g.Dispose()
  $bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

$outDir = Join-Path $PSScriptRoot '..\public\icons'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
New-Icon 192 (Join-Path $outDir 'icon-192.png') $false
New-Icon 512 (Join-Path $outDir 'icon-512.png') $false
New-Icon 512 (Join-Path $outDir 'icon-maskable-512.png') $true
New-Icon 180 (Join-Path $outDir 'apple-touch-icon.png') $false
Get-ChildItem $outDir | Select-Object Name, Length
