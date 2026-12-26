# Change notes

## 0.9.30

- Group updates for each Vault plugin on one card, with separate builds for each UE version. When Fab offers a Windows build for a newer engine, download and install it for that version while keeping the older copy.
- Right-click a plugin tile in Plugins to download a compatible build or install one already in the Vault.
- Reopen a hidden engine file check from Engines, even during preparation. Follow its progress and view the results after it finishes.

## 0.9.29

- Start permanent engine removal immediately after confirmation and safety checks. The dialog counts deleted items as it goes. Read-only files inside the engine folder can be deleted without changing the attributes of other hard links.
- Show blocked paths and offer to retry the remaining items. Keep engine identification files until the other files have been removed and only clean up matching Epic and Unreal Manager records once the folder is gone.

## 0.9.28

- Show Windows hotfixes in Stable releases once Epic has released the corresponding engine branch. For example, a later 5.9.1 build on the 5.9 release branch can now be recognized from 5.9.0. Explicit Preview labels and known Preview builds still take priority.
- Speed up permission checks during installation, updates and recovery by reusing successful folder checks within each pass. The manager still checks each file being replaced for locks, read-only attributes and delete permissions.

## 0.9.27

- Keep the updated UE 5.9.0 Windows build 61742225 in Stable releases. The manager recognizes a later Windows Launcher build when the full engine version and release branch match a published final release.
- Recheck older catalogue entries before the first online refresh. Preview markers and published Preview builds still take priority. An unrelated version stays unconfirmed until the manager has evidence for it.

## 0.9.26

- Fix new engine downloads on a clean Windows installation, including UE 5.9 when UE 5.8 was already discovered on disk. After Windows approval the manager prepares missing Epic registration folders before checking write access. Installing Epic Games Launcher first is unnecessary.
- Show the affected folder and guidance if Windows blocks folder creation. Keep the engine registration pending until the downloaded manifest has been verified.

## 0.9.25

- Add an independent Windows 11 context menu checkbox under Settings → Projects. Setup and Portable both include the Explorer extension. Turning the option off hides the commands for the current user and retains the component for reuse.
- The optional extension is experimental and off by default. Its unsigned package requires administrator approval on first use and installs for all users. Each account opts in separately. Existing double-click associations are unchanged.

## 0.9.24

- Open associated `.uproject` files without starting the manager interface or raising a running instance. Match the requested engine, including registered custom builds, and offer a one-time choice for a missing or ambiguous version.
- Add game mode, Visual Studio project file generation and engine version selection to both Explorer and project cards. Change the descriptor only after an explicit switch.

## 0.9.23

- Show UE 5.9.0 build 61469031 in stable releases and keep both preview builds separate, including in existing offline catalogs.
- Match ambiguous new Windows builds against the exact version and changelist in Epic's public GitHub releases.
- Check for app updates at every launch when automatic checks are enabled. The centered notice shows release notes and lets you start the update or defer it until the next launch.
- Add spacing below the app update buttons.
- Add two controls under **Settings → Interface**. Animation changes take effect immediately. WebView2 hardware acceleration is off by default and changes take effect after restarting the app. Continuous background rendering stays off.

## 0.9.22

- Browse Fab and older purchases in separate library tabs.
- Keep the library clear of per-item metadata warnings after synchronization.

## 0.9.21

- Search and download owned Unreal Engine Marketplace packs that are still
  available through Epic's legacy Vault alongside current Fab content.

## 0.9.20

- Launching an engine from the engine list opens the Unreal Project Browser.

## 0.9.19

- Sign in to Epic Games in an Unreal Manager window. Reload the page or cancel
  the attempt from the sign-in dialog.
- If Epic rate-limits sign-in, a countdown shows when you can retry manually.

## 0.9.18

- Clear search queries with **×** in Fab Library, Plugins and About → Licenses.
  The field keeps keyboard focus and any other filters stay selected.
- Check for app updates in the background at startup and once a day while the
  application is open. The centered notice waits for the active dialog to
  close. Open App updates from the notice or dismiss it for that version.

## 0.9.17

- Queue another Fab download or update from Updates, Library or Plugins while a
  transfer is running. Each item shows its own status in the queue.
- Dismiss a downloaded version with **×** in Updates. Its files stay in Vault
  and the next available version will appear in the list.
- Queue engine installs and updates while another engine is downloading. Reopen
  a job to inspect its progress or stop a waiting download.
- Recognize Epic's `Live-Windows` catalogue label when refreshing the engine
  list. UE 4.0–4.27 and 5.0–5.8 hotfixes stay in **Stable releases**, and UE
  5.9 Preview 2 stays in **Preview versions**.
