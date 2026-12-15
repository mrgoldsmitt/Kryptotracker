; Inno Setup 6 Script for Kryptotracker (Windows 10 / 11)

#define MyAppName "Kryptotracker"
#define MyAppVersion "2.1.2"
#define MyAppPublisher "mrgoldsmitt"
#define MyAppURL "https://github.com/mrgoldsmitt/Kryptotracker"
#define MyAppExeName "Kryptotracker.exe"

[Setup]
AppId={{9C2E84A1-4F7D-4B28-9E12-7A3B5D9E41C0}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}
DefaultDirName={autopf}\{#MyAppName}
DisableProgramGroupPage=yes
DefaultGroupName={#MyAppName}
OutputDir=installer_output
OutputBaseFilename=Kryptotracker_Setup_v{#MyAppVersion}
SetupIconFile=assets\kryptotracker_icon.ico
LicenseFile=LICENSE
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
UninstallDisplayIcon={app}\assets\kryptotracker_icon.ico

[Languages]
Name: "german"; MessagesFile: "compiler:Languages\German.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked
Name: "autostart"; Description: "Kryptotracker LAN-Server beim Start von Windows automatisch im Hintergrund ausführen"; GroupDescription: "Autostart:"; Flags: unchecked

[Files]
Source: "dist_windows\Kryptotracker\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "data,data\*,logs,logs\*"
Source: "assets\kryptotracker_icon.ico"; DestDir: "{app}\assets"; Flags: ignoreversion
Source: "LICENSE"; DestDir: "{app}"; Flags: ignoreversion
Source: "CHANGELOG.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "Freigabe_Firewall.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "Start_Hintergrunddienst.vbs"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\assets\kryptotracker_icon.ico"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\assets\kryptotracker_icon.ico"; Tasks: desktopicon
Name: "{autoprograms}\Kryptotracker Firewall Freigeben"; Filename: "{app}\Freigabe_Firewall.bat"
Name: "{autoprograms}\Kryptotracker Hintergrunddienst starten"; Filename: "{app}\Start_Hintergrunddienst.vbs"

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "{#MyAppName}"; ValueData: """{app}\{#MyAppExeName}"" --headless"; Flags: uninsdeletevalue; Tasks: autostart

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{app}\__pycache__"
