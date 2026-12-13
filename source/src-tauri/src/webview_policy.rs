use serde::Serialize;
use std::sync::LazyLock;

pub(crate) const HARDWARE_KEY: &str = "unreal-manager.hardware-acceleration.v1";

// Read once, before creating any windows. WebViews that share a profile must
// use the same settings even if the preference changes during this session.
static ACTIVE_HARDWARE: LazyLock<bool> = LazyLock::new(|| hardware_preference().unwrap_or(false));

// The builder replaces Wry's generated arguments. Retain its locked defaults
// in both modes, including autoplay, and let WebView2 select the adapter.
const WRY_DEFAULTS: &str = concat!(
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection",
    " --autoplay-policy=no-user-gesture-required",
);
const SOFTWARE_FLAGS: &str = "--disable-gpu --disable-gpu-compositing";
static SOFTWARE_ARGUMENTS: LazyLock<String> =
    LazyLock::new(|| format!("{WRY_DEFAULTS} {SOFTWARE_FLAGS}"));

fn arguments(hardware: bool) -> &'static str {
    if hardware { WRY_DEFAULTS } else { SOFTWARE_ARGUMENTS.as_str() }
}

pub(crate) fn browser_arguments() -> &'static str {
    arguments(*ACTIVE_HARDWARE)
}

pub(crate) fn configure_environment() {
    // A restarted process can inherit the previous instance's fallback flags.
    let variable = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS";
    if *ACTIVE_HARDWARE {
        std::env::remove_var(variable);
    } else {
        std::env::set_var(variable, SOFTWARE_FLAGS);
    }
}

fn hardware_preference() -> Result<bool, String> {
    Ok(crate::storage::settings_read()?.get(HARDWARE_KEY).is_some_and(|value| value == "true"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GraphicsSettings {
    hardware_acceleration: bool,
    active_hardware_acceleration: bool,
}

#[tauri::command]
pub(crate) fn graphics_settings_get() -> Result<GraphicsSettings, String> {
    Ok(GraphicsSettings {
        hardware_acceleration: hardware_preference()?,
        active_hardware_acceleration: *ACTIVE_HARDWARE,
    })
}

#[tauri::command]
pub(crate) fn graphics_settings_set(hardware_acceleration: bool) -> Result<GraphicsSettings, String> {
    let active_hardware_acceleration = *ACTIVE_HARDWARE;
    crate::storage::settings_write(HARDWARE_KEY.into(), hardware_acceleration.to_string())?;
    Ok(GraphicsSettings { hardware_acceleration, active_hardware_acceleration })
}

#[cfg(test)]
#[path = "webview_policy_tests.rs"]
mod tests;
