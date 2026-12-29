$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$stage = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
$tools = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\x64\makeappx.exe" | Sort-Object FullName -Descending | Select-Object -First 1
if (!$tools) { throw 'Install the Windows SDK' }
try {
  Copy-Item release/PixelTunes-win32-x64 $stage -Recurse
  dotnet publish native/windows/Provider.csproj -c Release -o "$stage/Widgets"
  New-Item "$stage/Public" -ItemType Directory
  Copy-Item public/icon-192.png "$stage/Public/Icon.png"
  Copy-Item public/favicon-32x32.png "$stage/Public/Small.png"
  Copy-Item public/covers/00_saturn_galaxy.png "$stage/Public/Cover.png"
  [xml]$manifest = Get-Content native/windows/AppxManifest.xml -Raw -Encoding utf8
  $manifest.Package.Identity.Version = (Get-Content package.json -Raw | ConvertFrom-Json).version + '.0'
  if ($env:MSIX_PUBLISHER) { $manifest.Package.Identity.Publisher = $env:MSIX_PUBLISHER }
  $manifest.Save("$stage/AppxManifest.xml")
  $file = 'PixelTunes-windows-x64.msix'
  & $tools.FullName pack /d $stage /p $file /o
  if ($env:MSIX_CERT_SHA1) {
    $sign = Join-Path $tools.DirectoryName signtool.exe
    & $sign sign /sha1 $env:MSIX_CERT_SHA1 /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 $file
    & $sign verify /pa $file
  } else { Write-Warning 'Unsigned MSIX for build validation only' }
} finally {
  if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
}
