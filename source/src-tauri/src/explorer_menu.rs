//! The Win11 menu is independent of the .uproject file association. Only an
//! explicit opt-in may install the embedded package or bind it to this copy.
use serde::Serialize;

#[cfg(all(windows, target_arch = "x86_64"))]
mod native;

type MenuResult<T> = Result<T, &'static str>;

#[derive(Default, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuStatus {
    supported: bool,
    enabled: bool,
    installed: bool,
    requires_admin: bool,
}

#[tauri::command]
pub async fn explorer_menu_get() -> MenuResult<MenuStatus> {
    run(None, 0).await
}

#[tauri::command]
pub async fn explorer_menu_set(window: tauri::Window, enabled: bool) -> MenuResult<MenuStatus> {
    #[cfg(windows)]
    let owner = window.hwnd().map_err(|_| "MENU_STATUS_ERROR")?.0 as isize;
    #[cfg(not(windows))]
    let owner = 0;
    run(Some(enabled), owner).await
}

async fn run(change: Option<bool>, owner: isize) -> MenuResult<MenuStatus> {
    #[cfg(all(windows, target_arch = "x86_64"))]
    if native::supported() {
        return tauri::async_runtime::spawn_blocking(move || native::configure(change, owner))
            .await
            .map_err(|_| "MENU_STATUS_ERROR")?;
    }
    if change.is_some() {
        return Err("MENU_UNSUPPORTED");
    }
    Ok(MenuStatus::default())
}

pub fn install_embedded_package() -> MenuResult<()> {
    #[cfg(all(windows, target_arch = "x86_64"))]
    if native::supported() {
        return native::deploy_unsigned();
    }
    Err("MENU_UNSUPPORTED")
}

pub(crate) fn refresh_labels() {
    #[cfg(all(windows, target_arch = "x86_64"))]
    let _ = native::refresh_labels();
}

// Never advertise success from an installer exit code alone. In particular,
// an elevation prompt may have been answered using another account.
#[cfg(any(test, all(windows, target_arch = "x86_64")))]
fn configure_with(
    change: Option<bool>,
    unsigned: bool,
    mut installed: impl FnMut() -> MenuResult<bool>,
    deploy: impl FnOnce() -> MenuResult<()>,
    mut set_enabled: impl FnMut(bool) -> MenuResult<()>,
    enabled: impl FnOnce() -> MenuResult<bool>,
) -> MenuResult<MenuStatus> {
    if change == Some(false) {
        set_enabled(false)?;
    }
    let mut ready = installed()?;
    if change == Some(true) {
        if !ready {
            deploy()?;
            ready = installed()?;
            if !ready {
                return Err("MENU_INSTALL_FAILED");
            }
        }
        set_enabled(true)?;
    }
    Ok(MenuStatus {
        supported: true,
        enabled: ready && enabled()?,
        installed: ready,
        requires_admin: unsigned && !ready,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn read_only_checks_never_prompt_or_change_settings() {
        for unsigned in [true, false] {
            let state = configure_with(
                None,
                unsigned,
                || Ok(false),
                || panic!(),
                |_| panic!(),
                || Ok(true),
            )
            .unwrap();
            assert!(!state.enabled && !state.installed);
            assert_eq!(state.requires_admin, unsigned);
        }
    }

    #[test]
    fn only_first_opt_in_installs_and_disable_keeps_the_package() {
        let ready = Cell::new(false);
        let active = Cell::new(false);
        let runs = Cell::new(0);
        for value in [true, false, true] {
            let state = configure_with(
                Some(value),
                true,
                || Ok(ready.get()),
                || {
                    runs.set(runs.get() + 1);
                    ready.set(true);
                    Ok(())
                },
                |new| {
                    active.set(new);
                    Ok(())
                },
                || Ok(active.get()),
            )
            .unwrap();
            assert_eq!(state.enabled, value);
            assert!(state.installed && !state.requires_admin);
        }
        assert_eq!(runs.get(), 1);
    }

    #[test]
    fn failure_or_cancellation_never_activates_commands() {
        for result in [Err("MENU_CANCELLED"), Err("MENU_INSTALL_FAILED"), Ok(())] {
            let err = configure_with(
                Some(true),
                true,
                || Ok(false),
                || result,
                |_| panic!(),
                || panic!(),
            )
            .unwrap_err();
            assert_eq!(err, result.err().unwrap_or("MENU_INSTALL_FAILED"));
        }
        let err = configure_with(
            Some(true),
            false,
            || Err("MENU_CONFLICT"),
            || panic!(),
            |_| panic!(),
            || panic!(),
        )
        .unwrap_err();
        assert_eq!(err, "MENU_CONFLICT");
    }
}
