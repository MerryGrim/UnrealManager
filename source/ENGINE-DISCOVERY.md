# Existing engines after reinstalling Windows

Version 0.9.13 adds discovery and reuse of engines left on disk after reinstalling Windows.

Unreal Manager scans Epic metadata, Windows engine registrations, its own saved paths,
and common engine folders on fixed local disks. Discovery requires a readable
`Engine/Build/Build.version` and `UnrealEditor.exe` or `UE4Editor.exe`. It reads the
version from the file, regardless of the folder name. The heuristic search has
directory and entry limits; it does not recursively search entire disks.

For another location, open **Engines → Add installed engine** and select the engine
root. This records the path in Unreal Manager settings without an Epic login or
changes to engine files. An incomplete installation without the editor can instead
be selected in the installation wizard for its matching available version.

To verify or complete an existing installation:

1. Sign in to Epic and refresh the available engines.
2. Choose **Verify files** on its installed card, or select its existing root in
   the installation wizard. The picker keeps an engine root as selected; a parent
   directory receives the usual `UE_<branch>` child.
3. Review the component selection and click **Verify and complete**.

For an exact match of version and changelist, old Epic/UM manifests are optional.
The operation hashes every selected existing file, reuses matching files and
downloads missing files. Unknown files outside the manifest remain in place.
Conflicting existing content stops the operation; the application does not silently
replace modified or corrupt files. A different branch, a downgrade, and detected
preview/stable transitions require another folder. Updating an older build still
requires its original manifest to establish which files can safely be replaced.

System prerequisite receipts are bound to the Windows installation using an opaque
hash. A portable settings folder copied from another Windows installation cannot
skip the prerequisites. Windows may request elevation for the official installers.

The available catalogue has **Stable releases**, **Preview versions**, and
**Channel unconfirmed** groups. Channel detection uses explicit build identifiers,
Epic catalogue descriptors, and verified changelists. Epic identified build
`5.9.0-60738873` as [UE 5.9 Preview 2](https://forums.unrealengine.com/t/preview-2-unreal-engine-5-9-preview/2852840?page=3).
The catalogue recognizes that build in older local caches. Other builds from
the same engine branch are evaluated independently. Metadata is cached by the
asset, build, and label without storing credentials.

Epic may publish a later Windows package without changing the version of the
[source release](https://github.com/UnrealEngine/UnrealEngine/releases/tag/5.9.0-release).
For example, the Launcher moved from 5.9.0 CL 61469031 to 5.9.0 CL 61742225.
Once Epic publishes a final release, the manager recognizes later Windows Live
repacks and hotfixes on that release branch. The changelist must be higher
than the published final, and the patch number must be the same or higher.
For example, a 5.9.1 package matching these conditions qualifies even if Epic
has only published the 5.9.0 release on GitHub. The manager knows the 5.9.0
final build offline and uses cached [Epic releases](https://github.com/UnrealEngine/UnrealEngine/releases)
for future branches. A Preview alone cannot establish a stable branch.
Explicit Preview markers and exact published Preview builds take precedence.
The offline catalogue rechecks unconfirmed entries against the same rules.

When channel metadata is missing, the Windows Launcher catalogue also
recognizes hotfixes from the released UE 4.0–4.27 and UE 5.0–5.8 series.
The application name, version, changelist and Launcher branch must agree.
[Epic documents the patch component as the hotfix number](https://dev.epicgames.com/documentation/en-us/unreal-engine/install-unreal-engine#apply-hotfix-updates).

Validation for 0.9.13: 395 Rust tests passed, with 0 failures and 6 ignored tests.
The engine UI and translation checks passed using synthetic native responses.
The Windows x64 release, installer and portable package were built and their
files checked. The application and Setup were not launched. No real Epic account
transfer, existing user-engine modification or prerequisite execution was
performed in this release check.
