; Inno Setup 6 script: the Windows installer wizard (the same kind ilastik ships on Windows).
; packaging/build.py --package fills in the three values below:  /DAppVersion=0.11  /DSourceDir=<dist\mousePY>  /DOutputDir=<release>  /DOutputName=<file name without .exe>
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
AppId=mousePY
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
SetupIconFile=..\assets\icon.ico
; the icons shown for the program (Apps list, Start menu, desktop, taskbar) come from this plain .ico file next to the program, not from mousePY.exe: Windows keeps a cache of
; the icon it once saw for an .exe path, and a stale entry (the old default icon of a build made before the mouse icon existed) survived reinstalling. A file name that was never
; used before has no stale entry. ChangesAssociations makes Setup tell Explorer at the end that icons changed, so it re-reads them.
UninstallDisplayIcon={app}\mousePY.ico
ChangesAssociations=yes
; settings, recovery copies and the data file live outside this folder (%APPDATA%\mousePY and your share), so an update or an uninstall never touches them
; AppId is the program's identity for Windows (Apps list, updates): installing a newer setup.exe over an installed mousePY is an update. The versions that were still called
; MouseHub used a different id, so Windows sees them as another program: uninstall an old MouseHub first (the new setup does not replace it).

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut"; GroupDescription: "Shortcuts:"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\assets\icon.ico"; DestDir: "{app}"; DestName: "mousePY.ico"; Flags: ignoreversion

[Icons]
; AppUserModelID = the id the program announces to Windows (APP_ID in host/app.py; host/test_startup.py checks that they are the same), so the taskbar button and these shortcuts belong together
Name: "{autoprograms}\mousePY"; Filename: "{app}\mousePY.exe"; IconFilename: "{app}\mousePY.ico"; AppUserModelID: "mousePY.App"
Name: "{autodesktop}\mousePY"; Filename: "{app}\mousePY.exe"; IconFilename: "{app}\mousePY.ico"; AppUserModelID: "mousePY.App"; Tasks: desktopicon

[Run]
Filename: "{app}\mousePY.exe"; Description: "Start mousePY"; Flags: nowait postinstall skipifsilent
