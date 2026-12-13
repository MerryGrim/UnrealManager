use super::{configure_with, MenuResult, MenuStatus};
use crate::{
    project_association::{notify_shell, titles},
    ui_locale::language,
};
use std::{env, io, path::Path, sync::Mutex};
use windows::{
    core::HSTRING,
    Management::Deployment::PackageManager,
    Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
};
use windows_sys::Win32::Storage::FileSystem::GetDriveTypeW;
use winreg::{enums::*, RegKey};

mod package;
const KEY: &str = r"Software\UnrealManager\ExplorerMenu";
const PACKAGE: &str = "MerryGrim.UnrealManager.Explorer";
const PUBLISHER: &str = env!("UM_EXPLORER_PUBLISHER");
const VERSION: &str = env!("UM_EXPLORER_VERSION");
const INSTALL_ERROR: &str = "MENU_INSTALL_FAILED";
const STATUS_ERROR: &str = "MENU_STATUS_ERROR";
const REG_ERROR: &str = "MENU_REGISTRY_ERROR";
static LOCK: Mutex<()> = Mutex::new(());

pub(super) fn supported() -> bool {
    RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion")
        .and_then(|key| key.get_value::<String, _>("CurrentBuildNumber"))
        .is_ok_and(|v| v.parse::<u32>().is_ok_and(|build| build >= 22000))
}

// Deployment and enumeration run off the WebView thread. Balance even S_FALSE
// when the pool thread was already initialized in the same apartment.
struct Apartment;
impl Apartment {
    fn start() -> MenuResult<Self> {
        unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.map_err(|_| STATUS_ERROR)?;
        Ok(Self)
    }
}
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { RoUninitialize() }
    }
}

fn required_version() -> MenuResult<[u16; 4]> {
    VERSION
        .split('.')
        .map(str::parse::<u16>)
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| STATUS_ERROR)?
        .try_into()
        .map_err(|_| STATUS_ERROR)
}

fn package_ready(manager: &PackageManager) -> MenuResult<bool> {
    // Query the caller's own registrations. The signed and preview packages
    // have different publishers but use the same COM class IDs.
    let required = required_version()?;
    let packages = manager
        .FindPackagesByUserSecurityId(&HSTRING::new())
        .and_then(|items| items.First())
        .map_err(|_| STATUS_ERROR)?;
    let mut ready = false;
    while packages.HasCurrent().map_err(|_| STATUS_ERROR)? {
        let entry = packages.Current().map_err(|_| STATUS_ERROR)?;
        let id = entry.Id().map_err(|_| STATUS_ERROR)?;
        if id.Name().map_err(|_| STATUS_ERROR)? == PACKAGE {
            let publisher = id.Publisher().map_err(|_| STATUS_ERROR)?;
            if publisher != PUBLISHER {
                return Err("MENU_CONFLICT");
            }
            let v = id.Version().map_err(|_| STATUS_ERROR)?;
            ready |= [v.Major, v.Minor, v.Build, v.Revision] >= required
                && entry
                    .Status()
                    .and_then(|s| s.VerifyIsOK())
                    .map_err(|_| STATUS_ERROR)?;
        }
        packages.MoveNext().map_err(|_| STATUS_ERROR)?;
    }
    Ok(ready)
}

fn manager_path() -> MenuResult<String> {
    let exe = env::current_exe().map_err(|_| REG_ERROR)?;
    let path = exe.to_str().ok_or(REG_ERROR)?;
    let bytes = path.as_bytes();
    if !exe
        .file_name()
        .is_some_and(|n| n.eq_ignore_ascii_case("unreal-manager.exe"))
        || !bytes[0].is_ascii_alphabetic()
        || bytes.get(1..3) != Some(b":\\")
    {
        return Err(REG_ERROR);
    }
    let root = [bytes[0] as u16, 58, 92, 0];
    if !matches!(unsafe { GetDriveTypeW(root.as_ptr()) }, 2 | 3 | 6) {
        return Err(REG_ERROR);
    }
    Ok(path.to_owned())
}

fn owned_key(exe: &str, access: u32) -> io::Result<Option<RegKey>> {
    let result = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags(KEY, access)
        .and_then(|key| {
            let enabled: String = key.get_value("Enabled")?;
            let path: String = key.get_value("ManagerPath")?;
            Ok((enabled == "1" && path.eq_ignore_ascii_case(exe)).then_some(key))
        });
    match result {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        other => other,
    }
}

fn sync_labels(key: &RegKey) -> io::Result<bool> {
    let mut changed = false;
    for (name, title) in ["run", "rungenproj", "switchversion"]
        .into_iter()
        .zip(titles(language()))
    {
        if key.get_value::<String, _>(name).as_deref().ok() != Some(title) {
            key.set_value(name, &title)?;
            changed = true;
        }
    }
    Ok(changed)
}

pub(super) fn refresh_labels() -> MenuResult<()> {
    let _guard = LOCK.try_lock().map_err(|_| "MENU_BUSY")?;
    if let Some(key) =
        owned_key(&manager_path()?, KEY_QUERY_VALUE | KEY_SET_VALUE).map_err(|_| REG_ERROR)?
    {
        if sync_labels(&key).map_err(|_| REG_ERROR)? {
            notify_shell();
        }
    }
    Ok(())
}

fn set_enabled(exe: &str, enabled: bool) -> io::Result<()> {
    if enabled {
        let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(KEY)?;
        // Never expose partially written settings to a concurrent shell query.
        key.set_value("Enabled", &"0")?;
        key.set_value("ManagerPath", &exe)?;
        sync_labels(&key)?;
        key.set_value("Enabled", &"1")?;
    } else if let Some(key) = owned_key(exe, KEY_QUERY_VALUE | KEY_SET_VALUE)? {
        key.set_value("Enabled", &"0")?;
    }
    notify_shell();
    Ok(())
}

pub(super) fn configure(change: Option<bool>, owner: isize) -> MenuResult<MenuStatus> {
    let _guard = LOCK.try_lock().map_err(|_| "MENU_BUSY")?;
    let _apartment = Apartment::start()?;
    let manager = PackageManager::new().map_err(|_| STATUS_ERROR)?;
    let exe = manager_path()?;
    let unsigned = env!("UM_EXPLORER_UNSIGNED") == "1";
    configure_with(
        change,
        unsigned,
        || package_ready(&manager),
        || {
            if unsigned {
                package::elevate(Path::new(&exe), owner)
            } else {
                package::deploy(&manager, false)
            }
        },
        |value| set_enabled(&exe, value).map_err(|_| REG_ERROR),
        || {
            owned_key(&exe, KEY_QUERY_VALUE)
                .map(|key| key.is_some())
                .map_err(|_| REG_ERROR)
        },
    )
}

pub(super) fn deploy_unsigned() -> MenuResult<()> {
    if env!("UM_EXPLORER_UNSIGNED") != "1"
        || unsafe { windows_sys::Win32::UI::Shell::IsUserAnAdmin() } == 0
    {
        return Err(INSTALL_ERROR);
    }
    let _apartment = Apartment::start()?;
    let manager = PackageManager::new().map_err(|_| INSTALL_ERROR)?;
    if !package_ready(&manager)? {
        package::deploy(&manager, true)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_current_user_deployment_state_without_installing() {
        if !supported() {
            return;
        }
        let _apartment = Apartment::start().unwrap();
        let manager = PackageManager::new().unwrap();
        let result = package_ready(&manager);
        assert!(
            result.is_ok() || result == Err("MENU_CONFLICT"),
            "{result:?}"
        );
    }
}
