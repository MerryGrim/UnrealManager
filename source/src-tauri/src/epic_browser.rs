use tauri::Manager;

pub fn profile(_app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(crate::storage::root().join("Account/epic-web"))
}

pub fn restore_main(app: &tauri::AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(main) = handle.get_webview_window("main") {
            let _ = main.show();
            let _ = main.unminimize();
            let _ = main.set_focus();
        }
    });
}
