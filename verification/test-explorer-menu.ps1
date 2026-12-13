#requires -Version 7.0
# Use only with a locally built package. No installation or COM registration.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$PackagePath,
    [Parameter(Mandatory)][string]$WorkingDirectory
)
$ErrorActionPreference = 'Stop'
$package = (Resolve-Path -LiteralPath $PackagePath).ProviderPath
if (-not $IsWindows -or ![IO.Path]::IsPathFullyQualified($WorkingDirectory) -or
    (Test-Path -LiteralPath $WorkingDirectory)) {
    throw 'Choose a fresh absolute path for this Windows verification run.'
}
$run = (New-Item -ItemType Directory -Path $WorkingDirectory).FullName
$env:TEMP = $env:TMP = $env:TMPDIR = $run
if ($env:VSCMD_ARG_TGT_ARCH -notin @('x64','amd64')) {
    $vswhere = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft Visual Studio\Installer\vswhere.exe'
    $vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    if (!$vs) { throw 'Install the Visual Studio C++ x64 toolset and Windows SDK.' }
    & (Join-Path $vs 'Common7\Tools\Launch-VsDevShell.ps1') -Arch amd64 -HostArch amd64 -SkipAutomaticLocation -NoLogo | Out-Null
}
Push-Location -LiteralPath $run
try {
    & makeappx.exe unpack /p $package /d unpacked *> unpack.log
    if ($LASTEXITCODE) { throw 'Cannot unpack MSIX.' }
    [xml]$manifest = Get-Content -LiteralPath 'unpacked/AppxManifest.xml' -Raw
    $classes = $manifest.SelectNodes("//*[local-name()='SurrogateServer']/*[local-name()='Class']")
    $types = $manifest.SelectNodes("//*[local-name()='FileExplorerContextMenus']/*[local-name()='ItemType']")
    $verbs = $manifest.SelectNodes("//*[local-name()='ItemType']/*[local-name()='Verb']")
    if ($types.Count -ne 1 -or $types[0].Type -cne '.uproject' -or
        $verbs.Count -ne 3 -or $classes.Count -ne 3 -or
        $manifest.Package.Identity.ProcessorArchitecture -ne 'x64') { throw 'Unexpected Explorer registration.' }
    $names = 'switchversion','run','rungenproj'
    for ($i=0; $i -lt 3; $i++) {
        $clsid = '49035788-C513-498F-8E92-A92A220D465' + ($i+1)
        if (@($verbs | Where-Object { $_.Id -eq $names[$i] -and $_.Clsid -eq $clsid }).Count -ne 1 -or
            @($classes | Where-Object { $_.Id -eq $clsid -and $_.Path -eq 'Menu.dll' -and $_.ThreadingModel -eq 'STA' }).Count -ne 1) {
            throw "Invalid registered command $($names[$i])"
        }
    }
    $libs = 'shell32.lib','ole32.lib','advapi32.lib','shlwapi.lib','user32.lib','uuid.lib','version.lib','runtimeobject.lib','propsys.lib'
    & cl.exe /nologo /std:c++17 /EHsc /utf-8 /MT /O2 /DUNICODE /D_UNICODE /DNOMINMAX (Join-Path $PSScriptRoot 'explorer-menu-probe.cpp') /link /OUT:probe.exe /SUBSYSTEM:WINDOWS /ENTRY:wmainCRTStartup @libs *> compile.log
    if ($LASTEXITCODE) { throw 'Probe build failed.' }
    # The same binary stands in for the manager. Neither process creates a console window.
    $probe = @{
        FilePath = Join-Path $run 'probe.exe'
        ArgumentList = '"' + (Join-Path $run 'unpacked\Menu.dll') + '"'
        WorkingDirectory = $run
        WindowStyle = 'Hidden'
        RedirectStandardOutput = Join-Path $run 'probe.log'
        RedirectStandardError = Join-Path $run 'probe.err'
    }
    $result = Start-Process @probe -Wait -PassThru
    Get-Content -LiteralPath 'probe.log','probe.err'
    if ($result.ExitCode -ne 0) { throw "Explorer test failed ($($result.ExitCode))." }
    [PSCustomObject]@{
        Package=(Split-Path $package -Leaf)
        SHA256=(Get-FileHash -LiteralPath $package).Hash
        Version=$manifest.Package.Identity.Version
        FileType=$types[0].Type
        Commands=$names
        NativeProbePassed=$true
        PackageInstalled=$false
        RealExplorerMenuTested=$false
    } | ConvertTo-Json | Set-Content -LiteralPath 'report.json' -Encoding utf8
} finally { Pop-Location }
