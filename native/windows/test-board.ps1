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
Add-Type -AssemblyName System.Drawing,System.Windows.Forms
New-Item captures -ItemType Directory -Force | Out-Null
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class WindowShot {
 [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd, IntPtr dc, uint flags);
}
'@
function Save-Window($element,$name) {
  if (!$element) { return }
  $handle = $element.Current.NativeWindowHandle
  $r = $element.Current.BoundingRectangle
  Write-Host 'Capture' $name $element.Current.Name $handle $r
  if (!$handle -or $r.Width -lt 1 -or $r.Height -lt 1) { return }
  $b = New-Object Drawing.Bitmap([int]$r.Width,[int]$r.Height)
  $g = [Drawing.Graphics]::FromImage($b)
  $dc = $g.GetHdc()
  try { [WindowShot]::PrintWindow($handle,$dc,2) | Out-Null }
  finally { $g.ReleaseHdc($dc); $g.Dispose() }
  $b.Save("$pwd\captures\$name.png",[Drawing.Imaging.ImageFormat]::Png)
  $b.Dispose()
}
function Capture-Windows($prefix) {
  $desktop = [Windows.Automation.AutomationElement]::RootElement
  foreach ($win in $desktop.FindAll([Windows.Automation.TreeScope]::Children,[Windows.Automation.Condition]::TrueCondition)) {
    if ($win.Current.ClassName -match 'Shell_TrayWnd|TopLevelWindowForOverflowXamlIsland|NotifyIconOverflowWindow|Chrome_WidgetWin_1' -or $win.Current.Name -match 'widget') {
      Save-Window $win "$prefix-$($win.Current.NativeWindowHandle)"
    }
  }
}
function Save-Shot($name) {
  $r = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $b = New-Object Drawing.Bitmap($r.Width,$r.Height)
  $g = [Drawing.Graphics]::FromImage($b)
  try {
    $g.CopyFromScreen(0,0,0,0,$r.Size)
    $b.Save("$pwd\captures\$name.png",[Drawing.Imaging.ImageFormat]::Png)
  } finally { $g.Dispose(); $b.Dispose() }
}
function Find-Tray {
  $desktop = [Windows.Automation.AutomationElement]::RootElement
  foreach ($win in $desktop.FindAll([Windows.Automation.TreeScope]::Children,[Windows.Automation.Condition]::TrueCondition)) {
    Write-Host "Desktop" $win.Current.ClassName $win.Current.Name
    if ($win.Current.ClassName -match 'Shell_TrayWnd|TopLevelWindowForOverflowXamlIsland|NotifyIconOverflowWindow' -or $win.Current.Name -match 'overflow') {
      $win.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition) | Where-Object { $_.Current.Name -and !$_.Current.IsOffscreen }
    }
  }
}
Start-Sleep 4
Save-Shot player
try {
  $icons = Find-Tray
  $more = $icons | Where-Object { $_.Current.Name -match 'hidden icons|overflow' } | Select-Object -First 1
  if ($more) { $more.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); Start-Sleep 2 }
  $icons = Find-Tray
  foreach ($icon in $icons) {
    Write-Host 'Tray' $icon.Current.Name $icon.Current.BoundingRectangle
    if ($icon.Current.BoundingRectangle.Width -eq 40 -and $icon.Current.Name -match 'PixelTunes|No Track|Lofi|[^\x00-\x7F]') {
      $box = $icon.Current.BoundingRectangle
      [Windows.Forms.Cursor]::Position = New-Object Drawing.Point(($box.X+$box.Width/2),($box.Y+$box.Height/2))
    }
  }
  Start-Sleep 2
  Capture-Windows tray
  Save-Shot tray
} catch { Write-Warning $_; Save-Shot tray }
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
    if ($pattern -match 'Add') {
      $control = $board.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition) | Where-Object { $_.Current.Name -match $pattern -and $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Button' } | Select-Object -First 1
    }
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
      $picker = $root.FindAll([Windows.Automation.TreeScope]::Children,[Windows.Automation.Condition]::TrueCondition) | Where-Object { $_.Current.Name -match 'Add widgets|Widget ?picker|Pick widgets' } | Select-Object -First 1
      if ($picker) { $script:board = $picker; $control = Find-Control $pattern }
    }
    if ($control) { break }
    if ($attempt -eq 5 -and $pattern -match 'Add' -and $protocols -contains 'ms-widgetboard') {
      Start-Process 'ms-widgetboard:'
    }
    Start-Sleep 3
    $current = Find-Board
    if ($current) { $script:board = $current }
  }
  Save-Shot "step-$attempt"
  if (!$control) {
    $board.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition) | Where-Object { $_.Current.Name } | Select-Object -First 60 | ForEach-Object { Write-Host $_.Current.ControlType.ProgrammaticName $_.Current.Name }
    $root.FindAll([Windows.Automation.TreeScope]::Children,[Windows.Automation.Condition]::TrueCondition) | ForEach-Object { Write-Host 'Window' $_.Current.Name }
    if (Find-Control 'Reinstall Widget Platform Runtime') { throw 'Windows reports a broken Widget Platform Runtime' }
    throw "Missing Widgets control $pattern"
  }
  Capture-Windows "before-$($pattern[1])"
  Write-Host 'Target' $control.Current.Name $control.Current.ControlType.ProgrammaticName
  for ($j=0;$j -lt 5;$j++) {
    $patterns = $control.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName }
    Write-Host 'Patterns' $patterns $control.Current.Name
    if ($patterns -contains 'SelectionItemPatternIdentifiers.Pattern') {
      $control.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Select()
      break
    }
    if ($patterns -contains 'InvokePatternIdentifiers.Pattern') {
      $control.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
      break
    }
    $control = [Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($control)
  }
  Start-Sleep 4
  Capture-Windows "after-$($pattern[1])"
  Save-Shot "invoked-$attempt"
}
Get-AppxPackage *widget* | ForEach-Object { Write-Host $_.PackageFullName }
for ($wait=0;$wait -lt 25;$wait++) {
  if (Find-Control 'Weather|Start of Feed|Discover dashboard|Sign in to save') { break }
  Start-Sleep 2
}
Start-Sleep 5
function Save-Board($stage) {
  Save-Window $board "$stage-board"
  $capture = Start-Process python.exe -ArgumentList @('native/windows/capture-board.py', $board.Current.NativeWindowHandle, "captures/$stage.png") -NoNewWindow -PassThru
  if (!$capture.WaitForExit(12000)) { $capture.Kill() }
}
function Pin-Button {
  $board.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition) | Where-Object { $_.Current.Name -match '^(Add widget|Pin|Pin widget)$' -and $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Button' } | Select-Object -First 1
}
for ($tryPin=0; $tryPin -lt 3; $tryPin++) {
  try {
    if (!(Find-Control '^PixelTunes$')) { Invoke-Control '^Add widgets?\b|^Customize widgets$' }
    Invoke-Control '^PixelTunes$'
    if (!(Find-Control 'PixelTunes')) { throw 'Picker closed during selection' }
    $pin = Pin-Button
    if (!$pin) { throw 'Picker not ready' }
    if ($board.Current.Name -eq 'WidgetPicker') { Save-Window $board 'picker-dialog' }
    else { Save-Window (Find-Control '^Add widget$') 'picker-dialog' }
    Save-Board picker
    $pin = Pin-Button
    if ($pin) { break }
  } catch { Write-Warning $_ }
  Start-Process 'ms-widgets:'
  Start-Sleep 10
  $board = Find-Board
}
if (!$pin) { throw 'No pin button for PixelTunes' }
$pin.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
Start-Sleep 18
$board = Find-Board
if (!$board) { Start-Process 'ms-widgets:'; Start-Sleep 10; $board = Find-Board }
function Reveal-Card {
  $all = $board.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
  $target = $all | Where-Object { $_.Current.Name -match 'Connect Spotify|PixelTunes|Ready to Play' } | Select-Object -First 1
  if ($target) {
    Write-Host 'Card' $target.Current.Name $target.Current.BoundingRectangle
    $view = $target
    while ($view -and $view.Current.Name -ne $board.Current.Name) {
      $scrollItem = $null
      if ($view.TryGetCurrentPattern([Windows.Automation.ScrollItemPattern]::Pattern,[ref]$scrollItem)) {
        $scrollItem.ScrollIntoView()
        break
      }
      $view = [Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($view)
    }
  }
  if (!(Find-Control 'Connect Spotify')) {
    foreach ($element in $all) {
      $r = $element.Current.BoundingRectangle
      if ($r.Width -lt 180 -or $r.X -gt 120 -or $r.Height -lt 150) { continue }
      $scroll = $null
      if ($element.TryGetCurrentPattern([Windows.Automation.ScrollPattern]::Pattern,[ref]$scroll) -and $scroll.Current.VerticallyScrollable) {
        Write-Host 'Scrolling' $element.Current.Name $r
        $scroll.SetScrollPercent(-1,100)
      }
    }
  }
}
for ($attempt=0; $attempt -lt 8; $attempt++) {
  if ((Find-Control 'Connect Spotify') -or (Find-Control '^Error adding your widget')) { break }
  try { Reveal-Card } catch { Write-Warning $_ }
  Start-Sleep 4
  if ($attempt -eq 3 -and !(Find-Control 'Connect Spotify')) {
    Start-Process 'ms-widgets:'
    Start-Sleep 6
    if (!(Find-Board)) { Start-Process 'ms-widgets:'; Start-Sleep 6 }
    $newBoard = Find-Board
    if ($newBoard) { $board = $newBoard }
  }
}
Start-Sleep 2
Save-Board pinned
if (Find-Control '^Error adding your widget') {
  Get-Process *Widget*,Provider -ErrorAction SilentlyContinue | ForEach-Object { Write-Host 'Host' $_.Name $_.Id }
  Get-WinEvent -FilterHashtable @{ LogName='Application'; StartTime=(Get-Date).AddMinutes(-4); Level=2 } -ErrorAction SilentlyContinue | ForEach-Object { Write-Host $_.Message.Substring(0,[Math]::Min($_.Message.Length,300)) }
  throw 'PixelTunes pin failed'
}
if (!(Find-Control 'Connect Spotify')) { throw 'Missing live Connect Spotify action' }
Write-Host 'Verified pinned PixelTunes widget'