- Use **Settings → App updates → Clear downloaded packages** to reclaim space.
  The app reports the amount freed. A pending update can be downloaded again.

## 0.9.16

- Restore Windows Launcher hotfixes from the released UE 4.0–4.27 and
  UE 5.0–5.8 series to the stable catalogue, including entries in old caches.
- Keep confirmed preview builds, including UE 5.9 Preview 2, in the preview
  catalogue.

## 0.9.15

- Recognize UE 5.9 Preview 2 by its Epic-published changelist, including when
  Unreal Manager opens a catalogue cached by an older version.
- Put engines whose release channel is unconfirmed in a separate tab.

## 0.9.14

- Pause, resume or cancel a running Fab download from Downloads. Drag it into
  the queue or send it to the end to let another download start. Deferred jobs
  reuse their saved download progress.
- Stop an engine download from Downloads before installation begins. A paused
  engine download keeps its completed blocks and can resume after a long pause.
- Read Fab's distribution method from the technical details for each listing
  category, including tutorials, examples and tools, when refreshing types.
- Enable signed in-app upgrades from 0.9.13 for installed and portable editions.

## 0.9.13

- One manual upgrade is required from 0.9.12 or older, using Setup or the portable ZIP with the existing profile retained. The previous private update-signing key was lost after a Windows reinstall. Version 0.9.13 embeds a new verification key for future updates; this manual release omits automatic-update manifests and payloads so older updaters skip it.
- Discover restored engine folders on fixed local disks after a Windows reinstall, using validated engine files and bounded searches in common locations.
- Add an installed engine manually without an Epic session; selecting an existing engine folder keeps that folder instead of appending another UE directory.
- Accept the same available build without old Epic/UM metadata. Verify existing files by SHA-1 and install missing selected components. Preserve unrelated files and keep conflict blocking.
- Separate stable releases and preview versions in the engine catalogue, using explicit Epic release metadata when available.
- Recheck system prerequisites when their saved receipt belongs to another Windows installation.

Validation: 395 Rust tests passed, 0 failed and 6 were ignored. Renderer tests
covered existing-folder selection, offline adoption, component choices,
stable/preview groups, verification progress and light/dark layouts using
synthetic native responses. Translation coverage checks passed. The Windows x64
release, installer and portable package were built; their files and hashes were
checked. The application and Setup were not launched in this release check. No
real Epic transfer, user-engine modification or prerequisite execution was
performed for 0.9.13. These checks do not establish a complete clean-Windows
installation. See [existing-engine behavior and limits](ENGINE-DISCOVERY.md).

## 0.9.12

- Center the main window once during startup. Restoring an existing window from
  the tray keeps its current position.
- Move key redemption from a full application page into a separate wizard dialog
  opened from the account menu. Choose a single key, a batch/TXT list or the
  official Epic page. The wizard uses the existing application WebView.
- Keep the wizard header and actions visible while input and results scroll.
  Single-key entry is a true one-line input; pasted or dropped lists are rejected
  instead of silently combining their lines.
- Retain product/account review, a separate explicit confirmation, activation of
  ready rows only, native quota countdowns and guarded batch continuation. The
  existing official Epic window remains available and receives no input keys
  from the wizard automatically.
- Add an explicit local TXT export for already-used keys and keys whose products
  are already owned, including full keys, product names and distinct reasons.
  Already owned does not prove that the key was used. Full keys are written only
  to the file chosen by the user, without returning them to the web interface.
- Preserve existing sessions, Vault data, saved tasks and projects. No runtime
  dependency, permanent process or new WebView for the wizard UI is added;
  software-rendering arguments remain configured before window creation.

Validation for this version is recorded separately. The retained 0.9.8 and 0.9.0
demonstration screenshots are not new wizard, real-account or GPU measurements.

## 0.9.11

- Restore Fab's exact `CODE_PLUGIN` catalogue type so plugins remain visible
  after synchronization.
- Resolve content types across the owned Unreal Engine library from Fab's
  UE-format metadata and Epic package descriptions, including projects not yet
  downloaded. Classification no longer depends only on local Vault packages.
- Cache verified type results per account and package version. New, changed or
  expired records are checked during synchronization with bounded concurrency.
  These requests read metadata and package descriptions without downloading
  asset files or chunks.
- Show a separate type-checking stage with actual counters and progress. Partial
  metadata failures retain the library and display an unresolved count and retry
  message instead of presenting the result as a fully verified catalogue.
- Preserve the existing profile, Epic session, downloads and projects when
  updating either edition, including a local 0.9.10 installation. No new runtime
  dependency, permanent process, watcher or rendering loop is added.

