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
  Add-AppxPackage -Path $file
  $installed = Get-AppxPackage -Name $name
  if (!$installed -or $installed.Status -ne 'Ok') { throw 'Package registration failed' }
  $manifest = Get-AppxPackageManifest -Package $installed.PackageFullName
  $provider = $manifest.SelectSingleNode("//*[local-name()='AppExtension' and @Name='com.microsoft.windows.widgets']")
  if (!$provider -or !$provider.SelectSingleNode(".//*[local-name()='Definition' and @Id='PixelTunesNowPlaying']")) { throw 'Missing widget registration' }
  Write-Host "Installed $($installed.PackageFullName) and verified widget declaration"
  $clsid = [guid]'fce61991-7a62-45da-9971-19b212a52eb3'
  $instance = [Activator]::CreateInstance([type]::GetTypeFromCLSID($clsid))
  if (!$instance) { throw 'Widget provider COM activation failed' }
  Write-Host 'Activated packaged PixelTunes COM provider'
  [Runtime.InteropServices.Marshal]::ReleaseComObject($instance) | Out-Null
} finally {
  try {
    Get-AppxPackage -Name $name | Remove-AppxPackage
  } finally {
    Remove-Item "Cert:\LocalMachine\TrustedPeople\$($cert.Thumbprint)" -ErrorAction SilentlyContinue
    Remove-Item "Cert:\CurrentUser\My\$($cert.Thumbprint)" -DeleteKey
    Remove-Item $dir -Recurse -Force
  }
}
