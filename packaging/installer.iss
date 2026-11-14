; Inno Setup 6 script: the Windows installer wizard (the same kind ilastik ships on Windows).
; packaging/build.py --package fills in the three values below:  /DAppVersion=0.3  /DSourceDir=<dist\mousePY>  /DOutputDir=<release>  /DOutputName=<file name without .exe>
#ifndef AppVersion
  #define AppVersion "0.0"
#endif
#ifndef SourceDir
  #define SourceDir "..\dist\mousePY"
#endif
#ifndef OutputDir
  #define OutputDir "..\release"
#endif
#ifndef OutputName
  #define OutputName "mousePY-setup"
#endif

[Setup]
AppId={{6B0C3F6E-5B2E-4C55-9E0A-4D6F0C7D2A11}
AppName=mousePY
AppVersion={#AppVersion}
AppPublisher=mousePY
AppPublisherURL=https://github.com/mjlian-um/mousePY
; per user: no administrator rights needed (lab computers), installs under %LOCALAPPDATA%\Programs; "install for all users" is offered in the wizard
DefaultDirName={autopf}\mousePY
DefaultGroupName=mousePY
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
DisableProgramGroupPage=yes
OutputDir={#OutputDir}
OutputBaseFilename={#OutputName}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\mousePY.exe
; settings, recovery copies and the data file live outside this folder (%APPDATA%\MouseHub - the old name is kept on purpose - and your share), so an update or an uninstall never touches them
; AppId stays the same as in the versions called MouseHub, so installing this one over an old one is an update (same folder), not a second program

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut"; GroupDescription: "Shortcuts:"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[InstallDelete]
; the app used to be called MouseHub: clear what the old version put down, so an update does not leave a dead second program and shortcuts behind
Type: files; Name: "{app}\MouseHub.exe"
Type: files; Name: "{autoprograms}\MouseHub.lnk"
Type: files; Name: "{autodesktop}\MouseHub.lnk"

[Icons]
Name: "{autoprograms}\mousePY"; Filename: "{app}\mousePY.exe"
Name: "{autodesktop}\mousePY"; Filename: "{app}\mousePY.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\mousePY.exe"; Description: "Start mousePY"; Flags: nowait postinstall skipifsilent
