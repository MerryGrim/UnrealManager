use serde::Serialize;
use std::{fs, path::PathBuf};
#[cfg(windows)]
use winreg::{enums::*, RegKey};

const PROG_ID: &str = "UnrealManager.Project";
const OPEN: &str = r"shell\open\command";
const VERBS: [(&str, &str); 3] = [
    ("run", "--run-project"),
    ("rungenproj", "--generate-project-files"),
    ("switchversion", "--switch-project-engine"),
];
static ASSOCIATION_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssociationStatus {
    enabled: bool,
    windows_choice_required: bool,
}

fn config_path() -> PathBuf {
    crate::storage::settings().join("project-association.json")
}

fn config() -> serde_json::Value {
    fs::read(config_path())
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .filter(serde_json::Value::is_object)
        .unwrap_or_else(|| serde_json::json!({}))
}

fn save(options: &serde_json::Value) -> Result<(), String> {
    crate::storage::atomic(&config_path(), &serde_json::to_vec(options).map_err(error)?)
}

fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub(crate) fn titles(language: &str) -> [&'static str; 3] {
    match language {
        "ru" => [
            "Запустить игру",
            "Создать файлы проекта Visual Studio",
            "Сменить версию Unreal Engine…",
        ],
        "de" => [
            "Spiel starten",
            "Visual Studio-Projektdateien erstellen",
            "Unreal Engine-Version wechseln…",
        ],
        "it" => [
            "Avvia gioco",
            "Genera file di progetto di Visual Studio",
            "Cambia versione di Unreal Engine…",
        ],
        "es" => [
            "Ejecutar juego",
            "Generar archivos de proyecto de Visual Studio",
            "Cambiar versión de Unreal Engine…",
        ],
        "fr" => [
            "Lancer le jeu",
            "Générer les fichiers de projet Visual Studio",
            "Changer de version d’Unreal Engine…",
        ],
        "zh" => ["运行游戏", "生成 Visual Studio 项目文件", "切换虚幻引擎版本…"],
        "ja" => [
            "ゲームを起動",
            "Visual Studio プロジェクト ファイルを生成",
            "Unreal Engine のバージョンを切り替え…",
        ],
        "ko" => [
            "게임 실행",
            "Visual Studio 프로젝트 파일 생성",
            "언리얼 엔진 버전 변경…",
        ],
        _ => [
            "Launch game",
            "Generate Visual Studio project files",
            "Switch Unreal Engine version…",
        ],
    }
}

