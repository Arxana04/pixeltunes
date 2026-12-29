if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Hosted VM only' }
# Microsoft requires Developer Mode to test a sideloaded widget provider.
$key = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock'
New-Item $key -Force | Out-Null
Write-Host 'Initial developer mode' (Get-ItemProperty $key).AllowDevelopmentWithoutDevLicense
New-ItemProperty $key -Name AllowDevelopmentWithoutDevLicense -PropertyType DWord -Value 1 -Force
$pkg = 'Microsoft.WidgetsPlatformRuntime'
Get-AppxPackage -AllUsers $pkg | Format-List Name,Status,InstallLocation
if (!(Get-AppxPackage $pkg)) {
  Get-AppxPackage -AllUsers $pkg | Select-Object -First 1 | ForEach-Object {
    Add-AppxPackage -Register "$($_.InstallLocation)\AppxManifest.xml" -DisableDevelopmentMode -ErrorAction Continue
  }
}
if (!(Get-AppxPackage $pkg) -and (Get-Command winget -ErrorAction SilentlyContinue)) {
  winget install --id 9N3RK8ZV2ZR8 --exact --source msstore --silent --accept-source-agreements --accept-package-agreements --disable-interactivity
}
Get-AppxPackage $pkg | Format-List Name,Status,Version

# Skip the per-user privacy wizard on this disposable CI desktop only.
$policy = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\OOBE'
New-Item $policy -Force | Out-Null
New-ItemProperty $policy -Name DisablePrivacyExperience -PropertyType DWord -Value 1 -Force | Out-Null
$session = (Get-Process -Id $PID).SessionId
Get-Process | Where-Object { $_.SessionId -eq $session -and ($_.MainWindowTitle -or $_.Name -match 'oobe|cloudexperience|explorer') } | Select Name,MainWindowTitle
Get-Process CloudExperienceHostBroker,CloudExperienceHost,UserOOBEBroker,explorer -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $session } | Stop-Process -Force
Start-Sleep 5
if (!(Get-Process explorer -ErrorAction SilentlyContinue)) { Start-Process explorer.exe }
Start-Sleep 4
exit 0
