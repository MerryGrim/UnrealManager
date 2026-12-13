#requires -Version 5.1
[CmdletBinding(DefaultParameterSetName='Signed')]
param(
    [Parameter(Mandatory)][string]$OutputDirectory,
    [switch]$ForCargo,
    [Parameter(Mandatory,ParameterSetName='Preview')][switch]$UnsignedPreview,
    [Parameter(Mandatory,ParameterSetName='Signed')][ValidatePattern('^[a-fA-F0-9]{40}$')][string]$CertificateThumbprint,
    [Parameter(ParameterSetName='Signed')][switch]$MachineStore,
    [Parameter(ParameterSetName='Signed')][ValidatePattern('^https://')][string]$TimestampUrl
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($env:OS -ne 'Windows_NT' -or $OutputDirectory -notmatch '^(?:[A-Z]:[\\/]|\\\\[^\\]+\\[^\\]+)') {
    throw 'Build on Windows with an absolute output directory.'
}

# Keep the two package identities distinct. The preview is for explicit local
# testing only. Signing uses an existing Windows certificate store entry.
[xml]$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'AppxManifest.xml') -Encoding UTF8 -Raw
$identity = $manifest.Package.Identity
$name = "UnrealManager-Explorer-$($identity.Version)-Windows-x64"
if ($UnsignedPreview) {
    $identity.Publisher = 'CN=MerryGrim, OID.2.25.311729368913984317654407730594956997722=1'
    $name += '-Preview'
} else {
    $store = if ($MachineStore) { 'LocalMachine' } else { 'CurrentUser' }
    $cert = Get-Item -LiteralPath "Cert:\$store\My\$CertificateThumbprint" -CodeSigningCert
    if (!$cert.HasPrivateKey) { throw 'A code signing certificate with a private key is required.' }
    $identity.Publisher = $cert.Subject
}

if ($ForCargo) { $name = 'explorer-menu' }
$msix = Join-Path $OutputDirectory "$name.msix"
$stage = Join-Path $OutputDirectory 'Package'
$assets = Join-Path $stage 'Assets'
if ((Test-Path -LiteralPath $stage) -or (Test-Path -LiteralPath $msix)) {
    throw 'Select a clean output directory to preserve previous packages.'
}
if ($env:VSCMD_ARG_TGT_ARCH -notin @('x64','amd64') -or !(Get-Command cl.exe -ErrorAction SilentlyContinue)) {
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    $vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    if (!$vs) { throw 'Install the Visual Studio C++ x64 toolset and Windows SDK.' }
    & (Join-Path $vs 'Common7\Tools\Launch-VsDevShell.ps1') -Arch amd64 -HostArch amd64 -SkipAutomaticLocation -NoLogo | Out-Null
}
$cl = (Get-Command cl.exe -CommandType Application).Source
$makeappx = (Get-Command makeappx.exe -CommandType Application).Source
if (!$UnsignedPreview) { $signtool = (Get-Command signtool.exe -CommandType Application).Source }

New-Item -ItemType Directory -Path $assets -Force | Out-Null
$manifest.Save((Join-Path $stage 'AppxManifest.xml'))
foreach ($logo in 'Square44x44Logo.png','Square150x150Logo.png','StoreLogo.png') {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot "../src-tauri/icons/$logo") -Destination $assets
}
$compile = '/nologo','/std:c++17','/utf-8','/EHsc','/MT','/O2','/guard:cf','/DUNICODE','/D_UNICODE','/DNOMINMAX'
$link = '/INCREMENTAL:NO','/DYNAMICBASE','/NXCOMPAT','/HIGHENTROPYVA','/GUARD:CF'
$libraries = 'shell32.lib','ole32.lib','advapi32.lib','shlwapi.lib','user32.lib','uuid.lib','version.lib','runtimeobject.lib','propsys.lib'
Push-Location -LiteralPath $OutputDirectory
try {
    & $cl @compile /LD (Join-Path $PSScriptRoot 'Menu.cpp') /link @link /OUT:Package\Menu.dll /IMPLIB:Menu.lib @libraries
    if ($LASTEXITCODE) { throw 'Explorer DLL build failed.' }
    & $cl @compile (Join-Path $PSScriptRoot 'Launcher.cpp') /link @link /SUBSYSTEM:WINDOWS /OUT:Package\Launcher.exe user32.lib
    if ($LASTEXITCODE) { throw 'Launcher build failed.' }
    & $makeappx pack /d $stage /p $msix /h SHA256 /no
    if ($LASTEXITCODE) { throw 'MSIX packaging failed.' }
    if (!$UnsignedPreview) {
        $sign = @('sign','/fd','SHA256','/sha1',$CertificateThumbprint)
        if ($MachineStore) { $sign += '/sm' }
        if ($TimestampUrl) { $sign += '/tr',$TimestampUrl,'/td','SHA256' }
        & $signtool @sign $msix
        if ($LASTEXITCODE) { throw 'MSIX signing failed.' }
        & $signtool verify /pa $msix
        if ($LASTEXITCODE) { throw 'MSIX signature verification failed.' }
    }
    if ($ForCargo) {
        # Emit the exact identity used to create the package, including the signing subject.
        [IO.File]::WriteAllLines((Join-Path $OutputDirectory 'identity.txt'), [string[]]@($identity.Version, $identity.Publisher))
    } else {
        Get-FileHash -LiteralPath $msix -Algorithm SHA256
    }
} finally {
    Pop-Location
}
