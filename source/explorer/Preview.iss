#ifndef PreviewPackage
  #error Pass the full path to the locally built preview MSIX using /DPreviewPackage
#endif
#ifndef OutputRoot
  #error Pass a new output folder using /DOutputRoot
#endif

; Optional, local Windows 11 preview only. Production uses a signed MSIX.
#define MenuVersion "0.9.24.2"
[Setup]
AppName=Unreal Manager – Explorer Preview
AppVersion={#MenuVersion}
VersionInfoVersion={#MenuVersion}
AppPublisher=MerryGrim
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.22000
CreateAppDir=no
Uninstallable=no
DisableProgramGroupPage=yes
DisableWelcomePage=no
DisableReadyPage=no
CloseApplications=no
RestartApplications=no
WizardStyle=modern
SetupIconFile=..\src-tauri\icons\icon.ico
OutputDir={#OutputRoot}
OutputBaseFilename=UnrealManager-Explorer-{#MenuVersion}-Preview-Setup
Compression=lzma2

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "ru"; MessagesFile: "compiler:Languages\Russian.isl"

[Messages]
en.WelcomeLabel2=This optional preview adds commands for .uproject to the Windows 11 context menu. It requires a build of Unreal Manager with the Windows 11 menu setting.%n%nWindows will install an unsigned test MSIX for all users on this PC. No certificates will be added. Continue only on a test machine where you trust this build.
ru.WelcomeLabel2=Расширение добавляет команды для .uproject в основное меню Проводника Windows 11. Нужен Unreal Manager с настройкой меню Windows 11.%n%nWindows установит неподписанный тестовый пакет MSIX для всех пользователей компьютера. Сертификаты не добавляются. Продолжайте, только если доверяете этой сборке.
en.FinishedLabel=Enable the Windows 11 menu under Settings > Projects in Unreal Manager, then right-click a .uproject file. If Windows has cached the old menu, sign out and back in. The extension can be removed separately from the manager.
ru.FinishedLabel=Включите меню Windows 11 в разделе «Настройки → Проекты» в Unreal Manager, затем нажмите правой кнопкой на .uproject. Если Windows сохранила старое меню, выйдите из учётной записи Windows и войдите снова. Расширение можно удалить отдельно от менеджера.

[CustomMessages]
en.InstallFailed=Windows could not install the Explorer package. Check the AppXDeployment-Server event log.
ru.InstallFailed=Windows не удалось установить расширение. Подробности в журнале событий AppXDeployment-Server.

[Files]
Source: "{#PreviewPackage}"; DestDir: "{tmp}"; DestName: "ExplorerMenu.msix"; Flags: dontcopy

[Code]
function InitializeSetup(): Boolean;
begin
  Result := not WizardSilent;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Command: String;
  Status: Integer;
begin
  Result := CustomMessage('InstallFailed');
  ExtractTemporaryFile('ExplorerMenu.msix');
  { The fixed relative path resolves under the private Setup extraction folder.
    Do not alter any OS policy or install any signing key. }
  Command := '-NoLogo -NoProfile -NonInteractive -Command "' +
    '$ErrorActionPreference = ''Stop''; ' +
    'Add-AppxPackage -Path ''.\ExplorerMenu.msix'' -AllowUnsigned; ' +
    '$p = Get-AppxPackage -Name ''MerryGrim.UnrealManager.Explorer''; ' +
    'if (!$p -or $p.Status -ne ''Ok'' -or $p.Version -ne ''{#MenuVersion}'') { exit 1 }"';
  if Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
          Command, ExpandConstant('{tmp}'), SW_HIDE, ewWaitUntilTerminated, Status) then
    if Status = 0 then Result := '';
end;
