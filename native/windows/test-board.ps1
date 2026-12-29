if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Hosted test only' }
Get-CimInstance Win32_OperatingSystem | Select Caption,BuildNumber
Write-Host "Interactive $([Environment]::UserInteractive) session $((Get-Process -Id $PID).SessionId)"
Get-Process explorer,Widgets -ErrorAction SilentlyContinue | Select Name,SessionId
$pack = Get-AppxPackage MicrosoftWindows.Client.WebExperience
Write-Host "Web Experience Pack $($pack.PackageFullName)"
if (!$pack -or ![Environment]::UserInteractive) { throw 'Widgets board unavailable' }
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type 'using System.Runtime.InteropServices; public class Input { [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, uint extra); }'
Get-ItemProperty 'HKLM:\SOFTWARE\Policies\Microsoft\Dsh' -ErrorAction SilentlyContinue
Get-Process *widget* -ErrorAction SilentlyContinue | Select Name,SessionId
[Input]::keybd_event(91,91,1,0)
[Input]::keybd_event(87,17,0,0)
[Input]::keybd_event(87,17,2,0)
[Input]::keybd_event(91,91,3,0)
Start-Sleep 8
$root = [Windows.Automation.AutomationElement]::RootElement
$windows = $root.FindAll([Windows.Automation.TreeScope]::Children,[Windows.Automation.Condition]::TrueCondition)
$titles = $windows | ForEach-Object { $_.Current.Name }
Write-Host "Shell windows $titles"
Get-AppxPackage *widget* | ForEach-Object { Write-Host $_.PackageFullName }
function Find-Board {
  $root.FindAll([Windows.Automation.TreeScope]::Children,[Windows.Automation.Condition]::TrueCondition) |
    Where-Object { $_.Current.Name -match '^Windows Widgets$|^Widgets$' -and !$_.Current.IsOffscreen } |
    Select-Object -First 1
}
$board = Find-Board
if (!$board) {
  $xml = Get-AppxPackageManifest $pack.PackageFullName
  $protocols = $xml.SelectNodes("//*[local-name()='Protocol']") | ForEach-Object { $_.Name }
  foreach ($scheme in @('ms-widgets','ms-widgetboard','ms-widgets')) {
    if ($protocols -notcontains $scheme) { continue }
    Start-Process ($scheme + ':')
    for ($i=0; $i -lt 10; $i++) {
      Start-Sleep 3
      $board = Find-Board
      if ($board) { break }
    }
    if ($board) { break }
  }
}
if (!$board) { throw 'Widgets board unavailable on this Windows 11 host' }
function Find-Control($pattern) {
  $board.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition) |
    Where-Object { !$_.Current.IsOffscreen -and $_.Current.Name -match $pattern } |
    Select-Object -First 1
}
function Invoke-Control($pattern) {
  for ($attempt=0; $attempt -lt 10; $attempt++) {
    $control = Find-Control $pattern
    if ($pattern -match 'Add' -and (Find-Control 'Reinstall Widget Platform Runtime')) {
      $repair = Find-Control '^Reinstall$'
      if ($repair -and !$repaired) {
        Write-Host 'Requesting Widgets runtime repair on disposable hosted VM'
        $repair.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
        $repaired = $true
        Start-Sleep 30
        Get-AppxPackage *widget* | ForEach-Object { Write-Host $_.PackageFullName }
        $script:board = Find-Board
        if (!$board) {
          Start-Process 'ms-widgets:'
          for ($i=0; $i -lt 15; $i++) {
            Start-Sleep 3
            $script:board = Find-Board
            if ($board) { break }
          }
        }
        if (!$board) { throw 'Widgets board closed after repair' }
        continue
      }
    }
    if ($pattern -match 'PixelTunes') {
      $picker = $root.FindAll([Windows.Automation.TreeScope]::Children,[Windows.Automation.Condition]::TrueCondition) | Where-Object { $_.Current.Name -match 'Add widgets|Widget picker|Pick widgets' } | Select-Object -First 1
      if ($picker) { $script:board = $picker; $control = Find-Control $pattern }
    }
    if ($control) { break }
    if ($attempt -eq 3 -and $pattern -match 'Add' -and $protocols -contains 'ms-widgetboard') {
      Start-Process 'ms-widgetboard:'
    }
    Start-Sleep 3
    $current = Find-Board
    if ($current) { $script:board = $current }
  }
  if (!$control) {
    $board.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition) | Where-Object { $_.Current.Name } | Select-Object -First 60 | ForEach-Object { Write-Host $_.Current.ControlType.ProgrammaticName $_.Current.Name }
    $root.FindAll([Windows.Automation.TreeScope]::Children,[Windows.Automation.Condition]::TrueCondition) | ForEach-Object { Write-Host 'Window' $_.Current.Name }
    if (Find-Control 'Reinstall Widget Platform Runtime') { throw 'Windows reports a broken Widget Platform Runtime' }
    throw "Missing Widgets control $pattern"
  }
  $control.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
  Start-Sleep 4
}
Get-AppxPackage *widget* | ForEach-Object { Write-Host $_.PackageFullName }
Invoke-Control '^Add widgets?\b|^Customize widgets$'
Invoke-Control '^PixelTunes'
if (!(Find-Control 'Connect Spotify')) { throw 'PixelTunes card did not render in the widget picker' }
Write-Host 'PixelTunes widget discovered with Connect Spotify control'
