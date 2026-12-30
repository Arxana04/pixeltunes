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

[Tasks]
Name: desktopicon; Description: "Create a desktop shortcut"; Flags: unchecked

[Files]
Source: "{#Source}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "PixelTunes.ico"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{userprograms}\PixelTunes"; Filename: "{app}\PixelTunes.exe"; IconFilename: "{app}\PixelTunes.ico"
Name: "{userdesktop}\PixelTunes"; Filename: "{app}\PixelTunes.exe"; IconFilename: "{app}\PixelTunes.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\PixelTunes.exe"; Description: "Launch PixelTunes"; Flags: nowait postinstall skipifsilent
