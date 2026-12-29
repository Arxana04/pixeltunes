$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$stage = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
$tools = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\x64\makeappx.exe" | Sort-Object FullName -Descending | Select-Object -First 1
if (!$tools) { throw 'Install the Windows SDK' }
try {
  Copy-Item release/PixelTunes-win32-x64 $stage -Recurse
  # The Windows App SDK resource tasks require Visual Studio's full MSBuild.
  $vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
  $msbuild = & $vswhere -latest -products '*' -requires Microsoft.Component.MSBuild -find 'MSBuild\**\Bin\MSBuild.exe' | Select-Object -First 1
  if (!$msbuild) { throw 'Visual Studio MSBuild and Windows application development tools are required' }
  & $msbuild native/windows/Provider.csproj /restore /t:Publish /p:Configuration=Release "/p:PublishDir=$stage\Widgets" /verbosity:minimal
  Get-ChildItem "$stage/Widgets" -Recurse -Filter '*Widget*.dll' | ForEach-Object { Write-Host $_.Name }
  Get-ChildItem "$stage/Widgets" -Recurse -Filter '*.manifest' | Select-String 'WidgetManager' | ForEach-Object { Write-Host $_.Line.Substring(0,[Math]::Min(200,$_.Line.Length)) }
  $probe = Start-Process -FilePath "$stage/Widgets/Provider.exe" -ArgumentList '--self-test' -PassThru
  if (!$probe.WaitForExit(20000)) { $probe.Kill(); throw 'Provider self-test timed out' }
  if ($probe.ExitCode -ne 0) { throw "Provider self-test failed $($probe.ExitCode)" }
  Write-Host 'Widget provider card and command checks passed'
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
