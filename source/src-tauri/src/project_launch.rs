//! Common path for Explorer and project tiles. Never use ShellExecute on a
//! .uproject here: our own association could call straight back into us.
use crate::{engine_discovery, project_descriptor, project_dialog, project_registry};
use std::{
    ffi::{OsStr, OsString},
    path::{Path, PathBuf},
    process::Command,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Action {
    Open,
    Game,
    Generate,
    Switch,
}

fn request(
    mode: Option<&OsStr>,
    args: &mut impl Iterator<Item = OsString>,
) -> Option<Result<(Action, PathBuf), String>> {
    let mode = mode?;
    let (action, path) = match mode.to_str() {
        Some("--open-project") => (Action::Open, args.next()),
        Some("--run-project") => (Action::Game, args.next()),
        Some("--generate-project-files") => (Action::Generate, args.next()),
        Some("--switch-project-engine") => (Action::Switch, args.next()),
        // Windows "Open with" and dragging a project onto the EXE supply a bare path.
        _ if Path::new(mode)
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("uproject")) =>
        {
            (Action::Open, Some(mode.to_owned()))
        }
        _ => return None,
    };
    Some(match (path, args.next()) {
        (Some(file), None) => Ok((action, PathBuf::from(file))),
        _ => Err("Укажите один файл проекта .uproject".into()),
    })
}

pub fn handle_project_command(
    mode: Option<&OsStr>,
    args: &mut impl Iterator<Item = OsString>,
) -> Option<i32> {
    let request = request(mode, args)?;
    let result = request.and_then(|(action, path)| execute(action, &path, 0));
    Some(match result {
        Ok(_) => 0,
        Err(message) => {
            project_dialog::error(&message);
            1
        }
    })
}

#[derive(Debug)]
struct Engine {
    root: PathBuf,
    version: (u32, u32, u32),
    branch: String,
    aliases: Vec<String>,
}

impl Engine {
    fn installed(root: PathBuf, custom: &[(String, PathBuf)]) -> Option<Self> {
        if !root.is_absolute() || root.join(".um-engine-update.json").exists() {
            return None;
        }
        let version = engine_discovery::installed_version(&root)?;
        let key = project_registry::path_key(&root);
        let aliases = custom
            .iter()
            .filter(|(name, path)| !name.is_empty() && project_registry::path_key(path) == key)
            .map(|(name, _)| name.clone())
            .collect();
        Some(Self {
            root,
            version,
            branch: format!("{}.{}", version.0, version.1),
            aliases,
        })
    }

    fn id(&self) -> &str {
        self.aliases.first().unwrap_or(&self.branch)
    }

    fn label(&self) -> String {
        let (a, b, c) = self.version;
        format!("UE {a}.{b}.{c}\n{}", self.root.display())
    }

    fn check(&self) -> Result<(), String> {
        if self.root.join(".um-engine-update.json").exists()
            || engine_discovery::installed_version(&self.root) != Some(self.version)
        {
            return Err(
                "Установка Unreal Engine изменилась или обновление ещё не завершено.".into(),
            );
        }
        Ok(())
    }
}

// Compare associations to installed engines only. A project can never provide
// an executable path. An unknown version must not silently upgrade the project.
fn matched(engines: &[Engine], id: &str) -> Option<usize> {
    fn unique(mut items: impl Iterator<Item = usize>) -> Option<usize> {
        let first = items.next()?;
        items.next().is_none().then_some(first)
    }
    let indices = || 0..engines.len();
    if id.is_empty() {
        return None;
    }
    if let Some(index) = unique(indices().filter(|&i| {
        engines[i]
            .aliases
            .iter()
            .any(|alias| alias.eq_ignore_ascii_case(id))
    })) {
        return Some(index);
    }
    let matches = |&i: &usize| {
        let e = &engines[i];
        e.branch == id || format!("{}.{}", e.branch, e.version.2) == id
    };
    // A registered custom build and a Launcher build may share the same
    // major.minor. Prefer the latter for a numeric association.
    unique(
        indices()
            .filter(matches)
            .filter(|&i| engines[i].aliases.is_empty()),
    )
    .or_else(|| unique(indices().filter(matches)))
}

fn select(
    action: Action,
    current: &str,
    engines: &[Engine],
    prompt: impl FnOnce(Option<usize>) -> Result<Option<usize>, String>,
) -> Result<Option<usize>, String> {
    let exact = matched(engines, current);
    if action != Action::Switch {
        if exact.is_some() {
            return Ok(exact);
        }
        if current.is_empty() && engines.len() == 1 {
            return Ok(Some(0));
        }
    }
    prompt(exact)
}

