# Unreal Manager website

Buildless static GitHub Pages site. Publish this directory with the repository's Pages workflow; no npm install or build is required.

- `index.html`: accessible page structure and English fallback copy.
- `translations.js`: all nine application languages; English interface strings are read from the HTML at startup.
- `app.js`: language and theme preferences, accessible System/Light/Dark segmented buttons, metadata, and shareable `?lang=ru&theme=light#features` links.
- `styles.css`: responsive dark and light themes, with no animation or external fonts.
- `assets/um-mark.svg`: original project mark.
- `assets/screenshots/*.webp`: ten English screenshots with fictional data. The three project views show version 0.9.25. The other seven show 0.9.23. Screenshots do not verify real Epic/Fab transfers or activations. See the repository's `THIRD_PARTY_NOTICES.md` for scope and attribution.

The website does not include analytics, external requests, a framework, or a package manager runtime. Language and theme are saved in browser local storage when available. The system theme follows the operating system's preference. All copy, image descriptions, control labels, and page metadata are translated.

Serve this directory using any local static HTTP server. For example, when Python is already available:

```powershell
python -m http.server 4173 --bind 127.0.0.1 --directory docs
```

Open `http://127.0.0.1:4173/`. Browser QA is covered by `verification/test-site.cjs` at repository root. Its requirements are development tools only.

The page links to the Windows x64 installer and portable ZIP for `v0.9.30`, alongside release notes and SHA-256 checksums. Source and build instructions remain available as secondary actions. Publish the matching GitHub release assets before deploying a website revision with new download links.

Version 0.9.30 groups each Vault plugin’s updates by UE version on one card. If Fab offers a matching Windows build, you can install it for a newer engine and keep the older copy. The plugin tile also offers download and install shortcuts. Reopen a hidden file check from Engines during preparation, while it runs or after it finishes to see the results.

Version 0.9.29 starts permanent engine removal as soon as you confirm, without counting files first. Removal includes read-only files, plugins and any projects inside the selected folder. If Windows blocks a file, the manager shows its path so you can close the program using it and retry. The manager removes matching registration records only after the folder is gone.

Version 0.9.28 recognizes later Windows hotfixes on confirmed stable UE branches, including 5.9. Explicit Preview markers and known Preview builds still take priority. During each installation check, the manager reuses successful folder permission checks for files in the same folder. It still checks locks and removal rights for each file it needs to replace.

Version 0.9.27 lists the Windows Launcher build of UE 5.9.0 (CL 61742225) under stable releases. Preview builds stay in their own tab.

Version 0.9.26 fixes engine installation on a fresh Windows system. The manager creates missing Epic registration folders before downloading engine files. It writes the engine record only after verifying the manifest.

Version 0.9.25 adds an optional Windows 11 context menu for `.uproject` files under Settings → Projects. Both editions include the experimental unsigned extension. Windows requires administrator approval for first-time installation for all users. Each account can show or hide the commands separately, independently of the double-click association.

Use `verification/capture-public-screenshots.cjs --projects` for the two project views rendered by React. The third image shows the real native `project_dialog::choose` dialog, captured on an isolated desktop with a fictional project and engine entries. The dialog was cancelled. The screenshots do not demonstrate Explorer registration.

The home page shows the library and both downloads first, followed by features, the screenshot gallery, the key redemption workflow, system requirements and build links. The update dialog includes release notes and offers immediate download or deferral. Software rendering is the default. WebView2 acceleration can be enabled on restart, and animations are independently configurable.

Regenerate the four older interface captures with `verification/capture-public-screenshots.cjs` and the three key redemption captures with `verification/capture-redemption-screenshots.cjs`. They use local fictional accounts and simulated data. The update example is illustrative. The scripts do not activate real keys or access personal content. Run `verification/test-site.cjs` to check translations, layout, file metadata and download URLs. The site does not perform updates.

## Historical release notes

The following entries refer to the screenshots and behavior of those specific releases.

Version 0.9.2 adds bounded parallel checks of large files while applying engine updates, with a separate current-file meter, old/new file checking stages and explicit replacement status. Actual application read bytes and read speed stay separate from completed logical output. Read metrics may include OS cache; they are not physical SSD benchmarks. No universal speed multiplier or ETA is claimed. Retained demonstration screenshots were captured with version 0.9.0 and illustrate the shared interface; they are not new runtime acceptance evidence for 0.9.2.