Live metadata verification found complete projects before downloading, including
projects outside the local Vault. Some metadata responses remained unresolved;
this does not verify every owned item or establish a new full-content transfer,
clean-Windows acceptance, successful CI lifecycle run or readiness for 1.0.
Existing conflicting files remain blocked; optional overwrite/replacement with
explicit confirmation and a backup is future work.

## 0.9.10 (unpublished)

This candidate was not published as a GitHub release. Its manifest safeguards
are retained in 0.9.11, which also corrects library-wide type synchronization.

- Recognize complete Unreal projects from the selected download manifest rather
  than relying only on the Fab catalogue type. A root `.uproject` with project
  content opens the new-project flow; plugin examples remain plugins.
- Apply the corrected type to prepared downloads, saved tasks and completed
  Vault packages. Reuse a downloaded package rather than downloading it again.
  Matching completed packages also correct library filtering and actions.
- When an asset turns out to be a complete project, clear the old existing-project
  destination and require an explicit new folder before previewing or installing.
  Do not copy a full project into an earlier selected `.uproject` destination.
- Preserve existing profiles, Epic sessions, downloads and user projects, with no
  new runtime dependency, watcher, background process or rendering loop.

Existing conflicting files remain blocked. Optional overwrite/replacement with
explicit confirmation and a backup is planned for a later change and is not
implemented in this release. Manifest and isolated filesystem/UI regression
checks do not establish a new real-account download or installation acceptance.

## 0.9.9

- Recognize Epic's `content_already_owned` response as a per-key failure, keep
  checking the remaining list, and exclude products already owned from activation.

## 0.9.8

- Combine the Unreal Manager brand, section navigation, theme switch, Epic
  account menu and native window actions in one responsive application header.
  Keep the existing Ask / Tray / Exit close behavior.
- Add a complete light theme alongside the dark theme, including controls,
  cards, tables, status messages and dialogs. Save the choice and expose it in
  the header and Interface settings without adding a background service.
- Keep window actions and retry available if loading preferences fails.

## 0.9.7

- Enter one product key or import a UTF-8 TXT list in the application. Check the
  product names and Epic account before a separate, explicit activation.
- Show a scrolling three-column queue: key suffix, product and per-key status
  with a reason. Process keys sequentially with a visible two-second pause.
  An uncertain activation result stops the queue without automatic replay.
- Process large lists in groups of ten with a visible pause between groups and
  a cooldown before activation. Already-used keys do not interrupt checking.
- Preserve checked products when a later check is interrupted. Recognized Epic
  throttling uses a bounded countdown. A specifically refused activation can
  continue only after checking that the key is still valid, the product and
  account match, and a fresh lock is obtained. Opaque outcomes are not replayed.
- Show account/session/connection preparation immediately. Reserve the countdown
  area and keep confirmation above the scrolling page with visible actions.
- Keep the separate official Epic redemption window as a manual fallback. Keys
  are not copied to it automatically and are not saved in application history.
- Accept the explicit nullable fields used by Epic's current product replies;
  distinguish service refusals, unsupported replies and transport failures.
  Additional required terms or challenges continue through the official site.
- Configure project folders once in the Projects dialog. Refresh searches those
  folders and their subfolders with bounded progress and cancellation, without
  adding a watcher or changing project-deletion permissions.
- Remove the project search field and old explanatory paragraphs. Successful
  refresh uses a short dismissible notification instead of a permanent card.

Verification distinguishes isolated filesystem/transport fixtures from a real
Epic session. The user manually confirmed a native single-key activation and a
three-key batch in a preview, and a twelve-key TXT check completed after an Epic
throttling pause. Ten keys in that TXT batch were then activated before a
throttled reply stopped the earlier preview. The new activation recovery is
checked separately; these observations do not establish every Epic product type
or clean Windows compatibility.
Software-rendering arguments are preserved
and checked independently from physical GPU measurements.

## 0.9.6 — 2026-10-21

