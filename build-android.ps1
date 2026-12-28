#requires -Version 5.1
[CmdletBinding()]
param(
    [string] $Sdk = $env:ANDROID_HOME,
    [string] $JavaHome = $env:JAVA_HOME,
    [string] $Platform = 'android-36.1',
    [string] $ToolsVersion = '36.0.0',
    [switch] $Unsigned
)
# Standalone SDK path for offline builds. No Gradle, network or admin permissions.
$ErrorActionPreference = 'Stop'
if (!$Sdk) { $Sdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
$tools = Join-Path $Sdk "build-tools\$ToolsVersion"
$platformJar = Join-Path $Sdk "platforms\$Platform\android.jar"
$jdk = Join-Path $JavaHome 'bin'
foreach ($path in @("$tools\aapt2.exe","$tools\lib\d8.jar","$tools\lib\apksigner.jar","$tools\zipalign.exe",$platformJar,"$jdk\javac.exe","$jdk\java.exe","$jdk\keytool.exe")) {
    if (!(Test-Path -LiteralPath $path)) { throw "Required Android SDK or JDK tool missing: $path" }
}
function Invoke-DrizmoBuildTool([string] $Program, [string[]] $Options) {
    & $Program @Options
    if ($LASTEXITCODE -ne 0) { throw "Build failed ($LASTEXITCODE): $Program" }
}
$source = Join-Path $PSScriptRoot 'android\app\src\main'
$dist = Join-Path $PSScriptRoot 'dist'
$build = Join-Path $dist ('sdk-' + [Guid]::NewGuid().ToString('N'))
$utf8 = [Text.UTF8Encoding]::new($false)
& (Join-Path $PSScriptRoot 'build.ps1') -Android
foreach ($part in @('classes','assets','dex')) {
    [IO.Directory]::CreateDirectory((Join-Path $build $part)) | Out-Null
}
Copy-Item -LiteralPath "$dist\Drizmo-mobile.html" -Destination "$build\assets\index.html"
[xml]$manifest = [IO.File]::ReadAllText("$source\AndroidManifest.xml")
$manifest.manifest.SetAttribute('package','app.drizmo.editor')
$manifest.Save("$build\AndroidManifest.xml")
Invoke-DrizmoBuildTool "$tools\aapt2.exe" @('compile','--dir',"$source\res",'-o',"$build\res.zip")
Invoke-DrizmoBuildTool "$tools\aapt2.exe" @('link','-o',"$build\res.apk",'-I',$platformJar,
    '--manifest',"$build\AndroidManifest.xml",'-A',"$build\assets",'--min-sdk-version','26',
    '--target-sdk-version','36','--version-code','5','--version-name','1.1.0',"$build\res.zip")
$sources = @(Get-ChildItem -LiteralPath "$source\java" -Filter *.java -File -Recurse | ForEach-Object { $_.FullName })
Invoke-DrizmoBuildTool "$jdk\javac.exe" (@('--release','17','-encoding','UTF-8','-classpath',$platformJar,'-d',"$build\classes") + $sources)
$classes = @(Get-ChildItem -LiteralPath "$build\classes" -File -Recurse -Filter *.class | ForEach-Object { $_.FullName })
Invoke-DrizmoBuildTool "$jdk\java.exe" (@('-Xmx1g','-classpath',"$tools\lib\d8.jar",'com.android.tools.r8.D8',
    '--release','--min-api','26','--lib',$platformJar,'--output',"$build\dex") + $classes)
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::Open("$build\res.apk",[IO.Compression.ZipArchiveMode]::Update)
try {
    foreach ($dex in Get-ChildItem -LiteralPath "$build\dex" -Filter *.dex) {
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$dex.FullName,$dex.Name,[IO.Compression.CompressionLevel]::NoCompression) | Out-Null
    }
} finally { $zip.Dispose() }
$aligned = "$dist\Drizmo-unsigned.apk"
Invoke-DrizmoBuildTool "$tools\zipalign.exe" @('-f','-p','4',"$build\res.apk",$aligned)
if ($Unsigned) { Write-Output "Built unsigned $aligned"; return }
# This key is for private development builds only. Never use it for a public release.
$key = Join-Path $PSScriptRoot 'android\.local\debug.keystore'
[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($key)) | Out-Null
if (!(Test-Path -LiteralPath $key)) {
    Invoke-DrizmoBuildTool "$jdk\keytool.exe" @('-genkeypair','-keystore',$key,'-storetype','PKCS12',
        '-alias','androiddebugkey','-keyalg','RSA','-keysize','2048','-validity','10000',
        '-dname','CN=Android Debug,O=Drizmo local testing,C=US','-storepass','android','-keypass','android')
}
$output = "$dist\Drizmo-Android-preview.apk"
Invoke-DrizmoBuildTool "$jdk\java.exe" @('-jar',"$tools\lib\apksigner.jar",'sign','--ks',$key,
    '--ks-pass','pass:android','--ks-key-alias','androiddebugkey','--v4-signing-enabled','false','--out',$output,$aligned)
Invoke-DrizmoBuildTool "$jdk\java.exe" @('-jar',"$tools\lib\apksigner.jar",'verify','--verbose',$output)
Write-Output "Built local test APK $output"