Version 0.9.3 checks rights before long fresh-install, update and resume work. A temporary headless UAC helper can handle only a mandatory Epic `.item` record; the original application and Epic session remain in the user profile. Canceling preserves the saved task. Protected engine folders require a writable location or corrected permissions, with read-only and sharing errors distinguished. The helper does not grant general engine write access or repair ACLs. Optional global Epic registration remains warning-only. These feature descriptions do not establish live UAC or clean-Windows acceptance for this version; the retained screenshots also do not establish 0.9.3 runtime acceptance.

Version 0.9.4 describes interrupted app-update recovery and completion acknowledgement after the new React interface initializes. Download recovery checks damaged partial blocks before fetching them again; checking, copying and rollback expose measured progress. A manually resumed queue task appears once while active, without deleting its persistent binding before success. Expired Epic authorization offers an explicit sign-in action while preserving tasks and the queue. Software-rendering arguments are supplied through all four WebView window-construction paths, including Epic sign-in and redemption. These are configuration claims, not measurements of zero GPU activity.

Version 0.9.5 adds seven local library sort orders and a page-size control below the results, records successfully created projects independently of their folder without a watcher, and suppresses blank-area context menus while preserving editable fields and custom menus. The explicit engine-registration check may request a temporary headless UAC broker only for Epic's fixed shared `LauncherInstalled.dat`; it does not elevate the application, engine-file writes or folder-permission changes. Date/size ordering is not included. New broker acceptance is recorded separately from previous release evidence.

The retained 0.9.0 demonstration screenshots remain unchanged. Local headless website checks cover nine languages, two themes, responsive layouts, keyboard controls and download links. Hosted Windows Server lifecycle results are distinct from clean Windows 10/11 desktop acceptance, standard-user UAC testing and physical GPU measurements; this page makes no 1.0-readiness or new human-UAC acceptance claim.

The 0.9.5 landing-page layout introduced a wide demonstration preview, blue project accents, feature panels and a larger screenshot gallery. Layout and theme controls remain static and keyboard accessible; there are no animations, external assets or new runtime dependencies. That revision labeled its hero demonstration image as version 0.9.0; the later batch-focused hero has its own 0.9.8 demonstration label.

Version 0.9.6 separates refreshing the known project list from a finite search in an explicitly selected local folder or drive. Search shows directory/project counts and the current folder, supports Stop, and remembers paths found before completion or Stop without adding a watcher. Registration failures, skipped entries and partial results are reported. This describes the feature; website tests and retained demonstration screenshots do not establish real user-drive discovery acceptance.

Version 0.9.7 adds built-in single-key and TXT batch input, a product/account preview and a separate explicit activation confirmation. The scrollable result list has exactly three columns: the final key block (or masked suffix), product title, and status with a reason. Native events expose a fixed two-second pause between keys and Stop after the current key; uncertain outcomes are not automatically replayed. The official Epic window is separate and receives no input keys from the app. Keys are transient operation data, not settings or history.

Project scan folders can be configured and remembered. Refresh searches those folders and their subfolders with progress and Stop, while successful completion uses a brief notification. The old project text-filter/long help block is no longer part of that page; removing a scan folder does not delete files. These are source feature descriptions, not proof of real Epic batch redemption, consumer Windows compatibility or zero GPU activity.

The retained version 0.9.0 demonstration screenshots do not depict the new 0.9.7 key-batch view or project-folder configuration dialog. Nine-language/two-theme website checks remain separate from native account acceptance.

Version 0.9.8 brings navigation, account, theme switching and native window actions into one integrated header, without a separate native title bar. Minimize/maximize/close keep the existing window APIs and Ask/Tray/Exit choice. Light and dark application themes are saved and selectable from the header or Interface settings; the initial theme is restored before mounting, with a safe dark fallback. Window updates are event-driven, without idle polling or a permanent helper.

The existing gallery remains explicitly marked as version 0.9.0 demonstration UI. It does not show the new 0.9.8 header or light application theme, and no image has been relabeled as current runtime proof. Nine-language/two-theme website checks validate the static page only; native window interactions, real Epic flows, clean desktop Windows and physical GPU activity remain separately scoped evidence.

The batch-redemption section added after the 0.9.8 release emphasizes a list → preview → explicit confirmation workflow. It accepts up to 100 unique keys or a UTF-8 TXT file up to 64 KiB. The three-column table keeps only the displayed key suffix/final block, product title and status with a reason. Already-used keys do not stop checks of later rows; activation includes only ready rows.