Download the installer or portable edition from
[0.9.6](https://github.com/MerryGrim/UnrealManager/releases/tag/v0.9.6).

- Replace the ambiguous local Projects scan action with separate Refresh list and
  Find projects controls. Refresh checks known projects and standard roots and
  reports the result even when nothing changed.
- Search an explicitly selected local folder or drive for valid `.uproject`
  descriptors using a bounded worker. Display checked folders, discoveries,
  skipped entries and the current folder, with no invented completion percentage.
- Stop traversal on request and save valid paths already found in one atomic
  registry update. Remember discovered projects across restarts without a watcher.
  Discovery does not modify project files or broaden project-deletion permissions.
- Keep the previous project list and filter when a search fails, report partial
  and limited searches, and distinguish saved findings from a failed list refresh.

Validation records distinguish synthetic project fixtures and mocked renderer
checks from a search of a real user drive. No permanent service, new runtime
dependency or change to WebView2 software rendering is introduced.

## 0.9.5 — 2026-10-21

Download the installer or portable edition from
[0.9.5](https://github.com/MerryGrim/UnrealManager/releases/tag/v0.9.5).

- Suppress the main window's default context menu on blank areas while keeping
  editable fields and custom application menus available.
- Add seven local library sort orders: name in both directions, asset type,
  newest/oldest UE version and downloaded/not downloaded first. Place the page-size
  selector beside navigation below the results. Sorting by date or size is not included.
- Record projects successfully created through the app in any location, without
  a background directory watcher. Keep the completed project if saving its list
  entry fails, and report that failure separately. Existing discovery roots and
  project-deletion policy remain unchanged.
- Allow the explicit engine-registration check to request a temporary headless
  UAC broker for Epic's fixed shared `LauncherInstalled.dat` only. Keep the
  application and Epic session in the original user profile; do not elevate
  engine-file operations or change folder permissions.
- Show registration checking and possible Windows-permission waiting clearly.
  The explicit reconciliation remains distinct from optional shared-list warnings
  during an engine installation and does not establish full Epic Launcher discovery.

Previous 0.9.4 acceptance does not establish the new protected shared-metadata
broker or every newly created project location. Release validation records the
tested scope; no clean Windows desktop, new human-visible UAC or zero-GPU claim
is implied by these feature descriptions.

## 0.9.4 — 2026-10-21

Download the installer or portable edition from
[0.9.4](https://github.com/MerryGrim/UnrealManager/releases/tag/v0.9.4).

- Offer explicit restoration of verified old application files after an
  interrupted installed update. Preserve current files, old backups and the
  original journal in a retained repair archive; leave user data untouched.
- Let a new Setup check interrupted-update recovery before copying files,
  including when the installed executable is damaged. Reuse the signed update
  metadata and reject changed backups or unrelated installer claims.
- Acknowledge update startup after the initialized React interface commits,
  retaining compatibility with the existing helper health payload.
- Recover a damaged or out-of-range partial download with one bounded clean
  retry of that block. Keep verified sibling blocks and interrupted transfers.
- Preserve the operating-system cause in Vault filesystem errors and provide
  file-operation context during material updates and rollback.
- Report actual read bytes and progress within a large file during engine and
  material rollback. Show manual engine recovery in the current transfers view.
- Keep keyboard dismissal consistent with disabled close controls during
  material installation, and contain focus within Vault dialogs.
- Remove only the owned partial temporary file when an atomic settings/task
  write fails; retain the previous durable record.
- Add interrupted-APPLY, write-failure and locked-file regression checks, a
  canonical acceptance command, and a separate disposable-Windows distribution
  kit. Development and test tooling remains outside the runtime package.
- Check settings navigation and modal keyboard behavior across all nine
  languages, four renderer pixel scales and two window sizes.
- Show an explicit Epic sign-in action when an account or Fab API returns
  HTTP 401. Keep saved partial downloads and queue order; resume only after
  the user chooses Continue or Retry. CDN errors retain their own meaning.
- Show a manually resumed download once in Current. Keep its durable queue
  binding without displaying the old attention row or counting it twice;
  restore that row if the transfer stops or fails.
- Pass software-rendering arguments directly to all four WebView2 builders,
  including the hidden Epic session window. Retain the locked SDK defaults and
  the environment fallback; elevated hosts can ignore environment overrides.

These changes retain software rendering and use no permanent helper service.
The pre-release acceptance baseline passed 238 native tests, 14 renderer groups
and the installed/portable lifecycle on Windows Server 2022 and 2025. These are
separate from clean Windows 10/11, human-visible UAC cancellation, real expired
Epic sessions and physical GPU measurement. See the current
[acceptance gates](../verification/RELEASE-GATES.md) for exact scope and evidence.

## 0.9.3 — 2026-10-20

Download the installer or portable edition from
[0.9.3](https://github.com/MerryGrim/UnrealManager/releases/tag/v0.9.3).

- Check permissions before long engine preparation and application work,
  including fresh installs, updates and saved-task resumes.
- When the mandatory Epic `.item` registration record needs UAC, use a temporary
  headless helper for that record only. The original application, account
  session and browser profile remain under the original Windows user.
- Preserve the saved task when Windows permission is canceled. Distinguish
  read-only files and sharing violations from access-right failures.
- Report an unsupported protected engine path before long work, with its exact
  location and guidance to select a writable folder or correct permissions.
  The helper does not elevate engine-file operations or change folder ACLs.
- Show access-check and Windows-permission waiting phases. Failure to update
  the optional global Epic list remains a warning, without rolling back an
  otherwise completed engine installation.

The native suite passed 203 tests. One real UAC run applied and restored an
isolated, protected Epic `.item` fixture, with DACL preservation and temporary-file
cleanup checks passing. This does not establish clean-Windows compatibility,
a complete engine installation or an installed/portable update transition.
Other protected-folder and Epic configurations require separate acceptance.

## 0.9.2 — 2026-10-20

Download the installer or portable edition from
[0.9.2](https://github.com/MerryGrim/UnrealManager/releases/tag/v0.9.2).

- Show read progress inside the current file while applying engine updates,
  with actual read bytes and speed, the current check or replacement step,
  and regular status updates while waiting for file I/O.
- Overlap large old/new file checks within one operation on supported non-seeking
  storage. File replacement remains sequential and retains SHA-1 verification,
  file identity checks, protected handles and the existing rollback journal.
- Pause and safe suspension can checkpoint within a large-file check.
- Avoid rewriting an unchanged saved task phase and percentage for heartbeats.

Performance and interrupted-installation compatibility are checked separately
on isolated fixtures. Read speed includes the operating system cache; no
universal SSD speed or fresh real-engine installation is claimed.

## 0.9.1 — 2026-10-20

Download the installer or portable edition from
[0.9.1](https://github.com/MerryGrim/UnrealManager/releases/tag/v0.9.1).

- Streamlined the initial installed-file scan, retaining manifest comparisons,
  SHA-1 verification and the final check before replacing existing files.
- Added bounded storage-aware reading, reusable hash buffers and cancellation
  checks while reading a large file. Unknown or seeking storage uses one reader.
- Show fractional progress, checked files per second, bytes read and the current
  file without inventing a total byte count or an estimated completion time.
- The official Epic redemption page follows the selected application language.

Performance and runtime results belong to the corresponding verification
reports; no general speed multiplier or 1.0 compatibility claim is implied.

## 0.9.0 — 2026-10-20

This release has no beta suffix. Download the installer or portable edition from
[0.9.0](https://github.com/MerryGrim/UnrealManager/releases/tag/v0.9.0).

- Added a persistent, sequential asset download queue for Vault. Waiting downloads
  can be reordered by drag or keyboard controls; the active item stays fixed.
  A restored queue requires an explicit start. Queue progress stays in memory;
  no service, periodic queue poll or additional runtime process is installed.
- Active downloads appear in Current; waiting items stay in Queue. Completed
  manual recovery removes its interrupted queue entry so later items can proceed.
- Reused Vault content keeps the freshly selected artifact and engine metadata;
  compatibility checks do not silently fall back to an older cached selection.
- Queue requests preserve the chosen asset/version and check account and Vault
  changes before dispatch. Existing partial tasks remain available through the
  explicit resume flow. Copying assets into projects remains a separate action.
- Engine operations check processes belonging to the selected installation.
  An unrelated engine process no longer blocks another engine by name alone;
  an inaccessible live process identity still blocks the operation safely.
- Failure to update the optional protected Epic global list reports a warning
  without rolling back verified engine files. Own registration and the Epic item
  are distinct from full discovery by Epic Launcher. No elevated retry is included.
- Added measured saved-task/block validation, copy/readback, cleanup and deletion
  phases, plus explicit waiting for external prerequisite installers. Percentages
  apply to the current measurable phase.
- Moved the asynchronous cached-hash buffer to heap storage to prevent resume
  dispatch stack growth; avoided unused assembly-plan copies on applying resumes.
- Added native one-time authenticated Epic redemption handoff without exposing
  session tokens to frontend scripts. Earlier remembered-profile verification
  did not activate a key or establish fresh/incognito account acceptance.
- Improved dialog titles, close/back controls and component-list scrolling;
  retained nine interface languages and software rendering for every WebView.
- Preserved the signed installed/portable updater and existing verification key.

Release-cycle checks covered real asset pause/exit/restart/resume, project copy,
isolated engine installation/recovery and Editor launch, queue pause/reorder/
automatic dispatch, deletion and preservation/cleanup. Native tests, mock UI
checks and measurements remain limited to their recorded builds and scenarios.
Clean Windows 10/11 dependency setup, fresh-account SSO, real key activation and
the final version's installed/portable update transition require separate acceptance.

Historical early notes remain in [CHANGELOG-alpha2.md](CHANGELOG-alpha2.md).
