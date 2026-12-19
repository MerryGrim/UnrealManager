use super::*;

#[path = "delete_tree.rs"]
mod tree;

#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct DeletePreview { path:String, version:String }

fn checked_root(path:&str, known:&[PathBuf]) -> Result<PathBuf,String> {
    let root=target(path)?;
    let canonical=root.canonicalize().map_err(io)?;
    if !known.iter().filter_map(|p|p.canonicalize().ok()).any(|p|p==canonical) {
        return Err("Папка не соответствует установленному движку. Обновите список.".into());
    }
    if root.join(".um-engine-update.json").exists() { return Err("Сначала завершите или восстановите обновление движка.".into()); }
    version(&root)?;
    let editor = root.join("Engine/Binaries/Win64/UnrealEditor.exe");
    no_links(&editor)?;
    if !editor.is_file() { return Err("Не найден редактор Unreal Engine.".into()); }
    Ok(root)
}
fn known_roots()->Vec<PathBuf>{crate::scan_engines().into_iter().map(|e|PathBuf::from(e.path)).collect()}

#[tauri::command]
pub async fn engine_delete_preview(path:String)->Result<DeletePreview,String>{
    tauri::async_runtime::spawn_blocking(move||{
        let root=checked_root(&path,&known_roots())?;
        let _lock=install::lock_installation(&root)?;
        install::idle(&root)?;
        Ok(DeletePreview{path:root.to_string_lossy().into_owned(),version:version(&root)?.0})
    }).await.map_err(|e|e.to_string())?
}

fn matches_path(value:&serde_json::Value,root:&Path)->bool {
    value.as_str().is_some_and(|s|s.replace('/',"\\").trim_end_matches('\\').eq_ignore_ascii_case(&root.to_string_lossy().replace('/',"\\").trim_end_matches('\\')))
}
fn registration_access(root:&Path,mut waiting:impl FnMut())->Result<Vec<(PathBuf,crate::elevation::RegistrationBroker)>,String>{
    let mut brokers=Vec::new();
    for(path,before)in items().into_iter().filter(|(_,item)|matches_path(&item["InstallLocation"],root)){
        let change=Some((path.clone(),before,serde_json::Value::Null));
        match install::item_access(&change,false,"deleteEngine"){
            Ok(())=>(),Err(error)if error.starts_with("UM_ELEVATION_REQUIRED:")=>{waiting();brokers.push((path,crate::elevation::prepare(change.as_ref().unwrap())?));},Err(error)=>return Err(error),
        }
    }
    Ok(brokers)
}
fn unregister(root:&Path,brokers:&mut[(PathBuf,crate::elevation::RegistrationBroker)])->Result<(),String>{
    let backup=crate::storage::root().join("Backups/engine-removal").join(uuid::Uuid::new_v4().to_string());
    unregister_at(root, brokers, &backup, &install::launcher_path(),
        &crate::storage::settings().join("engine-installs.json"), items())
}

fn unregister_at(
    root: &Path, brokers: &mut [(PathBuf,crate::elevation::RegistrationBroker)],
    backup: &Path, launcher: &Path, managed: &Path, records: Vec<(PathBuf,serde_json::Value)>,
) -> Result<(),String> {
    // Never remove the registration of a partial or newly recreated installation.
    match fs::symlink_metadata(root) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
        Err(e) => return Err(super::access::contextual("Проверка папки движка", root, e)),
        Ok(_) => return Err("Папка движка осталась на диске.".into()),
    }
    no_links(backup)?;
    fs::create_dir_all(backup).map_err(io)?;
    let mut global_warning=None;
    if launcher.exists(){
        no_links(&launcher)?;
        let bytes=fs::read(&launcher).map_err(io)?;
        let mut data:serde_json::Value=serde_json::from_slice(&bytes).map_err(|e|e.to_string())?;
        let list=data["InstallationList"].as_array_mut().ok_or("Повреждён список установок Epic")?;
        let len=list.len();list.retain(|e|!matches_path(&e["InstallLocation"],root));
        if list.len()!=len {fs::write(backup.join("LauncherInstalled.dat"),bytes).map_err(io)?;if let Err(error)=install::atomic(&launcher,&serde_json::to_vec(&data).map_err(|e|e.to_string())?){global_warning=Some(error);}}
    }
    for (path,record) in records.into_iter().filter(|(_,i)|matches_path(&i["InstallLocation"],root)) {
        no_links(&path)?;
        let bytes = fs::read(&path).map_err(io)?;
        if serde_json::from_slice::<serde_json::Value>(&bytes).ok().as_ref() != Some(&record) {
            return Err(format!("Запись Epic изменилась: {}", path.display()));
        }
        fs::write(backup.join(path.file_name().ok_or("Имя записи Epic")?), bytes).map_err(io)?;
        if let Some((_,broker))=brokers.iter_mut().find(|(target,_)|*target==path){broker.update(false)?;}
        else{fs::remove_file(&path).map_err(|e|super::access::contextual("Удаление записи Epic",&path,e))?;}
    }
    if managed.try_exists().map_err(io)? {
        no_links(managed)?;
        let bytes=fs::read(managed).map_err(io)?;
        let mut roots:Vec<PathBuf>=serde_json::from_slice(&bytes).map_err(|e|e.to_string())?;
        let before = roots.len();
        roots.retain(|p| !same_installation_path(&p.to_string_lossy(), &root.to_string_lossy()));
        if roots.len() != before {
            fs::write(backup.join("engine-installs.json"),bytes).map_err(io)?;
            install::atomic(managed,&serde_json::to_vec(&roots).map_err(|e|e.to_string())?)?;
        }
    }
    if let Some(warning)=global_warning{Err(warning)}else{Ok(())}
}

