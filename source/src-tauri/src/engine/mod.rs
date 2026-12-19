use crate::vault::{hash_file, no_links, relative};
use egs_api::api::types::download_manifest::{DownloadManifest, FileManifestList};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
};
pub mod install;
pub(crate) mod queue;
pub mod delete;
mod manifest;
mod prerequisites;
mod scan_storage;
mod access;
pub mod resume;
pub mod location;

#[derive(Default)]
pub struct EngineState {
    plan: Mutex<Option<Plan>>,
    queue: queue::Queue,
    pub active: AtomicBool,
    pub(crate) cancel: std::sync::Arc<AtomicBool>,
    pub(crate) paused: std::sync::Arc<AtomicBool>,
    pause_available: AtomicBool,
    stoppable_task: Mutex<Option<String>>,
    pub(crate) suspend: std::sync::Arc<AtomicBool>,
    pub(crate) resumable: AtomicBool,
}
impl EngineState {
    fn check_draft_path(&self, path: &str) -> Result<(), String> {
        if self.active.load(Ordering::SeqCst) && !self.queue.running(None) {
            return Err("Дождитесь текущей операции с движком".into());
        }
        self.queue.check_path(path)
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineRelease {
    app_name: String,
    version: String,
    build: String,
    #[serde(default="unknown_channel")]
    channel: String,
    installed: Vec<Installed>,
}
fn unknown_channel()->String{"unknown".into()}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    path: String,
    build: String,
    version: String,
    update_available: bool,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Component {
    tag: String,
    label: String,
    bytes: u64,
    selected: bool,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub id: String,
    app_name: String,
    build: String,
    path: String,
    update: bool,
    #[serde(default)]
    verify: bool,
    components: Vec<Component>,
    bytes: u64,
    download_bytes: u64,
    changed: usize,
    added: usize,
    removed: usize,
    required_bytes: u64,
    free_bytes: u64,
    conflicts: Vec<String>,
}
#[derive(Clone, Serialize, Deserialize)]
struct Plan {
    #[serde(default)]
    resume_stage: Option<PathBuf>,
    catalog_item_id: Option<String>,
    remove_unselected: bool,
    source_base: String,
    info: Preview,
    raw: Vec<u8>,
    #[serde(with="resume::snapshot_files")]
    files: BTreeMap<String, FileManifestList>,
    #[serde(with="resume::snapshot_files")]
    old: BTreeMap<String, FileManifestList>,
    item: Option<(PathBuf, serde_json::Value)>,
    chunk_sizes: BTreeMap<String, u64>,
    tags: BTreeMap<String, Vec<String>>,
}
fn io(e: std::io::Error) -> String {
    format!("Ошибка файловой системы: {e}")
}
pub(crate) fn package_content_kind(raw:&[u8])->Result<String,String>{
    Ok(crate::content_kind::from_paths("Asset",manifest::package_filenames(raw)?))
}

pub(crate) fn parse(raw: &[u8]) -> Result<DownloadManifest, String> {
    manifest::tags(raw)?;
    let (app, build) = manifest::identity(raw)?;
    let mut m = std::panic::catch_unwind(|| DownloadManifest::parse(raw.to_vec()))
        .ok()
        .flatten()
        .ok_or("Не удалось прочитать манифест движка")?;
    if m.app_name_string != app {
        return Err("Повреждена идентификация движка".into());
    }
    // egs-api 0.14 overwrites BuildVersion with BuildId in v1 metadata.
    m.build_version_string = build;
    Ok(m)
}

pub(crate) fn parse_vault_manifest(raw: &[u8]) -> Result<DownloadManifest, String> {
    let raw = raw.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(raw);
    if raw.iter().find(|byte| !byte.is_ascii_whitespace()) != Some(&b'{') {
        return parse(raw);
    }
    // Old Marketplace packs use JSON BuildPatch manifests. Validate file paths
    // and rule out symlinks before parsing their chunk tables.
    manifest::json_package_filenames(raw)?;
    std::panic::catch_unwind(|| DownloadManifest::parse(raw.to_vec()))
        .ok()
        .flatten()
        .ok_or_else(|| "Не удалось прочитать манифест пакета Epic".into())
}

fn same_installation_path(a:&str,b:&str)->bool {
    fn normalized(p:&str)->String {let p=p.replace('/',"\\");let unc=p.starts_with("\\\\");let parts=p.split('\\').filter(|s|!s.is_empty()).collect::<Vec<_>>().join("\\");if unc{format!("\\\\{parts}")}else{parts}}
    normalized(a).eq_ignore_ascii_case(&normalized(b))
}

#[cfg(test)]
mod path_tests {
    #[test]
    fn epic_and_scanner_paths_match_separators_case_and_trailing_slash() {
        assert!(super::same_installation_path(r"X:\Fixture\Engines\UE_5.8", "x:/Fixture/Engines/UE_5.8/"));
        assert!(!super::same_installation_path(r"X:\Fixture\Engines\UE_5.8", "X:/Fixture/Engines/UE_5.7"));
        assert!(super::same_installation_path(r"X:\\Fixture\\Engines\\UE_5.8", "X:/Fixture/Engines/UE_5.8"));
    }
}

fn items() -> Vec<(PathBuf, serde_json::Value)> {
    let root =
        PathBuf::from(std::env::var_os("PROGRAMDATA").unwrap_or_else(|| "C:\\ProgramData".into()))
            .join("Epic/EpicGamesLauncher/Data/Manifests");
    fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            if p.extension()?.to_str()? != "item" {
                return None;
            }
            let v: serde_json::Value = serde_json::from_slice(&fs::read(&p).ok()?).ok()?;
            if v["CatalogNamespace"] != "ue" || !v["AppName"].as_str()?.starts_with("UE_") {
                return None;
            }
            Some((p, v))
        })
        .collect()
}
fn version(root: &Path) -> Result<(String, String), String> {
    no_links(&root.join("Engine/Build/Build.version"))?;
    let v: serde_json::Value =
        serde_json::from_slice(&fs::read(root.join("Engine/Build/Build.version")).map_err(io)?)
            .map_err(|_| "Не удалось прочитать версию движка")?;
    let n = |k: &str| v[k].as_u64().ok_or("Некорректная версия движка");
    Ok((
        format!(
            "{}.{}.{}",
            n("MajorVersion")?,
            n("MinorVersion")?,
            n("PatchVersion")?
        ),
        n("Changelist")?.to_string(),
    ))
}
fn newer(current: &str, latest: &str) -> bool {
    let cl = |s: &str| {
        s.split('-')
            .nth(1)
            .and_then(|s| s.split('+').next())
            .and_then(|s| s.parse::<u64>().ok())
    };
    matches!((cl(current),cl(latest)),(Some(a),Some(b)) if b>a)
}
fn cached_catalog(path: &Path) -> Vec<EngineRelease> {
    let mut releases=fs::read(path).ok().and_then(|raw| serde_json::from_slice::<Vec<EngineRelease>>(&raw).ok()).unwrap_or_default();
    let channels=crate::release_channel::Cache::read(&path.with_file_name("engine-channels.json"));
    for release in &mut releases {
        // Re-evaluate old unknown results before the first online refresh.
        let explicit=channels.offline_channel(&release.app_name,&release.build);
        if explicit=="preview" || (explicit=="stable" && release.channel!="preview") {release.channel=explicit.into();}
        else if !matches!(release.channel.as_str(),"stable"|"preview"|"unknown") {release.channel="unknown".into();}
    }
    releases
}
fn save_catalog(path: &Path, releases: &[EngineRelease]) -> Result<(), String> {
    fs::create_dir_all(path.parent().ok_or("Некорректный путь кэша")?).map_err(io)?;
    let tmp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    fs::write(&tmp, serde_json::to_vec(releases).map_err(|e| e.to_string())?).map_err(io)?;
    fs::rename(&tmp, path).map_err(io)
}
#[tauri::command]
pub async fn engine_catalog(
    app: tauri::AppHandle,
    epic: tauri::State<'_, crate::epic::EpicState>,
    cached_only: Option<bool>,
) -> Result<Vec<EngineRelease>, String> {
    let _cache_guard=crate::storage::CACHE_ACCESS.read().await;
    let cache = &crate::storage::cache().join("engines.json");
    let mut releases = if cached_only.unwrap_or(false) {
        cached_catalog(cache)
    } else {
        let mut fresh = Vec::new();
        let assets=crate::epic::engine_assets(&app,&epic).await?;
        let channels=crate::epic::engine_release_channels(&app,&epic,&assets).await;
        for a in assets {
            let channel=channels.get(&crate::release_channel::fingerprint(&a)).cloned().unwrap_or_else(||"unknown".into());
            fresh.push(EngineRelease {
                version: a.app_name.trim_start_matches("UE_").into(),
                app_name: a.app_name,
                build: a.build_version,
                channel,
                installed: Vec::new(),
            });
        }
        // Only public catalogue information is persisted; installation state is read locally.
        let _ = save_catalog(cache, &fresh);
        fresh
    };
    let local = crate::scan_engines();
    let items = items();
    for release in &mut releases {
        release.installed = local.iter().filter(|e| e.version == release.version).filter_map(|e| {
            let (v, cl) = version(Path::new(&e.path)).ok()?;
            let build = items.iter().find(|(_, i)| i["InstallLocation"].as_str().is_some_and(|p| same_installation_path(p,&e.path)))
                .and_then(|(_, i)| i["AppVersionString"].as_str()).map(str::to_owned).unwrap_or(format!("{v}-{cl}"));
            Some(Installed {path:e.path.clone(),version:v,update_available:newer(&build,&release.build),build})
        }).collect();
    }
    releases.sort_by_key(|a| {
        let mut n = a.version.split('.').map(|x| x.parse::<u32>().unwrap_or(0));
        std::cmp::Reverse((n.next().unwrap_or(0), n.next().unwrap_or(0)))
    });
    Ok(releases)
}

