# Disposable GitHub-hosted VM only. Never publish this test certificate or signed copy.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'An isolated hosted runner is required'
}
$name = 'io.github.mxhi04.PixelTunes'
if (Get-AppxPackage -Name $name) { throw 'An existing PixelTunes install was found' }
$tools = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\x64\signtool.exe" | Sort-Object FullName -Descending | Select-Object -First 1
$dir = Join-Path $env:RUNNER_TEMP ([guid]::NewGuid().ToString())
New-Item $dir -ItemType Directory | Out-Null
$file = Join-Path $dir 'verification.msix'
Copy-Item PixelTunes-windows-x64.msix $file
$cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject 'CN=PixelTunes' -CertStoreLocation Cert:\CurrentUser\My -KeyExportPolicy NonExportable -NotAfter (Get-Date).AddDays(1)
try {
  & $tools.FullName sign /sha1 $cert.Thumbprint /fd SHA256 $file
  Export-Certificate -Cert $cert -FilePath "$dir\test.cer" | Out-Null
  Import-Certificate -FilePath "$dir\test.cer" -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null
  & $tools.FullName verify /pa $file
  if ($env:PIXELTUNES_CHECK_BOARD -eq '1') {
    # Hosted images may start in Developer Mode. Test normal package checks.
    $key = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock'
    if (!(Test-Path $key)) { New-Item $key -Force | Out-Null }
    New-ItemProperty $key -Name AllowDevelopmentWithoutDevLicense -PropertyType DWord -Value 0 -Force | Out-Null
    if ((Get-ItemProperty $key).AllowDevelopmentWithoutDevLicense -ne 0) { throw 'Developer Mode still enabled' }
    Write-Host 'Developer Mode disabled for EXE installation'
    Expand-Archive PixelTunes-portable-x64.zip release
    Copy-Item $file PixelTunes-windows-x64.msix -Force
    & "$PSScriptRoot/installer.ps1" -BundleWidget -CompileOnly
    $isolated = New-Item -ItemType Directory "$dir\isolated"
    Move-Item PixelTunes-Setup-x64.exe $isolated.FullName
    Remove-Item PixelTunes-windows-x64.msix
    foreach ($pass in 1,2) {
      $setup = Start-Process "$isolated\PixelTunes-Setup-x64.exe" -WorkingDirectory $isolated.FullName -ArgumentList "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG=setup.log" -Wait -PassThru
      if ($setup.ExitCode) {
        Get-Content "$isolated\setup.log" -Tail 28
        throw "Integrated setup failed: $($setup.ExitCode)"
      }
      if (Test-Path "$env:LOCALAPPDATA\Programs\PixelTunes\PixelTunes.exe") { throw 'Duplicate desktop player' }
      Write-Host "Single EXE pass $pass complete"
    }
  } else { Add-AppxPackage -Path $file }
  $installed = Get-AppxPackage -Name $name
  if (!$installed -or $installed.Status -ne 'Ok') { throw 'Package registration failed' }
  $manifest = Get-AppxPackageManifest -Package $installed.PackageFullName
  $provider = $manifest.SelectSingleNode("//*[local-name()='AppExtension' and @Name='com.microsoft.windows.widgets']")
  if (!$provider -or !$provider.SelectSingleNode(".//*[local-name()='Definition' and @Id='PixelTunesNowPlaying']")) { throw 'Missing widget registration' }
  Write-Host "Installed $($installed.PackageFullName) and verified widget declaration"
  $traceRoot = Join-Path $env:LOCALAPPDATA "Packages\$($installed.PackageFamilyName)\LocalState\NativeWidget"
  New-Item -Force -Type Directory $traceRoot | Out-Null
  New-Item -Type File "$traceRoot\trace.enabled" | Out-Null
  if ($env:PIXELTUNES_CHECK_BOARD -ne '1') {
  $clsid = [guid]'fce61991-7a62-45da-9971-19b212a52eb3'
  $instance = [Activator]::CreateInstance([type]::GetTypeFromCLSID($clsid))
  if (!$instance) { throw 'Widget provider COM activation failed' }
  Write-Host 'Activated packaged PixelTunes COM provider'
  [Runtime.InteropServices.Marshal]::ReleaseComObject($instance) | Out-Null

  }
  # Activate by AUMID so the player receives its real MSIX package identity.
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[ComImport,Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")]
class Manager {}
[ComImport,Guid("2E941141-7F97-4756-BA1D-9DECDE894A3D"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IActivate {
  void ActivateApplication([MarshalAs(UnmanagedType.LPWStr)]string app,
    [MarshalAs(UnmanagedType.LPWStr)]string args, uint options, out uint pid);
}
public static class Launch {
  public static uint Player(string aumid) {
    uint pid;
    ((IActivate)new Manager()).ActivateApplication(aumid,"",0,out pid);
    return pid;
  }
}
'@
  $playerId = [Launch]::Player("$($installed.PackageFamilyName)!PixelTunes")
  $root = Join-Path $env:LOCALAPPDATA "Packages\$($installed.PackageFamilyName)\LocalState\NativeWidget"
  try {
    $stateFile = Join-Path $root 'state.json'
    for ($i=0; $i -lt 60 -and !(Test-Path $stateFile); $i++) { Start-Sleep -Milliseconds 500 }
    $state = Get-Content -LiteralPath $stateFile -Raw -Encoding UTF8 | ConvertFrom-Json
    if (!$state.session -or $state.schemaVersion -ne 1 -or $state.status -ne 'disconnected') { throw 'Unexpected initial widget snapshot' }
    Write-Host 'Installed Electron player published fresh LocalState'
    if ($env:PIXELTUNES_CHECK_BOARD -eq '1') { & "$PSScriptRoot/test-board.ps1" }
    $id = [guid]::NewGuid().ToString()
    $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $cmd = @{id=$id; action='connect'; session=$state.session; created=$now; expires=$now+15000} | ConvertTo-Json -Compress
    $commands = Join-Path $root 'commands'
    [IO.File]::WriteAllText("$commands\$id.tmp",$cmd)
    Move-Item "$commands\$id.tmp" "$commands\$($now*1000)-$id.json"
    for ($i=0; $i -lt 40 -and !(Test-Path "$commands\$id.ack"); $i++) { Start-Sleep -Milliseconds 250 }
    $ack = Get-Content "$commands\$id.ack" -Raw | ConvertFrom-Json
    if ($ack.result -ne 'ok' -or $ack.id -ne $id) { throw 'Missing command receipt' }
    Write-Host 'Installed player acknowledged the widget connection command'
  } finally {
    Get-Content "$traceRoot\provider.log" -ErrorAction SilentlyContinue | Select-Object -Last 25
    $player = Get-Process -Id $playerId -ErrorAction SilentlyContinue
    if ($player -and $player.ProcessName -eq 'PixelTunes') { Stop-Process -Id $playerId }
  }
} finally {
  try {
    Get-AppxPackage -Name $name | Remove-AppxPackage
  } finally {
    Remove-Item "Cert:\LocalMachine\TrustedPeople\$($cert.Thumbprint)" -ErrorAction SilentlyContinue
    Remove-Item "Cert:\CurrentUser\My\$($cert.Thumbprint)" -DeleteKey
    Remove-Item $dir -Recurse -Force
  }
}