fn command(engine: &Engine, action: Action, project: &Path) -> Result<Command, String> {
    let bin = engine.root.join("Engine/Binaries");
    let exe = match action {
        Action::Open | Action::Game => {
            let name = if engine.version.0 < 5 {
                "UE4Editor.exe"
            } else {
                "UnrealEditor.exe"
            };
            bin.join("Win64").join(name)
        }
        Action::Generate => [
            bin.join("DotNET/UnrealBuildTool/UnrealBuildTool.exe"),
            bin.join("DotNET/UnrealBuildTool.exe"),
        ]
        .into_iter()
        .find(|p| p.is_file())
        .ok_or("Не найден UnrealBuildTool.exe. Проверьте компоненты движка.")?,
        Action::Switch => return Err("При смене версии запуск не требуется.".into()),
    };
    crate::vault::no_links(&exe)?;
    if !exe.is_file() {
        return Err(format!("Не найден файл {}", exe.display()));
    }
    let mut cmd = Command::new(exe);
    cmd.current_dir(&engine.root);
    if action == Action::Generate {
        let mut arg = OsString::from("-project=");
        arg.push(project);
        cmd.arg("-projectfiles").arg(arg).arg("-game");
        if engine
            .root
            .join("Engine/Build/InstalledBuild.txt")
            .is_file()
            || engine.aliases.is_empty()
        {
            cmd.arg("-rocket");
        }
        cmd.arg("-progress");
    } else {
        cmd.arg(project);
        if action == Action::Game {
            cmd.arg("-game");
        }
    }
    Ok(cmd)
}

fn dialog_language(owner: isize) -> String {
    if owner != 0 {
        return crate::ui_locale::language().into();
    }
    if let Ok(saved) = crate::storage::settings_read() {
        if let Some(lang) = saved
            .get("unreal-manager.language.v1")
            .filter(|l| l.as_str() != "system")
        {
            return lang.clone();
        }
    }
    #[cfg(windows)]
    {
        #[link(name = "kernel32")]
        extern "system" {
            fn GetUserDefaultUILanguage() -> u16;
        }
        // The low ten bits hold the primary Windows language ID.
        match unsafe { GetUserDefaultUILanguage() } & 0x3ff {
            0x19 => "ru",
            0x07 => "de",
            0x10 => "it",
            0x0a => "es",
            0x0c => "fr",
            0x04 => "zh",
            0x11 => "ja",
            0x12 => "ko",
            _ => "en",
        }
        .into()
    }
    #[cfg(not(windows))]
    {
        "en".into()
    }
}

fn execute(action: Action, path: &Path, owner: isize) -> Result<Option<String>, String> {
    let descriptor = project_descriptor::read(path)?;
    let current = descriptor.association.as_deref().unwrap_or("").trim();
    let custom = engine_discovery::custom_builds();
    let engines: Vec<_> = engine_discovery::scan()
        .into_iter()
        .filter_map(|install| Engine::installed(PathBuf::from(install.path), &custom))
        .collect();
    let which = select(action, current, &engines, |selected| {
        let labels: Vec<_> = engines.iter().map(Engine::label).collect();
        project_dialog::choose(
            owner,
            path,
            current,
            action == Action::Switch,
            &labels,
            selected,
            &dialog_language(owner),
        )
    })?;
    let Some(index) = which else {
        return Ok(None);
    };
    let engine = engines.get(index).ok_or("Выберите установленный движок.")?;
    engine.check()?;
    if action == Action::Switch {
        if matched(&engines, current) == Some(index) {
            return Ok(descriptor.association);
        }
        let next = engine.id();
        if matched(&engines, next) != Some(index) {
            return Err("У нескольких установок один идентификатор. Зарегистрируйте отдельную сборку через UnrealVersionSelector.".into());
        }
        project_descriptor::switch(path, &descriptor, next)?;
        return Ok(Some(next.into()));
    }
    let mut cmd = command(engine, action, path)?;
    if action == Action::Generate {
        let status = cmd.status().map_err(|e| format!("UnrealBuildTool: {e}"))?;
        if !status.success() {
            return Err(format!(
                "UnrealBuildTool не создал файлы проекта ({status})."
            ));
        }
    } else {
        cmd.spawn()
            .map_err(|e| format!("{}: {e}", cmd.get_program().to_string_lossy()))?;
    }
    Ok(None)
}

async fn from_tile(
    window: tauri::Window,
    path: String,
    action: Action,
) -> Result<Option<String>, String> {
    #[cfg(windows)]
    let owner = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    #[cfg(not(windows))]
    let owner = 0;
    tauri::async_runtime::spawn_blocking(move || execute(action, Path::new(&path), owner))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn launch_project(window: tauri::Window, path: String) -> Result<(), String> {
    from_tile(window, path, Action::Open).await.map(|_| ())
}

#[tauri::command]
pub async fn run_project_game(window: tauri::Window, path: String) -> Result<(), String> {
    from_tile(window, path, Action::Game).await.map(|_| ())
}

#[tauri::command]
pub async fn generate_project_files(window: tauri::Window, path: String) -> Result<(), String> {
    from_tile(window, path, Action::Generate).await.map(|_| ())
}

#[tauri::command]
pub async fn switch_project_engine(
    window: tauri::Window,
    path: String,
) -> Result<Option<String>, String> {
    from_tile(window, path, Action::Switch).await
}

#[cfg(test)]
mod tests;
