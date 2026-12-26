[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string] $HtmlPath,
    [string] $IconPath,
    [Parameter(Mandatory = $true)][string] $OutPath
)
$ErrorActionPreference = 'Stop'

# Build with Windows PowerShell 5.1 or PowerShell 7. No Visual Studio required.
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $csc)) { throw '.NET Framework 4.8 x64 is required.' }
$html = (Get-Item -LiteralPath $HtmlPath).FullName
if ($IconPath) { $icon = (Get-Item -LiteralPath $IconPath).FullName }
$exe = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutPath)
if ([IO.Path]::GetExtension($exe) -ne '.exe') { throw 'OutPath must end in .exe' }
[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($exe)) | Out-Null

$version = '1.0.2903.40'
$sha256 = 'EF128016DD1E51C59178C827ED5B8AA3322C57AFA8675D930F8109505542AD74'
$cache = Join-Path $PSScriptRoot '.build'
[IO.Directory]::CreateDirectory($cache) | Out-Null
$package = "microsoft.web.webview2.$version.nupkg"
$archive = Join-Path $cache $package
if (!(Test-Path -LiteralPath $archive)) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $url = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/$package"
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $archive
}
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash -ne $sha256) {
    throw "WebView2 SDK verification failed. Check $archive"
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($archive)
try {
    foreach ($entry in @('lib/net462/Microsoft.Web.WebView2.Core.dll',
                          'lib/net462/Microsoft.Web.WebView2.WinForms.dll',
                          'runtimes/win-x64/native/WebView2Loader.dll')) {
        $path = Join-Path $cache ([IO.Path]::GetFileName($entry))
        [IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry($entry), $path, $true)
    }
} finally { $zip.Dispose() }

Copy-Item -LiteralPath $html -Destination (Join-Path $cache 'index.html') -Force
Push-Location -LiteralPath $cache
try {
    $flags = @(
        '/nologo', '/optimize+', '/target:winexe', '/platform:x64', '/codepage:65001',
        "/out:$exe", '/win32manifest:..\app.manifest',
        '/reference:System.dll,System.Core.dll,System.Drawing.dll,System.Windows.Forms.dll,System.Web.Extensions.dll',
        '/reference:Microsoft.Web.WebView2.Core.dll,Microsoft.Web.WebView2.WinForms.dll',
        '/resource:Microsoft.Web.WebView2.Core.dll,Core',
        '/resource:Microsoft.Web.WebView2.WinForms.dll,Forms',
        '/resource:WebView2Loader.dll,Loader',
        '/resource:index.html,HTML',
        '/resource:..\WEBVIEW2-LICENSE.txt,License',
        '/resource:..\WEBVIEW2-NOTICE.txt,Notice'
    )
    if ($icon) { $flags += "/win32icon:$icon" }
    & $csc @flags '..\Drizmo.cs'
    if ($LASTEXITCODE -ne 0) { throw "C# compilation failed ($LASTEXITCODE)." }
} finally { Pop-Location }
Write-Output "Built $exe"