#[tauri::command]
pub async fn engine_delete(path:String,expected_version:String,state:tauri::State<'_,EngineState>,vault:tauri::State<'_,crate::vault::VaultState>,webview:tauri::Webview,on_progress:Option<tauri::ipc::JavaScriptChannelId>)->Result<String,String>{
    let on_progress=on_progress.map(|id|id.channel_on::<_,install::Progress>(webview));
    let _update_operation=crate::app_updates::operation()?;
    state.queue.check_path(&path)?;
    if state.active.swap(true,Ordering::SeqCst){return Err("Дождитесь текущей операции с движком.".into());}
    let _busy=install::Busy(&state.active);
    if vault.active.swap(true,Ordering::SeqCst){return Err("Дождитесь текущей операции с хранилищем".into());}let _vault=install::Busy(&vault.active);
    tauri::async_runtime::spawn_blocking(move||{
        let root=checked_root(&path,&known_roots())?;
        super::access::remove(&root,"deleteEngine")?;
        let _lock=install::lock_installation(&root)?;
        install::idle(&root)?;
        if version(&root)?.0!=expected_version{return Err("Версия движка изменилась. Повторите подтверждение.".into());}
        let mut brokers=registration_access(&root,||{if let Some(channel)=&on_progress{let _=channel.send(install::Progress::waiting_for_permission());}})?;
        for(_,broker)in &mut brokers{broker.check()?;}
        let progress = |phase: &str, done, bytes| {
            if let Some(channel) = &on_progress {
                let _ = channel.send(install::removal_progress(phase, done, 0, bytes, 0));
            }
        };
        tree::remove_engine(&root, &expected_version, |done, bytes| {
            progress("Удаляем файлы движка", done, bytes)
        })?;
        progress("Удаляем записи движка",0,0);
        match unregister(&root,&mut brokers) {
            Ok(())=>Ok("Движок удалён.".into()),
            Err(e)=>Ok(format!("Папка движка удалена, но не удалось убрать запись Epic: {e}")),
        }
    }).await.map_err(|e|e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (PathBuf, PathBuf) {
        let base = std::env::temp_dir().join(format!("um-engine-delete-test-{}",uuid::Uuid::new_v4()));
        let root = base.join("UE_5.8");
        fs::create_dir_all(root.join("Engine/Binaries/Win64")).unwrap();
        fs::create_dir_all(root.join("Engine/Build")).unwrap();
        fs::write(root.join("Engine/Binaries/Win64/UnrealEditor.exe"), b"fixture").unwrap();
        fs::write(root.join("Engine/Build/Build.version"),
            br#"{"MajorVersion":5,"MinorVersion":8,"PatchVersion":4,"Changelist":1}"#).unwrap();
        (base, root)
    }

    #[test]
    fn direct_removal_starts_with_actual_deletes_and_rejects_wrong_version_or_pending_update() {
        let (base, root) = fixture();
        let marker = root.join(".um-engine-update.json");
        fs::write(&marker, b"{}").unwrap();
        assert!(tree::remove_engine(&root, "5.8.4", |_,_| unreachable!()).is_err());
        fs::remove_file(marker).unwrap();
        assert!(tree::remove_engine(&root, "5.9.0", |_,_| unreachable!()).is_err());
        let assets = root.join("Engine/Plugins/Example/Content");
        fs::create_dir_all(&assets).unwrap();
        for i in 0..32 { fs::write(assets.join(format!("{i}.uasset")), b"fixture").unwrap(); }
        let mut progress = Vec::new();
        tree::remove_engine(&root, "5.8.4", |done, bytes| {
            if done == 1 {
                assert!(assets.read_dir().unwrap().count() < 32);
                assert!(root.join("Engine/Binaries/Win64/UnrealEditor.exe").exists());
            }
            progress.push((done,bytes));
        }).unwrap();
        assert_eq!(progress[0], (0,0));
        assert_eq!(progress[1], (1,7));
        assert_eq!(progress.last().unwrap().0, 42);
        assert!(!root.exists());
        fs::remove_dir(base).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn shift_delete_removes_readonly_files_without_changing_external_links() {
        let (base, root) = fixture();
        let keep = base.join("outside.txt");
        let nested = root.join("Engine/Build/readonly");
        fs::create_dir_all(&nested).unwrap();
        fs::write(&keep, b"keep").unwrap();
        fs::hard_link(&keep, nested.join("linked")).unwrap();
        let regular = root.join("regular");
        fs::write(&regular, b"remove").unwrap();
        for path in [&keep, &regular, &nested, &root.join("Engine/Build/Build.version")] {
            let mut p = fs::metadata(path).unwrap().permissions();
            p.set_readonly(true);
            fs::set_permissions(path, p).unwrap();
        }
        // The UI can supply the root with forward slashes.
        let input = PathBuf::from(root.to_string_lossy().replace('\\', "/"));
        tree::remove_engine(&input, "5.8.4", |_,_| {}).unwrap();
        assert!(!root.exists());
        assert_eq!(fs::read(&keep).unwrap(), b"keep");
        let mut p = fs::metadata(&keep).unwrap().permissions();
        assert!(p.readonly());
        p.set_readonly(false);
        fs::set_permissions(&keep, p).unwrap();
        fs::remove_file(keep).unwrap();
        fs::remove_dir(base).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn locked_files_are_reported_together_and_a_retry_removes_only_the_rest() {
        use std::os::windows::fs::OpenOptionsExt;
        let (base, root) = fixture();
        let folder = root.join("Engine/Plugins/SomePlugin");
        fs::create_dir_all(&folder).unwrap();
        let mut held = Vec::new();
        for i in 0..4 {
            let path = folder.join(format!("busy{i}"));
            fs::write(&path, b"busy").unwrap();
            held.push(fs::OpenOptions::new().read(true).share_mode(1).open(path).unwrap());
        }
        let free = folder.join("free");
        fs::write(&free, b"free").unwrap();
        let error = tree::remove_engine(&root, "5.8.4", |_,_|{}).unwrap_err();
        let info: serde_json::Value = serde_json::from_str(error.strip_prefix("UM_DELETE_REMAINING:").unwrap()).unwrap();
        assert_eq!(info["failed"], 4, "{error}");
        assert_eq!(info["removed"], 1);
        let problems = info["problems"].as_array().unwrap();
        assert_eq!(problems.len(), 3);
        assert!(problems.iter().all(|p| p["reason"] == "locked" && p["path"].as_str().unwrap().contains("busy")));
        assert!(!free.exists());
        assert!(checked_root(root.to_str().unwrap(), std::slice::from_ref(&root)).is_ok());
        drop(held);
        let mut deleted = 0;
        tree::remove_engine(&root, "5.8.4", |done,_| deleted=done).unwrap();
        assert_eq!(deleted,13);
        assert!(!root.exists());
        fs::remove_dir(base).unwrap();
    }

    #[test]
    fn cleanup_requires_absent_root_and_preserves_other_installations() {
        let (base, root) = fixture();
        let other = base.join("UE_5.8_other");
        let backup = base.join("backup");
        let launcher = base.join("LauncherInstalled.dat");
        let managed = base.join("engine-installs.json");
        let item = base.join("ue.item");
        let sibling = base.join("other.item");
        let first = serde_json::json!({"InstallLocation":root,"AppName":"UE_5.8"});
        let second = serde_json::json!({"InstallLocation":other,"AppName":"UE_5.8"});
        let list = serde_json::json!({"InstallationList":[first,second],"Unrelated":42});
        fs::write(&launcher, list.to_string()).unwrap();
        fs::write(&managed, serde_json::json!([root,other]).to_string()).unwrap();
        fs::write(&item, first.to_string()).unwrap();
        fs::write(&sibling, second.to_string()).unwrap();
        let cleanup = || unregister_at(&root, &mut [], &backup, &launcher, &managed, vec![
            (item.clone(),first.clone()), (sibling.clone(),second.clone())
        ]);
        assert!(cleanup().is_err());
        assert!(!backup.exists() && item.exists() && sibling.exists());
        assert_eq!(fs::read_to_string(&launcher).unwrap(), list.to_string());
        tree::remove_engine(&root, "5.8.4", |_,_|{}).unwrap();
        cleanup().unwrap();
        let read = |p: &Path| serde_json::from_slice::<serde_json::Value>(&fs::read(p).unwrap()).unwrap();
        assert_eq!(read(&launcher), serde_json::json!({"InstallationList":[second],"Unrelated":42}));
        assert_eq!(read(&managed), serde_json::json!([other]));
        assert_eq!(read(&sibling), second);
        assert!(!item.exists());
        assert_eq!(read(&backup.join("ue.item")), first);
        assert_eq!(read(&backup.join("LauncherInstalled.dat")), list);
        assert_eq!(read(&backup.join("engine-installs.json")), serde_json::json!([root,other]));
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    #[ignore = "Large synthetic removal in an isolated test directory"]
    fn stream_thirty_thousand_files() {
        let (base, root) = fixture();
        let folder = root.join("Engine/Plugins/Fixture/Content");
        fs::create_dir_all(&folder).unwrap();
        for i in 0..30_000 {
            let path = folder.join(format!("asset{i:05}.txt"));
            fs::write(&path,b"data").unwrap();
            if i % 1000 == 0 {
                let mut p = fs::metadata(&path).unwrap().permissions();
                p.set_readonly(true);
                fs::set_permissions(path,p).unwrap();
            }
        }
        let start = std::time::Instant::now();
        let mut first = None;
        let mut count = 0;
        tree::remove_engine(&root,"5.8.4", |done,_| {
            if done > 0 && first.is_none() { first = Some(start.elapsed()); }
            assert!(done >= count);
            count = done;
        }).unwrap();
        println!("30000 files, 30 read-only. First removed at {:?}, total {:?}.", first.unwrap(), start.elapsed());
        assert_eq!(count, 30_010);
        assert!(!root.exists());
        fs::remove_dir(base).unwrap();
    }
    #[test]
    fn protects_unknown_roots_and_pending_updates(){
        let root=std::env::temp_dir().join(format!("um-engine-delete-test-{}",uuid::Uuid::new_v4()));
        fs::create_dir_all(root.join("Engine/Binaries/Win64")).unwrap();fs::create_dir_all(root.join("Engine/Build")).unwrap();
        fs::write(root.join("Engine/Binaries/Win64/UnrealEditor.exe"),b"fixture").unwrap();
        fs::write(root.join("Engine/Build/Build.version"),br#"{"MajorVersion":5,"MinorVersion":8,"PatchVersion":3,"Changelist":1}"#).unwrap();
        let p=root.to_str().unwrap();
        assert!(checked_root(p,&[]).is_err());assert!(checked_root(p,&[root.clone()]).is_ok());
        fs::write(root.join(".um-engine-update.json"),b"{}").unwrap();assert!(checked_root(p,&[root.clone()]).is_err());fs::remove_file(root.join(".um-engine-update.json")).unwrap();
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn permanent_removal_includes_plugin_assets_and_nested_projects() {
        let base=std::env::temp_dir().join(format!("um-engine-delete-test-{}",uuid::Uuid::new_v4()));
        let root=base.join("engine");
        fs::create_dir_all(root.join("Engine/Plugins/Example/Content")).unwrap();
        fs::write(root.join("Engine/Plugins/Example/Content/Asset.uasset"), b"asset").unwrap();
        fs::write(root.join("Engine/Plugins/Example/Example.uproject"), b"{}").unwrap();
        fs::write(base.join("outside.uproject"), b"keep").unwrap();
        let mut events=vec![];
        install::remove_trees_counted(&[root.clone()],"inventory","remove",None,|phase,done,total,bytes,total_bytes|events.push((phase.to_string(),done,total,bytes,total_bytes))).unwrap();
        assert!(!root.exists());
        assert_eq!(events.last().unwrap().1,events.last().unwrap().2);assert_eq!((events.last().unwrap().3,events.last().unwrap().4),(7,7));
        assert_eq!(fs::read(base.join("outside.uproject")).unwrap(), b"keep");
        fs::remove_dir_all(base).unwrap();
    }
    #[cfg(windows)]
    #[test]
    fn permanent_removal_does_not_follow_directory_junctions() {
        let (base,root) = fixture();
        let outside=base.join("outside");
        fs::create_dir_all(&root).unwrap();fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("keep.txt"), b"keep").unwrap();
        let junction=root.join("PluginLink");
        let status=std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop'; New-Item -ItemType Junction -Path $env:UM_TEST_LINK -Target $env:UM_TEST_TARGET | Out-Null"])
            .env("UM_TEST_LINK", &junction).env("UM_TEST_TARGET", &outside).status().unwrap();
        assert!(status.success());
        tree::remove_engine(&root,"5.8.4",|_,_|{}).unwrap();
        assert!(!root.exists());
        assert_eq!(fs::read(outside.join("keep.txt")).unwrap(), b"keep");
        fs::remove_dir_all(base).unwrap();
    }
    #[test]
    fn registration_matches_exact_path_only(){
        let root=Path::new("X:/Fixture/Engines/UE_5.8");
        assert!(matches_path(&serde_json::json!("x:\\fixture\\engines\\ue_5.8\\"),root));
        assert!(!matches_path(&serde_json::json!("X:/Fixture/Engines/UE_5.8_other"),root));
    }
}
