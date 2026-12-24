# Builds dist\EasyTV and the single-file installer dist\EasyTV-Setup.exe with the C# compiler that ships with Windows. No SDK needed.
#   .\build.ps1             build
#   .\build.ps1 -Shortcut   build, then put a shortcut on the desktop
param([switch]$Shortcut)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = $PSScriptRoot
$sdkVersion = '1.0.4402.50'
$sdk = "$root\.packages\webview2-$sdkVersion"
$out = "$root\dist\EasyTV"

if (-not (Test-Path "$sdk\lib\net462\Microsoft.Web.WebView2.Core.dll")) {
    Write-Host "Downloading WebView2 SDK $sdkVersion ..."
    New-Item -ItemType Directory -Force $sdk | Out-Null
    [Net.ServicePointManager]::SecurityProtocol = 'Tls12'
    Invoke-WebRequest -UseBasicParsing "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$sdkVersion/microsoft.web.webview2.$sdkVersion.nupkg" -OutFile "$sdk.zip"
    Expand-Archive "$sdk.zip" $sdk -Force
    Remove-Item "$sdk.zip"
}
$dlls = "$sdk\lib\net462\Microsoft.Web.WebView2.Core.dll", "$sdk\lib\net462\Microsoft.Web.WebView2.WinForms.dll"
foreach ($d in $dlls) {
    $sig = Get-AuthenticodeSignature $d
    if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') { throw "Bad signature: $d" }
}

New-Item -ItemType Directory -Force "$out\web" | Out-Null
Copy-Item $dlls $out -Force
foreach ($arch in 'x64', 'x86', 'arm64') {
    New-Item -ItemType Directory -Force "$out\runtimes\win-$arch\native" | Out-Null
    Copy-Item "$sdk\runtimes\win-$arch\native\WebView2Loader.dll" "$out\runtimes\win-$arch\native" -Force
}
Copy-Item "$root\web\*" "$out\web" -Recurse -Force

$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
& $csc /nologo /target:winexe /optimize+ /codepage:65001 /platform:anycpu "/out:$out\EasyTV.exe" `
    "/win32icon:$root\windows\app.ico" "/win32manifest:$root\windows\app.manifest" `
    /r:System.Net.Http.dll /r:System.Web.Extensions.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll `
    "/r:$out\Microsoft.Web.WebView2.Core.dll" "/r:$out\Microsoft.Web.WebView2.WinForms.dll" "$root\windows\Program.cs"
if ($LASTEXITCODE -ne 0) { throw 'Compile failed' }
Write-Host "Built $out\EasyTV.exe"

# Single-file installer: the app folder is embedded as a zip
$zip = "$root\dist\payload.zip"
if (Test-Path $zip) { Remove-Item $zip }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($out, $zip)
& $csc /nologo /target:winexe /optimize+ /codepage:65001 /platform:anycpu "/out:$root\dist\EasyTV-Setup.exe" `
    "/win32icon:$root\windows\app.ico" "/win32manifest:$root\windows\app.manifest" "/resource:$zip,payload.zip" `
    /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll `
    /r:System.Core.dll /r:Microsoft.CSharp.dll "$root\windows\Setup.cs"
if ($LASTEXITCODE -ne 0) { throw 'Installer compile failed' }
Remove-Item $zip
Write-Host "Built $root\dist\EasyTV-Setup.exe"

if ($Shortcut) {
    $name = [string][char]0x96FB + [char]0x8996   # "TV" in Chinese; escaped so this file stays ASCII
    $lnk = (New-Object -ComObject WScript.Shell).CreateShortcut("$([Environment]::GetFolderPath('Desktop'))\$name.lnk")
    $lnk.TargetPath = "$out\EasyTV.exe"
    $lnk.WorkingDirectory = $out
    $lnk.Save()
    Write-Host "Desktop shortcut created"
}
