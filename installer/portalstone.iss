; The setup wizard. Per user: no administrator rights, no Node.js or serv to install first.
; Built by scripts/build-installer.mjs, which passes AppVersion, Stage and OutputDir.
;
; Silent install, for testing: PortalStone-Setup.exe /VERYSILENT /WOW="D:\World of Warcraft"

#define AppName "PortalStone"
#define LegacyService "portalstone"

[Setup]
AppId={{7B0B6B0E-3E55-4C0E-9B57-4D6B1E0C9A41}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher=TillmanBuildsTech
AppPublisherURL=https://github.com/TillmanBuildsTech/PortalStone
DefaultDirName={localappdata}\Programs\PortalStone
DisableProgramGroupPage=yes
DisableWelcomePage=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputDir}
OutputBaseFilename=PortalStone-Setup-{#AppVersion}
UninstallDisplayIcon={app}\PortalStone.exe
SetupIconFile=..\assets\brand\icons\portalstone.ico
; Drawn by assets/brand/icons/generate.py; Setup picks the size that fits the screen's scaling.
WizardImageFile=wizard-164.bmp,wizard-410.bmp
WizardSmallImageFile=wizard-small-58.bmp,wizard-small-147.bmp
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
; The launcher is stopped in PrepareToInstall; Windows' own "close applications" page is not needed.
CloseApplications=no

[Tasks]
Name: autostart; Description: "Start PortalStone when I sign in to Windows (recommended)"
Name: desktopicon; Description: "Put a PortalStone shortcut on my desktop"

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
; Both open the dashboard in the browser, starting PortalStone first if it is not running.
; The icon is the one built into PortalStone.exe (scripts/build-installer.mjs).
Name: "{autoprograms}\PortalStone"; Filename: "{app}\PortalStone.exe"; Parameters: "--open"; IconFilename: "{app}\PortalStone.exe"; Comment: "Open the PortalStone dashboard"
Name: "{autodesktop}\PortalStone"; Filename: "{app}\PortalStone.exe"; Parameters: "--open"; IconFilename: "{app}\PortalStone.exe"; Comment: "Open the PortalStone dashboard"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "PortalStone"; ValueData: """{app}\PortalStone.exe"""; Flags: uninsdeletevalue; Tasks: autostart

[Run]
Filename: "{app}\PortalStone.exe"; Parameters: "--open"; Description: "Open PortalStone now"; Flags: postinstall nowait skipifsilent

[UninstallRun]
Filename: "{app}\PortalStone.exe"; Parameters: "--stop"; Flags: runhidden waituntilterminated; RunOnceId: "StopPortalStone"

[UninstallDelete]
; Written after install, or by updates. The database lives elsewhere and is deliberately kept.
Type: files; Name: "{app}\install.json"
Type: filesandordirs; Name: "{app}\assets"
Type: dirifempty; Name: "{app}"

[Code]
var
  WowPage: TInputDirWizardPage;

// A game folder holds flavor folders such as _retail_ or _forever_.
function IsWowFolder(Dir: String): Boolean;
var
  Found: TFindRec;
begin
  Result := False;
  if (Dir = '') or not FindFirst(AddBackslash(Dir) + '_*_', Found) then
    exit;
  try
    repeat
      if Found.Attributes and FILE_ATTRIBUTE_DIRECTORY <> 0 then
        Result := True;
    until Result or not FindNext(Found);
  finally
    FindClose(Found);
  end;
end;

function FindWow: String;
var
  Drive, I: Integer;
  Path: String;
  Hints: array[0..5] of String;
begin
  // Blizzard records the path of one flavor folder; the game folder is its parent.
  if RegQueryStringValue(HKLM32, 'SOFTWARE\Blizzard Entertainment\World of Warcraft', 'InstallPath', Path) then
  begin
    Path := ExtractFileDir(RemoveBackslashUnlessRoot(Path));
    if IsWowFolder(Path) then
    begin
      Result := Path;
      exit;
    end;
  end;
  Hints[0] := 'Blizzard\World of Warcraft';
  Hints[1] := 'World of Warcraft';
  Hints[2] := 'Games\World of Warcraft';
  Hints[3] := 'Program Files\World of Warcraft';
  Hints[4] := 'Program Files (x86)\World of Warcraft';
  Hints[5] := 'XboxGames\World of Warcraft';
  for Drive := Ord('C') to Ord('Z') do
    for I := 0 to 5 do
    begin
      Path := Chr(Drive) + ':\' + Hints[I];
      if IsWowFolder(Path) then
      begin
        Result := Path;
        exit;
      end;
    end;
  Result := '';
end;

procedure InitializeWizard;
begin
  WowPage := CreateInputDirPage(wpSelectDir,
    'World of Warcraft folder', 'Where is the game installed?',
    'PortalStone reads your combat logs from this folder and never writes to it.',
    False, '');
  WowPage.Add('');
  WowPage.Values[0] := ExpandConstant('{param:WOW|}');
  if WowPage.Values[0] = '' then
    WowPage.Values[0] := FindWow;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if (CurPageID = WowPage.ID) and not IsWowFolder(WowPage.Values[0]) then
  begin
    SuppressibleMsgBox('That does not look like a World of Warcraft folder. Choose the folder that contains ' +
      '_retail_, _forever_ or similar.', mbError, MB_OK, IDOK);
    Result := False;
  end;
end;

function ServiceExists: Boolean;
var
  Code: Integer;
begin
  // 1060: no such service.
  Result := Exec(ExpandConstant('{sys}\sc.exe'), 'query {#LegacyService}', '', SW_HIDE, ewWaitUntilTerminated, Code)
    and (Code <> 1060);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code, I: Integer;
  Launcher: String;
begin
  Result := '';
  Launcher := ExpandConstant('{app}\PortalStone.exe');
  if FileExists(Launcher) then
    if not Exec(Launcher, '--stop', '', SW_HIDE, ewWaitUntilTerminated, Code) or (Code <> 0) then
    begin
      Result := 'PortalStone is still running. Restart your computer, then run setup again.';
      exit;
    end;

  // Earlier versions could be installed as a Windows service, which would keep the port.
  if ServiceExists then
  begin
    SuppressibleMsgBox('An older PortalStone service is installed. Setup will remove it; Windows will ask for ' +
      'permission. Your history is kept.', mbInformation, MB_OK, IDOK);
    ShellExec('runas', ExpandConstant('{cmd}'), '/c sc stop {#LegacyService} & timeout /t 5 /nobreak & sc delete {#LegacyService}',
      '', SW_HIDE, ewWaitUntilTerminated, Code);
    for I := 1 to 20 do
    begin
      if not ServiceExists then
        exit;
      Sleep(500);
    end;
    Result := 'The old PortalStone service could not be removed. Run setup again and allow the permission request.';
  end;
end;

function Json(Value: String): String;
begin
  StringChangeEx(Value, '\', '\\', True);
  Result := '"' + Value + '"';
end;

// How the app knows it is installed (which enables "Update & restart"), and what the launcher runs.
procedure CurStepChanged(CurStep: TSetupStep);
var
  Data: String;
  Lines: TArrayOfString;
begin
  if CurStep <> ssPostInstall then
    exit;
  Data := ExpandConstant('{localappdata}\PortalStone');
  ForceDirectories(Data);
  SetArrayLength(Lines, 1);
  Lines[0] := '{"name":"{#LegacyService}","target":' + Json(ExpandConstant('{app}')) +
    ',"port":48120,"db":' + Json(Data + '\portalstone.db') +
    ',"data":' + Json(Data) +
    ',"wow":' + Json(RemoveBackslashUnlessRoot(WowPage.Values[0])) + '}';
  if not SaveStringsToUTF8File(ExpandConstant('{app}\install.json'), Lines, False) then
    RaiseException('Could not write install.json');
end;
