# Unreal Manager

An independent, lightweight Unreal Engine manager for **Windows x64**.
Manage engines, projects, Fab assets, Vault content and plugins in one desktop
application, without a game storefront.

**Version 0.9.30.** Update from 0.9.13 through 0.9.29 under **Settings → App updates**.
See the [0.9.30 change notes](source/CHANGELOG.md).

**Upgrading from 0.9.12 or older:** install 0.9.13 manually once with Setup or
the portable ZIP, preserving your existing profile. This release establishes a
new update-signing identity. The signed 0.9.14 release uses that identity.

[Website & screenshots](https://merrygrim.github.io/UnrealManager/) ·
[Build instructions](source/README.md) · [Verification](verification/README.md) ·
[MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)

Website languages: [Русский](https://merrygrim.github.io/UnrealManager/?lang=ru),
[English](https://merrygrim.github.io/UnrealManager/?lang=en),
[Deutsch](https://merrygrim.github.io/UnrealManager/?lang=de),
[Italiano](https://merrygrim.github.io/UnrealManager/?lang=it),
[Español](https://merrygrim.github.io/UnrealManager/?lang=es),
[Français](https://merrygrim.github.io/UnrealManager/?lang=fr),
[简体中文](https://merrygrim.github.io/UnrealManager/?lang=zh),
[日本語](https://merrygrim.github.io/UnrealManager/?lang=ja),
[한국어](https://merrygrim.github.io/UnrealManager/?lang=ko).

![Unreal Manager interface with demonstration data](docs/assets/screenshots/engines.webp)

## Features

- Open the main window centered on startup; restoring it from the tray keeps its current position.

- Use one integrated header for navigation, account, theme and window controls,
  keeping the existing native minimize/maximize/close and Ask/Tray/Exit policy.
- Choose a persistent light or dark app theme from the header or Interface settings.
- Discover installed Unreal Engine versions in bounded searches on fixed local
  disks, including engines left after reinstalling Windows. Add another installed
  engine by choosing its folder, without an Epic session. Discover local
  `.uproject` files separately.
- Configure and remember project scan folders, then refresh them and their
  subfolders with progress and Stop. Discovered paths are retained without a
  watcher; completion uses a short notification, and removing a scan folder does
  not delete project files.
- Enable the experimental Windows 11 context menu under **Settings → Projects**.
  The manager includes the extension. Its unsigned package requires administrator
  approval on first use and installs for all users. Each user can show or hide
  the commands independently of the default app for `.uproject` files.
- Open a project directly with the editor named by its `EngineAssociation`.
  The optional Windows file association works while Unreal Manager is closed.
  Explorer and project cards support game mode, Visual Studio project file
  generation and an explicit engine switch. Choosing a missing version's
  replacement for one launch leaves the descriptor unchanged.
- Record projects successfully created through the app in any folder, without
  a background watcher. A list-update failure is reported without deleting the project.
- Sign in through Epic's website and browse Fab and older UE Marketplace purchases in separate library tabs.
- Open the key-redemption wizard from the account menu and choose one key, a
  TXT batch or the official Epic page. The wizard stays inside the existing app
  WebView; its header and actions remain visible while results scroll.
  Single-key entry uses a true one-line field and rejects pasted or dropped lists.
- Enter product keys in the app or import a TXT batch, preview products and the
  Epic account, then explicitly confirm redemption. The result list has exactly
  three columns: key suffix, product title, and status with a reason. Keys are
  processed sequentially with a two-second pause; Stop waits for the current
  key, and unknown results are never retried automatically. Already-used keys and
  products already in the account do not stop the remaining checks; only ready
  rows are activated. A separate official
  Epic window remains available without copying keys into it.
- Explicitly export already-used keys and keys for products already owned to a
  local TXT you choose, with full keys, product names and separate reasons.
  Owning a product does not prove that the key was used. Export does not add keys
  to application settings or history.
- Install, verify, modify or remove engines with component selection. While an
  engine downloads, you can queue another installation or update and follow each
  job in Downloads.
- Hide the engine file check and reopen it from **Engines** to see progress or
  results. You can reopen the dialog even while the check is being prepared.
- Confirming permanent removal starts deleting the engine folder immediately,
  including read-only files, plugins and any projects inside. If Windows blocks
  a file, close the program using it and retry the remaining items. The manager
  keeps the installation registered until the folder is gone.
- Reuse an existing folder for the exact available build: verify selected files
  by SHA-1 and download missing components, even without old Epic/UM metadata.
  Unknown files remain in place and conflicting content blocks replacement.
- Browse separate stable and preview engine groups. The Windows catalogue keeps
  UE 4.0–4.27 and 5.0–5.8 hotfixes, UE 5.9 and later hotfixes on confirmed
  release branches in **Stable releases**.
  Earlier UE 5.9 preview builds appear in **Preview versions**. Unresolved
  entries show **Channel unconfirmed**.
- Recheck prerequisite receipts after a Windows reinstall, including when
  portable settings were copied from the previous system.
- Check access rights before fresh engine installs, updates and resumes.
  Each pass reuses successful directory checks for sibling files and
  checks locks and removal rights for each file being replaced. A
  temporary headless UAC helper handles only the mandatory Epic registration
  record when needed; the application and Epic session remain in the original
  user profile. Canceling keeps the saved task. Protected engine folders require
  a writable location or corrected permissions; read-only and sharing errors
  are reported separately.
- The explicit engine-registration check can request a temporary UAC broker for
  Epic's shared `LauncherInstalled.dat` only. The app keeps its normal user profile;
  engine files and folder permissions remain unchanged.
- Faster installed-file checks with bounded, storage-aware reading and visible
  fractional progress, files per second, read bytes and the current file.
- Bounded old/new file checks while applying updates, with progress inside the
  current file and responsive pause checkpoints. Replacements retain content
  verification and recovery journals.
- Manage local Vault storage and connect an existing Epic VaultCache.
- Sort the library locally by name in either direction, asset type, UE version
  newest/oldest, or downloaded/not downloaded first. Choose page size at the bottom.
- Download and install assets, projects and plugins; inspect update conflicts.
- See one card per Vault plugin in **Updates**, with builds grouped by UE
  version. If Fab offers a Windows build for UE 5.9, for example, you can
  install it alongside the UE 5.8 copy. Right-click the plugin tile in
  **Plugins** for download and install shortcuts.
- Classify owned Unreal Engine content from Fab metadata and Epic package
  descriptions before downloading,
  including complete projects outside the local Vault and catalogue plugins.
  Verified results are cached; new, changed or expired records are checked during
  synchronization, with visible progress. Refresh the library to retry unresolved types.
  This stage reads metadata and package descriptions; asset files and chunks
  are not downloaded.
- Recognize complete projects from the selected package manifest, reuse matching
  Vault downloads and create them in an explicitly chosen new folder. A corrected
  project type clears an earlier existing-project destination before copying.
- Pause downloads, resume through HTTP Range, and restore saved tasks after restart.
  Continuing a saved task is initiated by the user.
- Queue Fab downloads and updates from Updates, Library or Plugins while another
  transfer runs. Vault downloads run one at a time. Reorder waiting items
  by dragging or using the keyboard controls. Restored queues wait for an explicit
  start; project copying remains a separate action.
- Download history, tray behavior, speed and storage settings, and nine interface
  languages: Russian, English, German, Italian, Spanish, French, Simplified Chinese,
  Japanese and Korean.
- Settings grouped into Interface, Downloads, Storage, Projects and App updates.
- Suppress default context menus on blank app areas while keeping editable-field
  actions and custom application menus available.

Real-account checks covered Fab downloads, pause/restart/resume, queued downloads,
priority ordering, project copying, engine installation and Editor launch, and
removal of the test installation. These checks cover specific builds and a tested
Windows environment; clean-Windows setup and every Epic/Fab scenario remain
outside that acceptance scope. Website screenshots use fictional demonstration data.
Acceptance of the new batch-redemption workflow is recorded separately from those
earlier account and transfer checks.

For 0.9.13, 395 Rust tests passed, with 0 failures and 6 ignored tests. Engine UI
and translation checks used synthetic native responses. The Windows x64 release,
installer and portable package were built and their files checked; the app and
Setup were not launched. No new real Epic transfer, user-engine modification or
prerequisite execution was verified in this release check. See
[existing-engine behavior and limits](source/ENGINE-DISCOVERY.md).

## App updates

GitHub application updates support installed and portable editions. In
**Settings → App updates**, choose the stable or beta channel, check manually
or enable automatic checks. With automatic checks enabled, the app checks
for a new release at every launch and once a day while it stays open.
The update dialog shows the release notes and lets you update now or defer
until the next launch. The app verifies the download before restarting.
**Clear downloaded packages** removes staged app updates and reports the space freed. A pending update can be downloaded again.
No update service or permanent helper is installed.
Version 0.9.13 is a manual upgrade: it publishes no automatic-update manifest or
payload, so an older updater skips it. Subsequent signed updates use the new
identity embedded in 0.9.13.
See [updater and release details](source/UPDATES.md).

Version 0.9.13 retains conflict blocking. Optional overwrite/replacement with
explicit confirmation and a backup is planned for a later update.

## Lightweight rendering

Unreal Manager defaults to software rendering. It sets
`--disable-gpu --disable-gpu-compositing` before creating any WebView2 windows,
including Epic sign-in and key redemption.

In **Settings → Interface**, you can enable WebView2 hardware acceleration.
Fully quit the app and reopen it to apply a change to this setting. Minimizing
to the tray keeps the current mode. The animation switch takes effect immediately
and respects Windows reduced motion settings. Continuous background rendering
stays off in both modes.

The selected mode does not tell you which GPU is active. See the
[runtime measurement procedure](verification/README.md) to check GPU activity
on your computer.

## Download 0.9.30

[Windows x64 installer](https://github.com/MerryGrim/UnrealManager/releases/download/v0.9.30/UnrealManager-0.9.30-Windows-x64-Setup.exe) ·
[Portable ZIP](https://github.com/MerryGrim/UnrealManager/releases/download/v0.9.30/UnrealManager-0.9.30-Windows-x64-Portable.zip) ·
[Release notes and checksums](https://github.com/MerryGrim/UnrealManager/releases/tag/v0.9.30)

The installer installs for the current user. For portable use, extract the ZIP to
a writable directory and keep `portable.marker` beside `unreal-manager.exe`.
Updates preserve the installed profile or portable `Data` folder, account session,
saved tasks and user projects; keep `Data` and `portable.marker` when replacing
portable application files.
Both editions require Microsoft WebView2 Runtime; the installer can install it
when missing. The portable edition stores its data in the adjacent `Data` folder.

## Build from source

The application requires Windows 10/11 x64 and Microsoft WebView2 Runtime.
Development tools are only required for building and testing; they are not
runtime requirements.

Install Node.js 22.12+ (or 24 LTS), Rust stable with the MSVC toolchain, and
Microsoft C++ Build Tools with a Windows SDK. Then run in PowerShell:

```powershell
git clone https://github.com/MerryGrim/UnrealManager.git
cd UnrealManager/source
.\BUILD-WINDOWS.ps1 -Configuration release
.\PACKAGE-PORTABLE.ps1
```

Outputs go to `Releases/<version>` and `source/src-tauri/target`. The portable
package stores its data beside the executable in `Data` when `portable.marker`
is present. See [source/README.md](source/README.md) for environment configuration,
installer prerequisites and commands. Inno Setup 7 builds the installable version;
the official Microsoft WebView2 bootstrapper must be obtained separately.

## Repository layout

| Path | Contents |
| --- | --- |
| `source/src` | React interface and translation catalogues |
| `source/src-tauri/src` | Rust backend, storage and Epic/Fab integration |
| `source/installer` | Inno Setup source and packaging instructions |
| `verification` | UI regression scripts and native measurement tooling |
| `docs` | Buildless GitHub Pages site with nine languages and two themes |

User data, account sessions, content, development caches, historical conversations,
local verification results and binary archives are excluded from version control.

## License

Original code, documentation and neutral UM artwork are released under the
[MIT license](LICENSE). Third-party components retain their own licenses;
see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and the application's About tab.

Unreal Engine, Epic Games and Fab are marks of their respective owners. This
project is independent and is not affiliated with or endorsed by Epic Games.
