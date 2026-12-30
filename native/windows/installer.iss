#define Source "..\..\release\PixelTunes-win32-x64"
[Setup]
AppId=io.github.mxhi04.PixelTunes.Desktop
AppName=PixelTunes
AppVersion={#Version}
AppPublisher=PixelTunes
AppPublisherURL=https://github.com/Arxana04/pixeltunes
VersionInfoVersion={#Version}.0
DefaultDirName={localappdata}\Programs\PixelTunes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
MinVersion=10.0
DisableDirPage=yes
DisableProgramGroupPage=yes
WizardStyle=modern
SetupIconFile=PixelTunes.ico
UninstallDisplayIcon={app}\PixelTunes.ico
OutputDir=..\..
OutputBaseFilename=PixelTunes-Setup-x64
Compression=lzma2/fast
SolidCompression=yes
CloseApplications=yes
RestartApplications=no
#ifdef BundleWidget
Uninstallable=not UsePackage
CreateUninstallRegKey=not UsePackage
#endif

[Tasks]
Name: desktopicon; Description: "Create a desktop shortcut"; Flags: unchecked; Check: not UsePackage

[Files]
#ifdef BundleWidget
Source: "..\..\PixelTunes-windows-x64.msix"; Flags: dontcopy nocompression
#endif
Source: "{#Source}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Check: not UsePackage
Source: "PixelTunes.ico"; DestDir: "{app}"; Flags: ignoreversion; Check: not UsePackage

[Icons]
Name: "{userprograms}\PixelTunes"; Filename: "{app}\PixelTunes.exe"; IconFilename: "{app}\PixelTunes.ico"; Check: not UsePackage
Name: "{userdesktop}\PixelTunes"; Filename: "{app}\PixelTunes.exe"; IconFilename: "{app}\PixelTunes.ico"; Tasks: desktopicon; Check: not UsePackage

[Run]
Filename: "{app}\PixelTunes.exe"; Description: "Launch PixelTunes"; Flags: nowait postinstall skipifsilent; Check: not UsePackage

[Code]
function UsePackage: Boolean;
var
  Version: TWindowsVersion;
begin
  Result := False;
#ifdef BundleWidget
  GetWindowsVersionEx(Version);
  Result := (Version.ProductType = 1) and (Version.Build >= 22621);
#endif
end;

#ifdef BundleWidget
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Status: Integer;
  Shell, Cmd: String;
begin
  Result := '';
  if not UsePackage then Exit;
  if not FileExists(ExpandConstant('{tmp}\PixelTunes-windows-x64.msix')) then
    ExtractTemporaryFile('PixelTunes-windows-x64.msix');
  Shell := ExpandConstant('{sysnative}\WindowsPowerShell\v1.0\powershell.exe');
  Cmd := '-NoProfile -NonInteractive -Command "' +
    '$ErrorActionPreference = ''Stop''; ' +
    'Add-AppxPackage -Path (Join-Path $pwd ''PixelTunes-windows-x64.msix''); ' +
    '$p = Get-AppxPackage -Name ''io.github.mxhi04.PixelTunes''; ' +
    'if (!$p -or $p.Status -ne ''Ok'') { exit 1 }; ' +
    '[IO.File]::WriteAllText((Join-Path $pwd ''launch.txt''), $p.PackageFamilyName + ''!PixelTunes'')"';
  if not Exec(Shell, Cmd, ExpandConstant('{tmp}'), SW_HIDE, ewWaitUntilTerminated, Status) or (Status <> 0) then
    Result := 'Windows could not install the PixelTunes package. Close PixelTunes and retry. If the problem continues, check package trust and app installation policies.';
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  AppId: AnsiString;
  Status: Integer;
begin
  if (CurStep = ssDone) and UsePackage and not WizardSilent then
    if LoadStringFromFile(ExpandConstant('{tmp}\launch.txt'), AppId) then
      Exec(ExpandConstant('{win}\explorer.exe'), 'shell:AppsFolder\' + String(AppId), '', SW_SHOWNORMAL, ewNoWait, Status);
end;
#endif