fn command(exe: &str, action: &str) -> String {
    format!(r#""{exe}" {action} "%1""#)
}

// Multiple portable installations may have their own "enabled" setting,
// but only the copy targeted by Explorer may migrate its existing menu.
fn owns_association(current: Option<&str>, open: Option<&str>, exe: &str) -> bool {
    current.is_some_and(|value| value.eq_ignore_ascii_case(PROG_ID))
        && open.is_some_and(|value| value.eq_ignore_ascii_case(&command(exe, "--open-project")))
}

fn remember_previous(options: &mut serde_json::Value, current: Option<&str>) {
    if !current.is_some_and(|id| id.eq_ignore_ascii_case(PROG_ID)) {
        options["previous"] = current.into();
    }
}

fn menu_changes(
    exe: &str,
    language: &str,
    mut read: impl FnMut(&str, &str) -> std::io::Result<Option<String>>,
) -> std::io::Result<Vec<(String, &'static str, String)>> {
    let mut changes = Vec::new();
    if read("shell", "")?.as_deref() != Some("open") {
        changes.push(("shell".to_owned(), "", "open".to_owned()));
    }
    for ((verb, action), title) in VERBS.into_iter().zip(titles(language)) {
        let path = format!(r"shell\{verb}");
        // Each action accepts a single descriptor. Keep the path as one quoted
        // argument even for spaces, non-ASCII names and shell metacharacters.
        for (key, name, expected) in [
            (format!(r"{path}\command"), "", command(exe, action)),
            (path.clone(), "", title.to_owned()),
            (path, "MultiSelectModel", "Single".to_owned()),
        ] {
            if read(&key, name)?.as_ref() != Some(&expected) {
                changes.push((key, name, expected));
            }
        }
    }
    Ok(changes)
}

#[cfg(windows)]
fn value(root: &RegKey, key: &str, name: &str) -> std::io::Result<Option<String>> {
    match root.open_subkey(key).and_then(|k| k.get_value(name)) {
        Ok(value) => Ok(Some(value)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

#[cfg(windows)]
fn sync_menu(program: &RegKey, exe: &str) -> Result<bool, String> {
    let changes = menu_changes(exe, crate::ui_locale::language(), |key, name| {
        value(program, key, name)
    })
    .map_err(error)?;
    for (key, name, text) in &changes {
        program
            .create_subkey(key)
            .map_err(error)?
            .0
            .set_value(name, text)
            .map_err(error)?;
    }
    Ok(!changes.is_empty())
}

#[cfg(windows)]
fn remove_menu(program: &RegKey, exe: &str) -> Result<(), String> {
    for (verb, action) in VERBS {
        let path = format!(r"shell\{verb}");
        let command_key = format!(r"{path}\command");
        if value(program, &command_key, "").map_err(error)?.as_deref() == Some(&command(exe, action)) {
            // Delete only our command and its verb. Never delete the whole ProgID:
            // Windows may still need "open" to honour a protected UserChoice.
            program.delete_subkey(&command_key).map_err(error)?;
            program.delete_subkey(&path).map_err(error)?;
        }
    }
    Ok(())
}

#[cfg(windows)]
pub(crate) fn notify_shell() {
    use windows_sys::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};
    unsafe {
        SHChangeNotify(
            SHCNE_ASSOCCHANGED as i32,
            SHCNF_IDLIST,
            std::ptr::null(),
            std::ptr::null(),
        );
    }
}

#[cfg(windows)]
fn executable() -> Result<String, String> {
    std::env::current_exe()
        .map_err(error)?
        .into_os_string()
        .into_string()
        .map_err(|_| "Не удалось прочитать путь к Unreal Manager".to_owned())
}

pub(crate) fn refresh_if_enabled() -> Result<(), String> {
    #[cfg(windows)]
    {
        let _guard = ASSOCIATION_LOCK.lock().map_err(error)?;
        if config()["enabled"] != true {
            return Ok(());
        }
        let exe = executable()?;
        let classes = RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey(r"Software\Classes")
            .map_err(error)?;
        let current = value(&classes, ".uproject", "").map_err(error)?;
        let open = value(&classes, &format!(r"{PROG_ID}\{OPEN}"), "").map_err(error)?;
        if owns_association(current.as_deref(), open.as_deref(), &exe) {
            let key = classes
                .open_subkey_with_flags(PROG_ID, KEY_READ | KEY_WRITE)
                .map_err(error)?;
            if sync_menu(&key, &exe)? {
                notify_shell();
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub fn project_association_get() -> AssociationStatus {
    let enabled = config()["enabled"].as_bool().unwrap_or(false);
    #[cfg(windows)]
    let windows_choice_required = value(
        &RegKey::predef(HKEY_CURRENT_USER),
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.uproject\UserChoice",
        "ProgId",
    )
    .ok()
    .flatten()
    .is_some_and(|id| !id.eq_ignore_ascii_case(PROG_ID));
    #[cfg(not(windows))]
    let windows_choice_required = false;
    AssociationStatus {
        enabled,
        windows_choice_required,
    }
}

#[tauri::command]
pub fn project_association_set(enabled: bool) -> Result<AssociationStatus, String> {
    #[cfg(windows)]
    {
        let _guard = ASSOCIATION_LOCK.lock().map_err(error)?;
        let mut options = config();
        let exe = executable()?;
        let classes = RegKey::predef(HKEY_CURRENT_USER)
            .create_subkey(r"Software\Classes")
            .map_err(error)?
            .0;
        let current = value(&classes, ".uproject", "").map_err(error)?;
        let open = value(&classes, &format!(r"{PROG_ID}\{OPEN}"), "").map_err(error)?;
        let owned = owns_association(current.as_deref(), open.as_deref(), &exe);
        if enabled {
            if owned && options["enabled"] == true {
                let key = classes
                    .open_subkey_with_flags(PROG_ID, KEY_READ | KEY_WRITE)
                    .map_err(error)?;
                if sync_menu(&key, &exe)? {
                    notify_shell();
                }
                return Ok(project_association_get());
            }
            remember_previous(&mut options, current.as_deref());
            save(&options)?;
            let program = classes.create_subkey(PROG_ID).map_err(error)?.0;
            program
                .set_value("", &"Unreal Engine Project — Unreal Manager")
                .map_err(error)?;
            for (path, text) in [
                ("DefaultIcon", format!(r#""{exe}",0"#)),
                (OPEN, command(&exe, "--open-project")),
            ] {
                program
                    .create_subkey(path)
                    .map_err(error)?
                    .0
                    .set_value("", &text)
                    .map_err(error)?;
            }
            sync_menu(&program, &exe)?;
            let extension = classes.create_subkey(".uproject").map_err(error)?.0;
            extension
                .create_subkey("OpenWithProgids")
                .map_err(error)?
                .0
                .set_value(PROG_ID, &"")
                .map_err(error)?;
            extension.set_value("", &PROG_ID).map_err(error)?;
        } else if owned && options["enabled"] == true {
            let program = classes
                .open_subkey_with_flags(PROG_ID, KEY_READ | KEY_WRITE)
                .map_err(error)?;
            remove_menu(&program, &exe)?;
            let extension = classes
                .open_subkey_with_flags(".uproject", KEY_SET_VALUE)
                .map_err(error)?;
            if let Some(previous) = options["previous"]
                .as_str()
                .filter(|id| !id.eq_ignore_ascii_case(PROG_ID))
            {
                extension.set_value("", &previous).map_err(error)?;
            } else {
                extension.delete_value("").map_err(error)?;
            }
        }
        options["enabled"] = enabled.into();
        save(&options)?;
        if enabled || owned {
            notify_shell();
        }
        Ok(project_association_get())
    }
    #[cfg(not(windows))]
    {
        let _ = enabled;
        Err("Поддерживается Windows".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const EXE: &str = r"D:\Проекты & Tools\Unreal Manager\unreal-manager.exe";

    #[test]
    fn project_commands_quote_executable_and_descriptor() {
        assert_eq!(
            command(EXE, "--open-project"),
            r#""D:\Проекты & Tools\Unreal Manager\unreal-manager.exe" --open-project "%1""#
        );
        let changes = menu_changes(EXE, "en", |_, _| Ok(None)).unwrap();
        for action in [
            "--run-project",
            "--generate-project-files",
            "--switch-project-engine",
        ] {
            let expected = format!(r#""{EXE}" {action} "%1""#);
            assert_eq!(
                changes
                    .iter()
                    .filter(|(key, _, value)| key.ends_with(r"\command") && *value == expected)
                    .count(),
                1
            );
        }
    }

    #[test]
    fn menu_refresh_writes_only_missing_or_changed_values() {
        let mut entries = std::collections::BTreeMap::new();
        let read = |key: &str, name: &str| (key.to_owned(), name.to_owned());
        for (key, name, text) in menu_changes(EXE, "ru", |_, _| Ok(None)).unwrap() {
            entries.insert(read(&key, name), text);
        }
        assert_eq!(entries.len(), 10);
        assert_eq!(entries[&read("shell", "")], "open");
        assert!(
            menu_changes(EXE, "ru", |k, n| Ok(entries.get(&read(k, n)).cloned()))
                .unwrap()
                .is_empty()
        );
        let changed = menu_changes(EXE, "ja", |k, n| Ok(entries.get(&read(k, n)).cloned())).unwrap();
        assert_eq!(changed.len(), 3);
        assert!(changed
            .iter()
            .all(|(key, name, _)| !key.ends_with(r"\command") && name.is_empty()));
        entries.remove(&read(r"shell\switchversion\command", ""));
        let repaired = menu_changes(EXE, "ru", |k, n| Ok(entries.get(&read(k, n)).cloned())).unwrap();
        assert_eq!(
            repaired,
            vec![(
                r"shell\switchversion\command".into(),
                "",
                command(EXE, "--switch-project-engine")
            )]
        );
    }

    #[test]
    fn only_own_command_can_migrate_and_original_prog_id_is_retained() {
        let open = command(EXE, "--open-project");
        assert!(owns_association(Some(PROG_ID), Some(&open), EXE));
        assert!(!owns_association(Some("Unreal.ProjectFile"), Some(&open), EXE));
        assert!(!owns_association(
            Some(PROG_ID),
            Some(&open),
            r"E:\OtherManager.exe"
        ));
        assert!(!owns_association(Some(PROG_ID), None, EXE));
        let mut options = serde_json::json!({});
        remember_previous(&mut options, Some("Unreal.ProjectFile"));
        remember_previous(&mut options, Some(PROG_ID));
        assert_eq!(options["previous"], "Unreal.ProjectFile");
        remember_previous(&mut options, None);
        assert!(options["previous"].is_null());
    }
}
