param([switch]$BundleWidget, [switch]$CompileOnly)
$ErrorActionPreference = 'Stop'
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid release version' }
$compiler = "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
if (!(Test-Path $compiler)) { $compiler = (Get-Command ISCC.exe).Source }
$defines = @()
if ($BundleWidget) {
  $tool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\x64\signtool.exe" | Sort-Object FullName -Descending | Select-Object -First 1
  & $tool.FullName verify /pa PixelTunes-windows-x64.msix
  if ($LASTEXITCODE) { throw 'Refusing to embed untrusted MSIX' }
  $defines += '/DBundleWidget'
}
& $compiler @defines /Qp "/DVersion=$version" native/windows/installer.iss
if ($LASTEXITCODE) { throw 'Installer compilation failed' }
if ($CompileOnly -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { return }

function Invoke-Setup($file) {
  $proc = Start-Process $file -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /TASKS=desktopicon' -Wait -PassThru
  if ($proc.ExitCode) { throw "$file returned $($proc.ExitCode)" }
}
$dir = "$env:LOCALAPPDATA\Programs\PixelTunes"
if (Test-Path $dir) { throw 'Expected clean runner' }
$links = @("$([Environment]::GetFolderPath('Programs'))\PixelTunes.lnk","$([Environment]::GetFolderPath('DesktopDirectory'))\PixelTunes.lnk")
$ws = New-Object -ComObject WScript.Shell
foreach ($pass in 1,2) {
  Invoke-Setup "$pwd\PixelTunes-Setup-x64.exe"
  foreach ($link in $links) {
    if ($ws.CreateShortcut($link).TargetPath -ne "$dir\PixelTunes.exe") { throw "Broken link $link" }
  }
  foreach ($item in Get-ChildItem release/PixelTunes-win32-x64 -Recurse -File) {
    $relative = [IO.Path]::GetRelativePath("$pwd\release\PixelTunes-win32-x64",$item.FullName)
    if ((Get-FileHash -LiteralPath $item.FullName).Hash -ne (Get-FileHash -LiteralPath "$dir\$relative").Hash) { throw "File mismatch $relative" }
  }
  Write-Host "Verified installation pass $pass"
}
Invoke-Setup "$dir\unins000.exe"
foreach ($file in ($links + "$dir\PixelTunes.exe")) {
  if (Test-Path $file) { throw "Uninstall left $file" }
}
Write-Host 'Uninstall verified'