fn label(tag: &str) -> String {
    match tag {
        "editor_symbols" => "Отладочные символы",
        "engine_source" => "Исходный код",
        "templates" => "Шаблоны проектов",
        "metahuman_content" => "MetaHuman",
        _ => tag.strip_prefix("platform_").unwrap_or(tag),
    }
    .into()
}
fn target(path: &str) -> Result<PathBuf, String> {
    let root = PathBuf::from(path);
    if !root.is_absolute()
        || root.parent().is_none()
        || root
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err("Выберите полный путь к папке движка".into());
    }
    no_links(&root)?;
    Ok(root)
}
#[cfg(windows)]
pub(crate) fn free(root: &Path) -> Result<u64, String> {
    use std::os::windows::ffi::OsStrExt;
    let mut p = root;
    while !p.exists() {
        p = p.parent().ok_or("Диск не найден")?;
    }
    let s: Vec<u16> = p.as_os_str().encode_wide().chain([0]).collect();
    let mut available = 0u64;
    let ok = unsafe {
        windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(
            s.as_ptr(),
            &mut available,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    if ok == 0 {
        Err("Не удалось проверить свободное место".into())
    } else {
        Ok(available)
    }
}
#[cfg(not(windows))]
pub(crate) fn free(_: &Path) -> Result<u64, String> {
    Err("Поддерживается Windows".into())
}
#[tauri::command]
pub async fn engine_prepare(
    app: tauri::AppHandle,
    epic: tauri::State<'_, crate::epic::EpicState>,
    state: tauri::State<'_, EngineState>,
    app_name: String,
    path: String,
    selected: Option<Vec<String>>,
    update: bool,
    modify: Option<bool>,
) -> Result<Preview, String> {
    let _update_operation=crate::app_updates::operation()?;
    state.check_draft_path(&path)?;
    let modify = modify.unwrap_or(false);
    if modify && !update { return Err("Установленный движок не найден. Повторите сканирование.".into()); }
    let root = target(&path)?;
    let item = items().into_iter().find(|(_, v)| {
        v["InstallLocation"]
            .as_str()
            .is_some_and(|p| same_installation_path(p,&path))
    });
    let installed = root.join("Engine/Build/Build.version").is_file();
    if update && !installed {
        return Err("Установленный движок не найден. Повторите сканирование.".into());
    }
    if root.join(".um-engine-update.json").exists() {
        return Err("Предыдущая установка не завершена. Сначала продолжите или восстановите её.".into());
    }
    if installed {
        let (v, _) = version(&root)?;
        if !v.starts_with(&format!("{}.", app_name.trim_start_matches("UE_"))) {
            return Err("Новая номерная версия устанавливается в отдельную папку".into());
        }
        if item.as_ref().is_some_and(|(_, i)| i["AppName"] != app_name) {
            return Err("Папка зарегистрирована для другой версии движка".into());
        }
    } else if root.exists() && fs::read_dir(&root).map_err(io)?.next().is_some() {
        return Err("Для новой версии выберите пустую папку".into());
    }
    let cached = if selected.is_some() {
        state
            .plan
            .lock()
            .map_err(|_| "Ошибка состояния")?
            .as_ref()
            .filter(|p| p.info.app_name == app_name && p.info.path.eq_ignore_ascii_case(&path))
            .map(|p| (p.raw.clone(), p.source_base.clone(),p.catalog_item_id.clone()))
    } else {
        None
    };
    let (raw, base,catalog_item_id) = match cached {
        Some(v) => v,
        None => crate::epic::engine_manifest(&app, &epic, &app_name).await?,
    };
    let plan = tauri::async_runtime::spawn_blocking(move || {
        if modify {
            let (_, build) = manifest::identity(&raw)?;
            let (installed_version, changelist) = version(&root)?;
            if !same_build(&build, &installed_version, &changelist) {
                return Err("Для изменения компонентов сначала обновите движок до доступной сборки.".into());
            }
        }
        let mut plan = prepare(root.clone(), item, raw, base, app_name, selected)?;
        plan.catalog_item_id=catalog_item_id;
        plan.remove_unselected = modify;
        if modify {
            plan.info.removed = plan.old.keys().filter(|n| !plan.files.contains_key(*n) && root.join(n).is_file()).count();
        }
        Ok::<_, String>(plan)
    })
    .await
    .map_err(|_| "Подготовка прервана")??;
    let info = plan.info.clone();
    *state.plan.lock().map_err(|_| "Ошибка состояния")? = Some(plan);
    Ok(info)
}
fn same_build(build: &str, version: &str, changelist: &str) -> bool {
    build.split_once('-').is_some_and(|(v, rest)| v == version && rest.split('+').next() == Some(changelist))
}
fn validate_installed_build(root:&Path,app_name:&str,build:&str)->Result<bool,String>{
    let (installed,changelist)=version(root)?;
    let current=semver::Version::parse(&installed).map_err(|_|"Некорректная версия движка")?;
    let (release,rest)=build.split_once('-').ok_or("Некорректная сборка манифеста")?;
    let latest=semver::Version::parse(release).map_err(|_|"Некорректная версия манифеста")?;
    let latest_cl=rest.split('+').next().and_then(|s|s.parse::<u64>().ok()).ok_or("Некорректная сборка манифеста")?;
    let current_cl=changelist.parse::<u64>().map_err(|_|"Некорректная сборка движка")?;
    if format!("UE_{}.{}",current.major,current.minor)!=app_name || current.major!=latest.major || current.minor!=latest.minor {
        return Err("Новая номерная версия устанавливается в отдельную папку".into());
    }
    if current>latest || (current==latest && current_cl>latest_cl) {
        return Err("Установленная сборка новее доступной. Понижение версии запрещено.".into());
    }
    Ok(same_build(build,&installed,&changelist))
}
fn preview_build(build:&str)->bool{
    let app=build.split_once('-').and_then(|(version,_)|semver::Version::parse(version).ok()).map(|v|format!("UE_{}.{}",v.major,v.minor)).unwrap_or_default();
    match crate::release_channel::classify(&app,build,"",None) {
        "preview" => true,
        _ => crate::release_channel::Cache::read(&crate::storage::cache().join("engine-channels.json"))
            .published_preview(build),
    }
}
fn workspace_reserve(verify:bool,raw_size:usize,has_file_work:bool)->u64{
    if verify && !has_file_work {
        // A verification-only run needs durable task/manifest metadata, not a
        // gigabyte of assembly space. Keep a bounded metadata allowance.
        (raw_size as u64).saturating_mul(4).saturating_add(16*1024*1024)
    }else{1024*1024*1024}
}
fn prepare(
    root: PathBuf,
    item: Option<(PathBuf, serde_json::Value)>,
    raw: Vec<u8>,
    base: String,
    app_name: String,
    selected: Option<Vec<String>>,
) -> Result<Plan, String> {
    let tags = manifest::tags(&raw)?;
    let mut m = parse(&raw)?;
    if m.app_name_string != app_name || m.b_is_file_data {
        return Err("Неподходящий манифест движка".into());
    }
    let installed=root.join("Engine/Build/Build.version").is_file();
    let verify=if installed {validate_installed_build(&root,&app_name,&m.build_version_string)?}else{false};
    if installed && item.as_ref().and_then(|(_,item)|item["AppVersionString"].as_str()).is_some_and(|build|preview_build(build)!=preview_build(&m.build_version_string)) {
        return Err("Предварительная и стабильная сборки устанавливаются в отдельные папки".into());
    }
    m.custom_fields
        .get_or_insert_with(Default::default)
        .insert("SourceURL".into(), base.trim_end_matches('/').into());
    let own = if root.join(".egstore/um-install.json").is_file() {
        let p = root.join(".egstore/um-install.json");
        no_links(&p)?;
        serde_json::from_slice::<serde_json::Value>(&fs::read(p).map_err(io)?).ok()
    } else {
        None
    };
    let old_path = item
        .as_ref()
        .and_then(|(_, v)| v["CompleteManifestPath"].as_str())
        .or_else(|| own.as_ref().and_then(|v| v["manifest"].as_str()));
    let mut installed_tags = None;
    // Launcher state may disappear with Windows while the engine remains on a
    // different volume. Missing metadata is not evidence that its folder is empty.
    let old_manifest=old_path.and_then(|p|{
        let p = PathBuf::from(p);
        no_links(&p).ok()?;
        let bytes=fs::read(p).ok()?;
        Some((parse(&bytes).ok()?,bytes))
    });
    let old = if let Some((old,bytes)) = old_manifest {
        if let Some((_, ref item)) = item {
            let old_tags=manifest::tags(&bytes)?;
            installed_tags=item["InstallSize"].as_u64().and_then(|size|infer_components(&old,&old_tags,size).ok());
        }
        if old.app_name_string != app_name {
            return Err("Исходный манифест другой версии".into());
        }
        if newer(&m.build_version_string, &old.build_version_string) {
            return Err("Установленная сборка новее доступной. Понижение версии запрещено.".into());
        }
        if preview_build(&old.build_version_string)!=preview_build(&m.build_version_string) {
            return Err("Предварительная и стабильная сборки устанавливаются в отдельные папки".into());
        }
        old.file_manifest_list
            .into_iter()
            .map(|f| (f.filename.clone(), f))
            .collect()
    } else {
        if installed && !verify {
            return Err("Для обновления этой сборки нужен её исходный манифест. Подключите установленный движок отдельно или выберите папку с точно такой же доступной сборкой для проверки.".into());
        }
        BTreeMap::<String, FileManifestList>::new()
    };
    let mut components: BTreeMap<String, Component> = BTreeMap::new();
    let files: BTreeMap<_, _> = m.files().into_iter().collect();
    let mut seen = BTreeSet::new();
    if files.len() != m.file_manifest_list.len() || files.len() != tags.len() {
        return Err("Неполный манифест движка".into());
    }
    for original in &m.file_manifest_list {
        if files
            .get(&original.filename)
            .is_none_or(|f| f.file_chunk_parts.len() != original.file_chunk_parts.len())
        {
            return Err("Нет адресов всех блоков движка".into());
        }
    }
    for (name, f) in &files {
        relative(name)?;
        if !seen.insert(name.to_lowercase())
            || f.file_hash.len() != 40
            || !f.file_hash.bytes().all(|c| c.is_ascii_hexdigit())
        {
            return Err("Некорректный список файлов".into());
        }
        for part in &f.file_chunk_parts {
            if part.link.as_ref().is_none_or(|u| u.scheme() != "https")
                || part.offset + part.size > 64 * 1024 * 1024
            {
                return Err("Некорректный блок движка".into());
            }
        }
        for tag in tags.get(name).ok_or("Неполный список компонентов")? {
            let c = components.entry(tag.clone()).or_insert(Component {
                tag: tag.clone(),
                label: label(tag),
                bytes: 0,
                selected: false,
            });
            c.bytes += f.size() as u64;
        }
    }
    if let Some(ref selection) = selected {
        for t in selection {
            if !components.contains_key(t) {
                return Err("Компонент не найден в манифесте".into());
            }
        }
        for c in components.values_mut() {
            c.selected = selection.contains(&c.tag);
        }
    } else if let Some(saved) = own.as_ref().and_then(|own|own["tags"].as_array()) {
        for c in components.values_mut() {
            c.selected = saved.iter().any(|t| t.as_str() == Some(&c.tag));
        }
    } else if let Some(ref tags) = installed_tags {
        for c in components.values_mut() {
            c.selected = tags.contains(&c.tag);
        }
    } else {
        for c in components.values_mut() {
            c.selected = matches!(c.tag.as_str(), "engine_source" | "templates");
        }
    }
    let chosen: BTreeSet<_> = components
        .values()
        .filter(|c| c.selected)
        .map(|c| c.tag.clone())
        .collect();
    let mut changed = 0;
    let mut added = 0;
    let mut bytes = 0;
    let mut chunks = BTreeMap::new();
    let conflicts = Vec::new();
    let mut selected_files = BTreeMap::new();
    for (name, f) in files {
        let ts = &tags[&name];
        if !ts.is_empty() && !ts.iter().any(|t| chosen.contains(t)) {
            continue;
        }
        let current = old.get(&name);
        // During adoption every present file is read and compared before any
        // writes. Unknown mismatches remain conflicts, not automatic overwrites;
        // the preview therefore counts missing files as the required download.
        let present=root.join(&name).is_file();
        let different = !present || (!verify && current.is_none_or(|o| o.file_hash != f.file_hash));
        if different {
            if current.is_some() {
                changed += 1
            } else {
                added += 1
            };
            bytes += f.size() as u64;
            for part in &f.file_chunk_parts {
                chunks.insert(
                    part.guid.clone(),
                    m.chunk_filesize_list
                        .get(&part.guid)
                        .copied()
                        .unwrap_or(64 * 1024 * 1024) as u64,
                );
            }
        }
        selected_files.insert(name, f);
    }
    let removed = old
        .keys()
        .filter(|n| !tags.contains_key(*n) && root.join(n).is_file())
        .count();
    let download_bytes = chunks.values().sum();
    let required_bytes = bytes + download_bytes + workspace_reserve(verify,raw.len(),bytes>0||download_bytes>0);
    let free_bytes = free(&root)?;
    let info = Preview {
        id: uuid::Uuid::new_v4().to_string(),
        app_name,
        build: m.build_version_string,
        path: root.to_string_lossy().into_owned(),
        update: installed,
        verify,
        components: components.into_values().collect(),
        bytes,
        download_bytes,
        changed,
        added,
        removed,
        required_bytes,
        free_bytes,
        conflicts,
    };
    Ok(Plan {
        resume_stage: None,
        catalog_item_id: None,
        remove_unselected: false,
        source_base: base,
        info,
        raw,
        files: selected_files,
        old,
        item,
        chunk_sizes: m
            .chunk_filesize_list
            .into_iter()
            .map(|(g, n)| (g, n as u64))
            .collect(),
        tags,
    })
}
#[tauri::command]
pub fn engine_launch(path: String, state: tauri::State<'_, EngineState>) -> Result<(), String> {
    if state.active.load(Ordering::SeqCst) {
        return Err("Дождитесь завершения установки движка".into());
    }
    let root = target(&path)?;
    version(&root)?;
    if root.join(".um-engine-update.json").exists() {
        return Err("Предыдущее обновление не завершено. Сначала восстановите установку.".into());
    }
    let bin=root.join("Engine/Binaries/Win64");
    let editor=[bin.join("UnrealEditor.exe"),bin.join("UE4Editor.exe")].into_iter().find(|p|p.is_file()).unwrap_or_else(||bin.join("UnrealEditor.exe"));
    no_links(&editor)?;
    // An engine launch should open the Project Browser even when the editor remembers the last project.
    std::process::Command::new(editor)
        .arg("-norecentproject")
        .current_dir(root)
        .spawn()
        .map_err(io)?;
    Ok(())
}
#[cfg(test)]
mod tests {
    #[test]
    fn catalogue_cache_roundtrip_replace_and_corruption() {
        let root = std::env::temp_dir().join(format!("um-catalog-test-{}", uuid::Uuid::new_v4()));
        let path = root.join("engines.json");
        assert!(super::cached_catalog(&path).is_empty());
        let mut entries = vec![super::EngineRelease {app_name:"UE_5.8".into(),version:"5.8".into(),build:"5.8.3-1".into(),channel:"stable".into(),installed:vec![]}];
        super::save_catalog(&path,&entries).unwrap();
        assert_eq!(super::cached_catalog(&path)[0].build,"5.8.3-1");
        entries[0].build="5.8.4-2".into();
        super::save_catalog(&path,&entries).unwrap();
        assert_eq!(super::cached_catalog(&path)[0].build,"5.8.4-2");
        std::fs::write(&path,br#"[{"appName":"UE_5.8","version":"5.8","build":"5.8.3-1","installed":[]}]"#).unwrap();
        assert_eq!(super::cached_catalog(&path)[0].channel,"unknown");
        std::fs::write(&path,b"broken cache").unwrap();
        assert!(super::cached_catalog(&path).is_empty());
        std::fs::remove_file(&path).unwrap();
        std::fs::remove_dir(&root).unwrap();
    }
    #[test]
    fn offline_catalog_corrects_old_preview_channel_without_relabeling_future_builds() {
        let root=std::env::temp_dir().join(format!("um-preview-catalog-test-{}",uuid::Uuid::new_v4()));
        let path=root.join("engines.json");
        let entries=vec![
            super::EngineRelease {app_name:"UE_5.9".into(),version:"5.9".into(),build:"5.9.0-60738873+++UE5+Release-5.9-Windows".into(),channel:"stable".into(),installed:vec![]},
            super::EngineRelease {app_name:"UE_5.9".into(),version:"5.9".into(),build:"5.9.0-61469031+++UE5+Release-5.9-Windows".into(),channel:"unknown".into(),installed:vec![]},
            super::EngineRelease {app_name:"UE_5.9".into(),version:"5.9".into(),build:"5.9.0-61742225+++UE5+Release-5.9-Windows".into(),channel:"unknown".into(),installed:vec![]},
            super::EngineRelease {app_name:"UE_5.9".into(),version:"5.9".into(),build:"5.9.0-61742226+++UE5+Release-5.9-Windows".into(),channel:"preview".into(),installed:vec![]},
            super::EngineRelease {app_name:"UE_5.10".into(),version:"5.10".into(),build:"5.10.0-72000000+++UE5+Release-5.10-Windows".into(),channel:"unknown".into(),installed:vec![]},
            super::EngineRelease {app_name:"UE_5.9".into(),version:"5.9".into(),build:"5.9.0-70000000+++UE5+Release-5.9-Windows".into(),channel:"stable".into(),installed:vec![]},
            super::EngineRelease {app_name:"UE_5.8".into(),version:"5.8".into(),build:"5.8.4-58902052+++UE5+Release-5.8-Windows".into(),channel:"unknown".into(),installed:vec![]},
        ];
        super::save_catalog(&path,&entries).unwrap();
        let cached=super::cached_catalog(&path);
        assert_eq!(cached.iter().map(|item|item.channel.as_str()).collect::<Vec<_>>(),vec!["preview","stable","stable","preview","unknown","stable","stable"]);
        std::fs::remove_file(&path).unwrap();std::fs::remove_dir(&root).unwrap();
    }
    #[test]
    fn offline_catalog_normalizes_all_observed_historical_windows_hotfixes() {
        let root=std::env::temp_dir().join(format!("um-historical-catalog-test-{}",uuid::Uuid::new_v4()));
        let path=root.join("engines.json");
        let entries=crate::release_channel::OBSERVED_WINDOWS_LIVE_BUILDS.into_iter().map(|(app,build)|super::EngineRelease {
            app_name:app.into(),version:app.trim_start_matches("UE_").into(),build:build.into(),channel:"unknown".into(),installed:vec![]
        }).collect::<Vec<_>>();
        super::save_catalog(&path,&entries).unwrap();
        let cached=super::cached_catalog(&path);
        assert_eq!(cached.iter().filter(|item|item.channel=="stable").count(),37);
        assert_eq!(cached.iter().filter(|item|item.channel=="preview").count(),1);
        let mut explicit_preview=entries.into_iter().find(|item|item.app_name=="UE_5.6").unwrap();
        explicit_preview.channel="preview".into();
        super::save_catalog(&path,&[explicit_preview]).unwrap();
        assert_eq!(super::cached_catalog(&path)[0].channel,"preview");
        std::fs::remove_file(&path).unwrap();std::fs::remove_dir(&root).unwrap();
    }
    use super::*;
    #[test]
    fn build_comparison() {
        assert!(newer("5.8.1-56057345+++UE5", "5.8.3-58210709+++UE5"));
        assert!(!newer("5.8.3-58210709+++UE5", "5.8.3-58210709+++UE5"));
        assert!(!newer("unknown", "new"));
    }
    #[test]
    fn existing_installation_accepts_exact_build_and_refuses_branch_changes_and_downgrades(){
        let root=std::env::temp_dir().join(format!("um-engine-adoption-{}",uuid::Uuid::new_v4()));
        fs::create_dir_all(root.join("Engine/Build")).unwrap();
        fs::write(root.join("Engine/Build/Build.version"),br#"{"MajorVersion":5,"MinorVersion":8,"PatchVersion":3,"Changelist":123}"#).unwrap();
        assert!(validate_installed_build(&root,"UE_5.8","5.8.3-123+++UE5+Release-5.8").unwrap());
        assert!(!validate_installed_build(&root,"UE_5.8","5.8.4-124+++UE5+Release-5.8").unwrap());
        assert!(validate_installed_build(&root,"UE_5.7","5.7.9-124+++UE5+Release-5.7").is_err());
        assert!(validate_installed_build(&root,"UE_5.8","5.8.2-124+++UE5+Release-5.8").is_err());
        assert!(validate_installed_build(&root,"UE_5.8","5.8.3-122+++UE5+Release-5.8").is_err());
        assert!(validate_installed_build(&root,"UE_5.8","invalid").is_err());
        assert!(root.is_absolute());assert!(root.file_name().unwrap().to_string_lossy().starts_with("um-engine-adoption-"));no_links(&root).unwrap();fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn channel_identity_keeps_stable_and_previews_distinct(){
        assert!(!preview_build("5.8.3-123+++UE5+Release-5.8"));
        for build in ["5.9.0-123+++UE5+Preview-5.9","5.9.0-123-earlyaccess","5.9.0-beta.1","5.9.0-60738873+++UE5+Release-5.9-Windows"] {assert!(preview_build(build));}
        assert!(!preview_build("5.9.0-70000000+++UE5+Release-5.9-Windows"));
    }
    #[test]
    fn verification_only_reserves_metadata_instead_of_a_full_download_workspace(){
        assert_eq!(workspace_reserve(true,1024,false),16*1024*1024+4096);
        assert_eq!(workspace_reserve(true,1024,true),1024*1024*1024);
        assert_eq!(workspace_reserve(false,1024,false),1024*1024*1024);
    }
}

pub(crate) fn local_report(raw_path: &Path, root: PathBuf) -> Result<Preview, String> {
    let item = items().into_iter().find(|(_, v)| v["AppName"] == "UE_5.8");
    Ok(prepare(
        root,
        item,
        fs::read(raw_path).map_err(io)?,
        "https://egdownload.fastly-edge.com/Builds/UE5/Releases/CloudDir/".into(),
        "UE_5.8".into(),
        None,
    )?
    .info)
}

pub(crate) fn managed_roots() -> Vec<PathBuf> {
    let base = crate::storage::settings();
    fs::read(base.join("engine-installs.json"))
        .ok()
        .and_then(|b| serde_json::from_slice::<Vec<PathBuf>>(&b).ok())
        .unwrap_or_default()
}
fn register_root(root: &Path) -> Result<(), String> {
    let base = crate::storage::settings();
    no_links(&base)?;
    fs::create_dir_all(&base).map_err(io)?;
    let mut roots = managed_roots();
    if !roots.iter().any(|p| {
        p.to_string_lossy()
            .eq_ignore_ascii_case(&root.to_string_lossy())
    }) {
        roots.push(root.to_path_buf());
    }
    let temp = base.join(format!("engine-installs-{}.json", uuid::Uuid::new_v4()));
    fs::write(&temp, serde_json::to_vec_pretty(&roots).unwrap()).map_err(io)?;
    fs::rename(temp, base.join("engine-installs.json")).map_err(io)
}

#[cfg(any(debug_assertions, feature = "engine-test-cli"))]
pub(crate) async fn install_local(
    app: &tauri::AppHandle,
    raw_path: PathBuf,
    root: PathBuf,
    report: PathBuf,
) -> Result<String, String> {
    use tauri::Manager;
    let item = items().into_iter().find(|(_, v)| v["AppName"] == "UE_5.8");
    let plan = tauri::async_runtime::spawn_blocking(move || {
        prepare(
            root,
            item,
            fs::read(raw_path).map_err(io)?,
            "https://egdownload.fastly-edge.com/Builds/UE5/Releases/CloudDir".into(),
            "UE_5.8".into(),
            None,
        )
    })
    .await
    .map_err(|_| "Подготовка прервана")??;
    fs::write(
        report.with_extension("plan.json"),
        serde_json::to_vec_pretty(&plan.info).unwrap(),
    )
    .map_err(io)?;
    let id = plan.info.id.clone();
    *app.state::<EngineState>()
        .plan
        .lock()
        .map_err(|_| "Ошибка состояния")? = Some(plan);
    let channel = tauri::ipc::Channel::new(move |body| {
        if let tauri::ipc::InvokeResponseBody::Json(json) = body {
            let _ = fs::write(&report, json);
        }
        Ok(())
    });
    install::engine_install(
        app.clone(),
        app.state::<crate::epic::EpicState>(),
        app.state::<EngineState>(),
        app.state::<crate::vault::VaultState>(),
        id,
        channel,
    )
    .await
}

fn infer_components(
    m: &DownloadManifest,
    tags: &BTreeMap<String, Vec<String>>,
    installed_size: u64,
) -> Result<BTreeSet<String>, String> {
    let mut groups: BTreeMap<Vec<String>, u64> = BTreeMap::new();
    for f in &m.file_manifest_list {
        let mut group = tags
            .get(&f.filename)
            .ok_or("Нет компонентов файла")?
            .clone();
        group.sort();
        *groups.entry(group).or_default() += f.size() as u64;
    }
    selection_for_size(&groups, installed_size)
}
fn selection_for_size(
    groups: &BTreeMap<Vec<String>, u64>,
    installed_size: u64,
) -> Result<BTreeSet<String>, String> {
    let names: Vec<_> = groups
        .keys()
        .flatten()
        .cloned()
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    if names.len() > 16 {
        return Err("Неизвестная схема компонентов Epic".into());
    }
    let mut found = None;
    for mask in 0..(1u32 << names.len()) {
        let selected: BTreeSet<_> = names
            .iter()
            .enumerate()
            .filter(|(i, _)| mask & (1 << i) != 0)
            .map(|(_, t)| t.clone())
            .collect();
        let size: u64 = groups
            .iter()
            .filter(|(g, _)| g.is_empty() || g.iter().any(|t| selected.contains(t)))
            .map(|(_, n)| *n)
            .sum();
        if size == installed_size {
            if found.is_some() {
                return Err("Состав установки Epic неоднозначен. Обновление не начато.".into());
            }
            found = Some(selected);
        }
    }
    found.ok_or("Не удалось подтвердить состав установки Epic по исходному манифесту".into())
}
#[cfg(test)]
mod component_tests {
    use super::*;
    #[test]
    fn shared_source_files_do_not_select_extra_platform() {
        let groups = BTreeMap::from([
            (vec![], 100),
            (vec!["source".into()], 10),
            (vec!["source".into(), "Android".into()], 2),
            (vec!["Android".into()], 50),
        ]);
        assert_eq!(
            selection_for_size(&groups, 112).unwrap(),
            BTreeSet::from(["source".into()])
        );
        assert!(selection_for_size(&groups, 111).is_err());
    }
    #[test]
    fn ambiguous_selection_is_rejected() {
        let groups = BTreeMap::from([
            (vec![], 100),
            (vec!["A".into()], 10),
            (vec!["B".into()], 10),
        ]);
        assert!(selection_for_size(&groups, 110).is_err());
    }
}

#[tauri::command]
pub fn engine_discard(state: tauri::State<'_, EngineState>, id: Option<String>) {
    if let Ok(mut plan) = state.plan.lock() {
        if id.as_ref().is_none_or(|id| plan.as_ref().is_some_and(|p| p.info.id == *id)) { *plan = None; }
    }
}
