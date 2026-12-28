#requires -Version 5.1
[CmdletBinding()]
param([switch] $WebOnly, [switch] $Android)

$ErrorActionPreference = 'Stop'
$src = Join-Path $PSScriptRoot 'src'
$assets = Join-Path $PSScriptRoot 'assets'
$dist = Join-Path $PSScriptRoot 'dist'
$htmlPath = Join-Path $dist 'Drizmo.html'

function Read-DrizmoSource([string] $FileName) {
    return [IO.File]::ReadAllText((Join-Path $src $FileName))
}

function Get-DrizmoAssetBase64([string] $FileName) {
    $bytes = [IO.File]::ReadAllBytes((Join-Path $assets $FileName))
    if ($bytes.Length -eq 0) { throw "Empty asset: $FileName" }
    return [Convert]::ToBase64String($bytes)
}

# Literal replacements keep JavaScript template strings and dollar signs intact.
$html = Read-DrizmoSource 'template.html'
$css = Read-DrizmoSource 'style.css'
if ($Android) {
    $css += "`n" + (Read-DrizmoSource 'mobile.css')
    $htmlPath = Join-Path $dist 'Drizmo-mobile.html'
}
foreach ($marker in '/*CSS*/', '<!--SCRIPTS-->', '<!--CREDIT-->') {
    if (!$html.Contains($marker)) { throw "Missing template marker: $marker" }
}
foreach ($marker in 'MANROPE_CYR', 'MANROPE_LAT') {
    if (!$css.Contains($marker)) { throw "Missing font marker: $marker" }
}
$css = $css.Replace('MANROPE_CYR', (Get-DrizmoAssetBase64 'manrope-cyrillic.woff2'))
$css = $css.Replace('MANROPE_LAT', (Get-DrizmoAssetBase64 'manrope-latin.woff2'))
$html = $html.Replace('/*CSS*/', $css)
$credits = [IO.File]::ReadAllText((Join-Path $assets 'credits.txt'))
$html = $html.Replace('<!--CREDIT-->', "<!--`n$credits`n-->")

$images = [ordered]@{}
foreach ($name in 'concrete', 'brick', 'steel', 'paper', 'dark', 'demo') {
    $images[$name] = 'data:image/webp;base64,' + (Get-DrizmoAssetBase64 "$name.webp")
}
$imageData = ConvertTo-Json -InputObject $images -Compress
$modules = @('icons', 'trajectory', 'brushes', 'storage', 'app', 'compositor', 'fill', 'drawing', 'dialogs')
if ($Android) { $modules += 'mobile' }
$scripts = foreach ($name in $modules) {
    $code = Read-DrizmoSource "$name.js"
    if (!$code.Trim() -or $code -match '</script\b') { throw "Invalid inline script: $name.js" }
    "<script>`n$code`n</script>"
}
$html = $html.Replace('<!--SCRIPTS-->', "<script>const assets=$imageData;</script>`n" + ($scripts -join "`n"))

[IO.Directory]::CreateDirectory($dist) | Out-Null
[IO.File]::WriteAllText($htmlPath, $html, [Text.UTF8Encoding]::new($false))
Write-Output "Built $htmlPath"

if (!$WebOnly -and !$Android) {
    $desktopBuild = Join-Path $PSScriptRoot 'desktop/build.ps1'
    & $desktopBuild -HtmlPath $htmlPath -IconPath (Join-Path $assets 'Drizmo.ico') -OutPath (Join-Path $dist 'Drizmo.exe')
}