The application spaces ordinary requests by two seconds and uses client-chosen groups of ten with visible pauses. This is application policy, not a claim that Epic officially permits exactly ten requests. Recognized Epic throttling may continue automatically only through the guarded retry path. Unknown activation results are not blindly repeated, and the official Epic window remains a manual fallback without transferring input keys.

The three new review, wait and result screenshots use the actual 0.9.8 React renderer with fictional account, product and key fixtures. They are illustrative UI evidence, not real-account activations, a new release build, clean-Windows acceptance or measured GPU activity. Their source hashes and capture scope are retained in the screenshot capture receipt. The four original 0.9.0 images keep their original provenance and separate gallery label.

Version 0.9.9 fixes the `content_already_owned` batch-check response: products already present in the account are reported as already owned, checking continues through the remaining keys, and only ready rows enter the separately confirmed activation. Unknown results are not retried blindly. Installed and portable updates preserve the existing profile, sessions, tasks and user data; this patch does not require moving to a new profile or signing in again. These are source behavior descriptions, not a new real-account acceptance claim. The 0.9.8 batch screenshots and 0.9.0 gallery retain their actual capture versions.

The unpublished 0.9.10 candidate recognizes complete projects from the selected package manifest and
uses the corrected type for prepared downloads, saved tasks and completed Vault
packages. Matching saved packages are reused. A correction to Project clears any
previously selected existing-project destination and requires an explicit new
folder before preview or installation. The library feature copy explains this in
all nine site languages. Existing conflicting files remain blocked; optional
overwrite/replacement with confirmation and a backup is a future change, not a
0.9.10 feature. No new screenshots or real-account acceptance claims are added.

Version 0.9.11 restores Fab's `CODE_PLUGIN` type and classifies owned Unreal Engine
content from Fab UE-format metadata and Epic package descriptions before
downloading, including
projects outside local Vault storage. Verified results are cached by account and
package version; synchronization rechecks new, changed or expired records with
bounded requests for metadata and package descriptions. No asset files or
chunks are fetched for this classification stage, and no permanent process is
added.

The site describes visible type-checking progress and unresolved counts in all
nine languages. Partial failures keep the library and provide a retry notice;
they are not described as verification of every owned item. A real-account
metadata run found projects before download, but some lookups remained
unresolved. This does not establish complete-content transfer, clean Windows,
successful hosted CI lifecycle checks or readiness for 1.0. The retained
0.9.8/0.9.0 screenshots keep their actual capture labels and pixels.


Version 0.9.12 centers the main window on startup and moves key activation into
a wizard dialog within the existing application WebView. The account menu opens
choices for one key, a batch/TXT list or the official Epic page. Review and
explicit confirmation, ready-only activation, native pacing and guarded retry
remain; the official Epic window remains separate without copying input keys
into it. The wizard adds no permanent process or extra WebView for its UI.
Existing sessions, Vault data, tasks and projects are preserved.

The retained 0.9.8 batch and 0.9.0 gallery screenshots keep their actual versions
and pixels; they do not depict the new wizard or establish real-account, clean
Windows or measured physical GPU acceptance for 0.9.12. Website checks apply to
the static nine-language/two-theme page and its download links only.


The 0.9.12 single-key mode uses a true one-line field and rejects pasted or
dropped lists rather than joining their lines. A separate explicit export
saves already-used keys and keys for products already owned to a user-chosen
local TXT, including full keys, product names and distinct reasons. An owned
product does not prove that a key was used. Full keys are not returned to the
web interface for this export, and application settings/history do not retain
them. Export is an explicit local file operation, not part of activation.

Version 0.9.13 updates the download links and current feature copy in all nine
site languages. Engine discovery on fixed local disks is bounded; manual folder
adoption works without an Epic session. Exact-build verification reuses matching
files and downloads missing selected components; conflicting or unrelated files
are preserved. Stable/preview groups rely on explicit channel information and
show unconfirmed channels honestly. Prerequisite receipts are checked against
the Windows installation.

The release's Rust suite passed 395 tests, with no failures and 6 ignored tests.
Engine UI and locale checks used synthetic native responses. Windows x64 EXE,
installer and portable packaging were checked, without launching the app or
Setup. These results do not establish a real Epic transfer, user-engine update,
prerequisite execution, clean-Windows lifecycle or measured GPU acceptance.
Retained 0.9.8/0.9.0 screenshots keep their actual capture labels and pixels.

The update copy explains the one-time manual upgrade from 0.9.12 or older to
0.9.13 with the profile retained. A new signing identity is embedded in 0.9.13
after loss of the previous private key. This release publishes no auto-update
manifest/signature/payload; subsequent releases can use the new identity.
