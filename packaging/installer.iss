; Inno Setup 6 script: the Windows installer wizard (the same kind ilastik ships on Windows).
; packaging/build.py --package fills in the three values below:  /DAppVersion=0.3  /DSourceDir=<dist\MouseHub>  /DOutputDir=<release>  /DOutputName=<file name without .exe>
#ifndef AppVersion
  #define AppVersion "0.0"
#endif
#ifndef SourceDir
  #define SourceDir "..\dist\MouseHub"
#endif
#ifndef OutputDir
  #define OutputDir "..\release"
#endif
#ifndef OutputName
  #define OutputName "MouseHub-setup"
#endif

[Setup]
AppId={{6B0C3F6E-5B2E-4C55-9E0A-4D6F0C7D2A11}
AppName=MouseHub
AppVersion={#AppVersion}
AppPublisher=MouseHub
AppPublisherURL=https://github.com/mjlian-um/mousePY
; per user: no administrator rights needed (lab computers), installs under %LOCALAPPDATA%\Programs; "install for all users" is offered in the wizard
DefaultDirName={autopf}\MouseHub
DefaultGroupName=MouseHub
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
UninstallDisplayIcon={app}\MouseHub.exe
; settings, recovery copies and the data file live outside this folder (%APPDATA%\MouseHub and your share), so an update or an uninstall never touches them

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut"; GroupDescription: "Shortcuts:"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\MouseHub"; Filename: "{app}\MouseHub.exe"
Name: "{autodesktop}\MouseHub"; Filename: "{app}\MouseHub.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\MouseHub.exe"; Description: "Start MouseHub"; Flags: nowait postinstall skipifsilent
