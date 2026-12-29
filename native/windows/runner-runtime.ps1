if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Hosted VM only' }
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
exit 0
