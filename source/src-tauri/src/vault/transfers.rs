use super::*;
use std::sync::LazyLock;
pub(super) const STOPPED:&str="Загрузка остановлена. Готовые файлы сохранены для повторной попытки";
#[derive(Clone,PartialEq,Serialize,Deserialize)]#[serde(rename_all="camelCase")]
pub struct Intent {pub mode:String,pub project:String,pub project_name:String,pub engine_version:String,#[serde(default)]pub update_id:Option<String>}
#[derive(Clone,Serialize,Deserialize)]
#[serde(rename_all="camelCase")]
pub struct Task {pub id:String,pub asset_id:String,pub title:String,pub kind:String,pub selected_engine:String,pub path:String,pub phase:String,pub done:u64,pub total:u64,pub files_done:usize,pub files_total:usize,#[serde(default)]pub intent:Option<Intent>}
fn directory()->PathBuf{crate::storage::settings().join("VaultTasks")}
pub(crate) fn has_saved_task(id:&str)->Result<bool,String>{Ok(owned(&directory(),id,"json")?.exists()||owned(&directory(),id,"zlib")?.exists())}
fn owned(base:&Path,id:&str,extension:&str)->Result<PathBuf,String>{if !valid_hash(id){return Err("Некорректная задача Vault".into());}let p=base.join(format!("{id}.{extension}"));no_links(&p)?;Ok(p)}
fn validate(plan:&Plan)->Result<(),String>{
 let expected=crate::storage::vault().join(&plan.info.id);no_links(&expected)?;
 if !valid_hash(&plan.info.id)||Path::new(&plan.info.path)!=expected {return Err("Хранилище изменено. Верните исходную папку Vault для продолжения этой загрузки.".into());}
 if plan.files.len()!=plan.info.files||plan.files.len()!=plan.info.hashes.len(){return Err("Повреждён список файлов задачи Vault".into());}
 for(name,f)in &plan.files {
  relative(name)?;if name.eq_ignore_ascii_case("package.um.json")||name!=&f.filename||plan.info.hashes.get(name)!=Some(&f.file_hash.to_ascii_lowercase()){return Err("Повреждены контрольные суммы задачи Vault".into());}
  for p in &f.file_chunk_parts{if p.offset.checked_add(p.size).is_none_or(|v|v>CHUNK_LIMIT as u128)||p.link.as_ref().is_none_or(|u|u.scheme()!="https"){return Err("Некорректный блок задачи Vault".into());}}
 }Ok(())
}
pub(super) fn save(plan:&Plan)->Result<(),String>{validate(plan)?;save_at(&directory(),plan)}
fn save_at(base:&Path,plan:&Plan)->Result<(),String>{
 crate::engine::resume::write_compressed(&owned(base,&plan.info.id,"zlib")?,plan)?;
 let task=Task{id:plan.info.id.clone(),asset_id:plan.info.asset_id.clone(),title:plan.info.title.clone(),kind:plan.info.kind.clone(),selected_engine:plan.info.selected_engine.clone(),path:plan.info.path.clone(),phase:"Готова к продолжению".into(),done:0,total:plan.info.bytes,files_done:0,files_total:plan.info.files,intent:plan.intent.clone()};
 crate::storage::atomic(&owned(base,&plan.info.id,"json")?,&serde_json::to_vec(&task).map_err(|e|e.to_string())?)
}
fn load_at(base:&Path,id:&str)->Result<Plan,String>{let mut plan:Plan=crate::engine::resume::read_compressed(&owned(base,id,"zlib")?)?;if plan.info.id!=id{return Err("Задача Vault не совпадает с записью".into());}normalize_plan_kind(&mut plan);Ok(plan)}
const QUEUE_SCOPE:&str="Сохранённая загрузка не соответствует заданию очереди. Файлы сохранены.";
fn queue_binding(plan:&Plan,request:&crate::vault_queue::Request,id:&str,vault:&Path)->Result<(),String>{
 if plan.intent!=request.manual_intent||!plan.info.source.is_empty()||plan.info.id!=id||plan.info.asset_id!=request.asset_id||plan.info.artifact_id!=request.artifact_id||plan.info.selected_engine!=request.selected_engine||Path::new(&plan.info.path)!=vault.join(id){return Err(QUEUE_SCOPE.into());}Ok(())
}
fn queued_at(base:&Path,request:&crate::vault_queue::Request,id:&str,vault:&Path)->Result<Option<Plan>,String>{
 let json=owned(base,id,"json")?;let compressed=owned(base,id,"zlib")?;
 if !json.exists()&&!compressed.exists(){return Ok(None);}
 // Only an explicit resume can adopt the exact saved manual intention.
 let mut plan:Plan=crate::engine::resume::read_compressed(&compressed)?;
 queue_binding(&plan,request,id,vault)?;normalize_plan_kind(&mut plan);Ok(Some(plan))
}
pub(crate) fn resume_request(id:&str)->Result<crate::vault_queue::Request,String>{
 let mut plan:Plan=crate::engine::resume::read_compressed(&owned(&directory(),id,"zlib")?)?;
 if plan.info.id!=id{return Err(QUEUE_SCOPE.into());}
 if normalize_plan_kind(&mut plan){return Err(PROJECT_DESTINATION_REQUIRED.into());}
 validate(&plan)?;
 let info=&plan.info;
 let install=plan.intent.as_ref().filter(|intent|intent.mode=="install").map(|intent|crate::vault_queue::QueuedInstall{
  package_id:info.id.clone(),kind:info.kind.clone(),project:intent.project.clone(),project_name:intent.project_name.clone(),engine_version:intent.engine_version.clone(),accept_version:true
 });
 Ok(crate::vault_queue::Request{asset_id:info.asset_id.clone(),artifact_id:info.artifact_id.clone(),selected_engine:info.selected_engine.clone(),title:info.title.clone(),
  update_id:plan.intent.as_ref().and_then(|i|i.update_id.clone()),manual_intent:plan.intent.clone(),install})
}
pub(super) fn queued_plan(request:&crate::vault_queue::Request,id:&str)->Result<Option<Plan>,String>{
 let plan=queued_at(&directory(),request,id,&crate::storage::vault())?;if let Some(plan)=&plan{validate(plan)?;}Ok(plan)
}
pub(crate) fn forget_queued(request:&crate::vault_queue::Request,id:&str,vault:&Path)->Result<(),String>{
 forget_queued_at(&directory(),request,id,vault)
}
fn forget_queued_at(base:&Path,request:&crate::vault_queue::Request,id:&str,vault:&Path)->Result<(),String>{
 if queued_at(base,request,id,vault)?.is_none(){return Ok(());}
 // Forget only the exact saved transfer metadata after its worker has exited.
 // Completed packages, partial files, chunks and project data remain untouched.
 for ext in ["json","zlib"]{let path=owned(base,id,ext)?;if path.exists(){fs::remove_file(path).map_err(io_error)?;}}Ok(())
}
#[derive(Deserialize)]struct SavedPackageInfo{info:Package}
// Decode only saved metadata with bounded total work. The potentially large
// chunk map is skipped by serde; nothing is persisted during a library read.
fn known_packages_at(base:&Path,vault:&Path)->BTreeMap<String,Package>{
 let mut known=BTreeMap::new();if no_links(base).is_err(){return known;}
 let mut expanded_budget=64u64*1024*1024;let mut compressed_budget=64u64*1024*1024;
 for entry in fs::read_dir(base).into_iter().flatten().flatten().filter(|entry|entry.path().extension().is_some_and(|value|value=="zlib")).take(64){
  if expanded_budget==0||compressed_budget==0{break;}
  let Some(id)=entry.path().file_stem().and_then(|value|value.to_str()).map(str::to_owned)else{continue};
  if !valid_hash(&id){continue;}let Ok(file)=owned(base,&id,"zlib")else{continue};
  let Ok(size)=fs::metadata(&file).map(|value|value.len())else{continue};if size>16*1024*1024||size>compressed_budget{continue;}compressed_budget-=size;
  let Ok(input)=File::open(&file)else{continue};let limit=expanded_budget.min(16*1024*1024);
  let mut decoder=flate2::read::ZlibDecoder::new(input.take(size)).take(limit);
  let parsed=serde_json::from_reader::<_,SavedPackageInfo>(&mut decoder);expanded_budget-=limit-decoder.limit();if decoder.limit()==0{continue;}
  let Ok(mut record)=parsed else{continue};
  if record.info.id!=id||Path::new(&record.info.path)!=vault.join(&id)||record.info.hashes.is_empty()||record.info.files!=record.info.hashes.len()
   ||record.info.hashes.iter().any(|(name,hash)|relative(name).is_err()||!valid_hash(hash)){continue;}
  normalize_package_kind(&mut record.info);known.insert(id,record.info);
 }known
}
pub(super) fn known_packages()->BTreeMap<String,Package>{known_packages_at(&directory(),&crate::storage::vault())}
fn repair_task_kind(task:&mut Task,info:&Package){
 let old=task.kind.clone();task.kind=info.kind.clone();
 if task.intent.as_ref().is_some_and(|intent|task.kind=="Project"&&intent.mode=="install"&&(old!="Project"||project_intent_needs_destination(info,intent))){
  task.intent=None;task.phase=PROJECT_DESTINATION_REQUIRED.into();
 }
}
#[tauri::command]
pub fn vault_resume_tasks()->Vec<Task>{
 let base=directory();if no_links(&base).is_err(){return vec![];}let known=known_packages();
 fs::read_dir(&base).into_iter().flatten().flatten().filter_map(|e|{let p=e.path();if p.extension()?.to_str()?!="json"||no_links(&p).is_err()||fs::metadata(&p).ok()?.len()>1024*1024{return None;}let mut t:Task=serde_json::from_slice(&fs::read(&p).ok()?).ok()?;if p.file_stem()?.to_str()?!=t.id||!owned(&base,&t.id,"zlib").ok()?.is_file(){return None;}if let Some(info)=known.get(&t.id){repair_task_kind(&mut t,info);}Some(t)}).collect()
}
#[tauri::command]
pub async fn vault_resume_prepare(state:tauri::State<'_,VaultState>,id:String)->Result<Package,String>{
    let _update_operation=crate::app_updates::operation()?;
 if state.active.swap(true,Ordering::SeqCst){return Err("Дождитесь текущей загрузки".into());}let _busy=Busy(&state.active);
 let plan=tauri::async_runtime::spawn_blocking(move||{let p=load_at(&directory(),&id)?;validate(&p)?;Ok::<_,String>(p)}).await.map_err(|e|e.to_string())??;
 let info=plan.info.clone();*state.plan.lock().map_err(|_|"Ошибка состояния загрузки")?=Some(plan);Ok(info)
}
pub(super) fn remove(id:&str)->Result<(),String>{for ext in ["json","zlib"]{let p=owned(&directory(),id,ext)?;if p.exists(){fs::remove_file(p).map_err(io_error)?;}}Ok(())}
#[tauri::command]
pub fn vault_resume_forget(state:tauri::State<'_,VaultState>,id:String)->Result<(),String>{
 if state.active.swap(true,Ordering::SeqCst){return Err("Дождитесь текущей загрузки".into());}let _busy=Busy(&state.active);
 if state.updating.load(Ordering::SeqCst){return Err("Дождитесь текущей операции".into());}remove(&id)
}
static REPORTED:LazyLock<Mutex<BTreeMap<String,Instant>>>=LazyLock::new(||Mutex::new(BTreeMap::new()));
fn report(state:&VaultState,p:&Progress){
 let id=state.plan.lock().ok().and_then(|v|v.as_ref().map(|p|p.info.id.clone()));let Some(id)=id else{return};
 let Ok(mut samples)=REPORTED.lock()else{return};if !p.paused&&samples.get(&id).is_some_and(|t|t.elapsed()<Duration::from_secs(2)){return;}
 let Ok(path)=owned(&directory(),&id,"json")else{return};let Ok(bytes)=fs::read(&path)else{return};let Ok(mut task)=serde_json::from_slice::<Task>(&bytes)else{return};
 task.phase=if p.paused{"На паузе".into()}else{p.phase.clone()};task.done=p.done;task.total=p.total;task.files_done=p.files_done;task.files_total=p.files_total;
 if let Ok(bytes)=serde_json::to_vec(&task){if crate::storage::atomic(&path,&bytes).is_ok(){samples.insert(id,Instant::now());}}
}
pub(super) fn emit(state:&VaultState,mut p:Progress){
 p.paused=state.paused.load(Ordering::SeqCst);p.can_pause=state.pause_available.load(Ordering::SeqCst);
 if let Ok(mut sample)=state.rate.lock(){
  if p.paused{p.bytes_per_second=0;*sample=None;}else{
   let (time,bytes,rate)=sample.get_or_insert((Instant::now(),p.network_bytes,0));
   if time.elapsed()>=Duration::from_millis(250){*rate=((p.network_bytes.saturating_sub(*bytes) as f64)/time.elapsed().as_secs_f64()) as u64;*bytes=p.network_bytes;*time=Instant::now();}p.bytes_per_second=*rate;
  }
 }
 if let Ok(mut latest)=state.latest.lock(){*latest=Some(p.clone());}report(state,&p);
 if let Ok(channel)=state.channel.lock(){if let Some(c)=channel.as_ref(){let _=c.send(p);}}
 if let Ok(sink)=state.progress_sink.lock(){if let Some(f)=sink.as_ref(){if let Ok(p)=state.latest.lock(){if let Some(p)=p.as_ref(){f(p.clone());}}}}
}
fn status(state:&VaultState){let p=state.latest.lock().ok().and_then(|p|p.clone());if let Some(p)=p{emit(state,p);}}
pub(super) fn network(state:&VaultState,bytes:u64){if state.rate.lock().ok().and_then(|r|r.as_ref().map(|(t,_,_)|t.elapsed()<Duration::from_millis(250))).unwrap_or(false){return;}let p=state.latest.lock().ok().and_then(|p|p.clone());if let Some(mut p)=p{p.network_bytes=bytes;emit(state,p);}}
pub(super) async fn checkpoint(state:&VaultState)->Result<(),String>{
 loop{if state.cancel.load(Ordering::SeqCst){return Err(STOPPED.into());}if !state.paused.load(Ordering::SeqCst){return Ok(());}tokio::time::sleep(Duration::from_millis(100)).await;}
}
pub(super) async fn begin_finalization(state:&VaultState)->Result<(),String>{
 loop{
  checkpoint(state).await?;
  // Serialize acceptance of active-task controls with the final commit gate.
  // Release this lock before any progress callback can enter the queue mutex.
  let _guard=state.control_gate.lock().map_err(|_|"Ошибка состояния загрузки")?;
  if state.cancel.load(Ordering::SeqCst){return Err(STOPPED.into());}
  if state.paused.load(Ordering::SeqCst){continue;}
  state.queue_control_open.store(false,Ordering::SeqCst);state.pause_available.store(false,Ordering::SeqCst);return Ok(());
 }
}
#[tauri::command]
pub fn vault_pause(state:tauri::State<'_,VaultState>,paused:bool)->Result<(),String>{
 let guard=state.control_gate.lock().map_err(|_|"Ошибка состояния загрузки")?;
 if !state.active.load(Ordering::SeqCst)||!state.pause_available.load(Ordering::SeqCst){return Err("На этом этапе пауза недоступна.".into());}
 if paused{state.pause_generation.fetch_add(1,Ordering::SeqCst);}state.paused.store(paused,Ordering::SeqCst);drop(guard);status(&state);Ok(())
}
pub(super) struct Scope<'a>(pub &'a VaultState);
impl Drop for Scope<'_>{fn drop(&mut self){crate::vault::queue_end_control(self.0);self.0.paused.store(false,Ordering::SeqCst);self.0.pause_available.store(false,Ordering::SeqCst);if let Ok(mut c)=self.0.channel.lock(){*c=None;}if let Ok(mut f)=self.0.progress_sink.lock(){*f=None;}}}
pub(super) struct Temporary(pub PathBuf);
impl Drop for Temporary {fn drop(&mut self){let _=fs::remove_file(&self.0);}}

// A saved block is shared by all files referencing the same GUID. Partial HTTP
// bodies use Range; a server returning 200 causes a clean restart of that block.
pub(super) async fn chunk(client:&reqwest::Client,url:&reqwest::Url,guid:&str,base:&Path,state:&VaultState,network:&mut u64)->Result<Vec<u8>,String>{
 chunk_with_limit(client,url,guid,base,state,network,CHUNK_LIMIT).await
}
async fn chunk_with_limit(client:&reqwest::Client,url:&reqwest::Url,guid:&str,base:&Path,state:&VaultState,network:&mut u64,limit:usize)->Result<Vec<u8>,String>{
 no_links(base)?;fs::create_dir_all(base).map_err(io_error)?;
 let key=digest(guid.as_bytes());let complete=base.join(format!("{key}.chunk"));let partial=base.join(format!("{key}.part"));no_links(&complete)?;no_links(&partial)?;
 let mut restarted=false;
 if complete.exists(){
  if fs::metadata(&complete).map_err(io_error)?.len()<=limit as u64{let bytes=fs::read(&complete).map_err(io_error)?;if let Ok(data)=decode_chunk(&bytes){return Ok(data);}}
  fs::remove_file(&complete).map_err(|e|io_at("Удаление повреждённого блока",&complete,e))?;restarted=true;
 }
 // At most one clean restart of this GUID per invocation. Transport failures
 // retain their useful prefix; only an exhausted range or a complete invalid
 // response proves that this partial cannot be continued.
 loop {
  checkpoint(state).await?;
  let mut offset=match fs::metadata(&partial){Ok(m)=>m.len(),Err(e)if e.kind()==std::io::ErrorKind::NotFound=>0,Err(e)=>return Err(io_at("Чтение блока",&partial,e))};
  if offset>limit as u64{no_links(&partial)?;fs::remove_file(&partial).map_err(|e|io_at("Удаление повреждённого блока",&partial,e))?;if restarted{return Err("Слишком большой блок загрузки".into());}restarted=true;offset=0;}
  if offset>0 {let bytes=fs::read(&partial).map_err(io_error)?;if let Ok(data)=decode_chunk(&bytes){fs::rename(&partial,&complete).map_err(io_error)?;return Ok(data);}}
  let mut request=client.get(url.clone());if offset>0{request=request.header(reqwest::header::RANGE,format!("bytes={offset}-"));}
  // Time only active network waits, not intentional pauses or speed limiting.
  let future=tokio::time::timeout(Duration::from_secs(30),request.send());tokio::pin!(future);
  let response=loop{
   tokio::select!{value=&mut future=>break Some(value.map_err(|_|"Download timed out")?.map_err(|_|"Не удалось загрузить блок. Повторите загрузку")?),_=tokio::time::sleep(Duration::from_millis(100))=>{if state.cancel.load(Ordering::SeqCst){return Err(STOPPED.into());}if state.paused.load(Ordering::SeqCst){break None;}}}
  };let Some(mut response)=response else{continue};
  if response.status()==reqwest::StatusCode::RANGE_NOT_SATISFIABLE && offset>0 {
   no_links(&partial)?;fs::remove_file(&partial).map_err(|e|io_at("Удаление повреждённого блока",&partial,e))?;
   if restarted{return Err("Сервер вернул неверный диапазон блока".into());}restarted=true;continue;
  }
  if response.status()==reqwest::StatusCode::PARTIAL_CONTENT {
   let expected=format!("bytes {offset}-");if !response.headers().get(reqwest::header::CONTENT_RANGE).and_then(|h|h.to_str().ok()).is_some_and(|v|v.starts_with(&expected)){return Err("Сервер вернул неверный диапазон блока".into());}
  }else if response.status()==reqwest::StatusCode::OK{offset=0;}else{return Err(format!("Сервер загрузки вернул HTTP {}. Подготовьте загрузку заново",response.status().as_u16()));}
  let mut output=OpenOptions::new().create(true).write(true).truncate(offset==0).append(offset>0).open(&partial).map_err(io_error)?;
  let mut length=offset;let mut paused=false;let mut oversized=false;
  loop{
   if state.cancel.load(Ordering::SeqCst){output.sync_all().map_err(io_error)?;return Err(STOPPED.into());}
   if state.paused.load(Ordering::SeqCst){paused=true;break;}
   let next=tokio::time::timeout(Duration::from_secs(30),response.chunk());tokio::pin!(next);
   let value=loop{tokio::select!{v=&mut next=>break Some(v.map_err(|_|"Download timed out")?.map_err(|_|"Загрузка прервана сетью. Повторите попытку")?),_=tokio::time::sleep(Duration::from_millis(100))=>{if state.cancel.load(Ordering::SeqCst){output.sync_all().map_err(io_error)?;return Err(STOPPED.into());}if state.paused.load(Ordering::SeqCst){break None;}}}};
   let Some(value)=value else{paused=true;break};let Some(bytes)=value else{break};
   length=length.saturating_add(bytes.len() as u64);if length>limit as u64{oversized=true;break;}
   let generation=state.pause_generation.load(Ordering::SeqCst);let was_paused=state.paused.load(Ordering::SeqCst);
   output.write_all(&bytes).map_err(io_error)?;*network+=bytes.len() as u64;self::network(state,*network);
   crate::download::throttle_paused(bytes.len(),&state.cancel,&state.paused).await?;
   if was_paused||state.pause_generation.load(Ordering::SeqCst)!=generation{paused=true;break;}
  }
  if oversized{drop(output);drop(response);no_links(&partial)?;fs::remove_file(&partial).map_err(|e|io_at("Удаление повреждённого блока",&partial,e))?;if restarted{return Err("Слишком большой блок загрузки".into());}restarted=true;continue;}
  output.sync_all().map_err(io_error)?;drop(output);drop(response);
  if paused{continue;}
  let bytes=fs::read(&partial).map_err(|e|io_at("Чтение блока",&partial,e))?;
  let data=match decode_chunk(&bytes){Ok(data)=>data,Err(error)=>{
   no_links(&partial)?;fs::remove_file(&partial).map_err(|e|io_at("Удаление повреждённого блока",&partial,e))?;
   if restarted{return Err(error);}restarted=true;continue;
  }};
  fs::rename(&partial,&complete).map_err(|e|io_at("Сохранение блока",&complete,e))?;return Ok(data);
 }
}
pub(super) fn cleanup(stage:&Path,id:&str)->Result<(),String>{
 no_links(stage)?;let chunks=stage.join("chunks");no_links(&chunks)?;
 if chunks.exists(){for e in fs::read_dir(&chunks).map_err(io_error)?{let p=e.map_err(io_error)?.path();no_links(&p)?;let name=p.file_stem().and_then(|n|n.to_str()).ok_or("Некорректный блок")?;if !valid_hash(name)||!matches!(p.extension().and_then(|e|e.to_str()),Some("chunk"|"part")){return Err("В папке загрузки есть неизвестные файлы".into());}fs::remove_file(p).map_err(io_error)?;}fs::remove_dir(chunks).map_err(io_error)?;}
 // Older versions could leave their UUID-named assembly temporaries behind.
 for entry in fs::read_dir(stage).map_err(io_error)?{let p=entry.map_err(io_error)?.path();let name=p.file_stem().and_then(|n|n.to_str()).unwrap_or("");if p.extension().and_then(|e|e.to_str())==Some("tmp")&&name.len()==32&&name.bytes().all(|b|b.is_ascii_hexdigit()){no_links(&p)?;fs::remove_file(p).map_err(io_error)?;}}
 fs::remove_dir(stage).map_err(io_error)?;if let Some(parent)=stage.parent(){let _=fs::remove_dir(parent);}remove(id)
}
#[cfg(test)]mod tests{
 use super::*;
 struct ChunkFixture{root:PathBuf,parent:PathBuf}
 impl ChunkFixture{fn new()->Self{let parent=std::env::var_os("UM_TEMP_DIR").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);no_links(&parent).unwrap();fs::create_dir_all(&parent).unwrap();let root=parent.join(format!("um-chunk-recovery-{}",uuid::Uuid::new_v4()));fs::create_dir(&root).unwrap();Self{root,parent}}}
 impl Drop for ChunkFixture{fn drop(&mut self){if self.root.parent()==Some(self.parent.as_path())&&no_links(&self.root).is_ok(){let _=fs::remove_dir_all(&self.root);}}}
 fn queue_fixture(f:&ChunkFixture)->(PathBuf,PathBuf,crate::vault_queue::Request,Plan){
  let base=f.root.join("Tasks");let vault=f.root.join("Vault");let id=digest(b"queue fixture package");
  let request=crate::vault_queue::Request{asset_id:"fixture-asset".into(),artifact_id:"fixture-artifact".into(),selected_engine:"5.7".into(),title:"Queue fixture".into(),install:None,update_id:None,manual_intent:None};
  let info=Package{id:id.clone(),asset_id:request.asset_id.clone(),artifact_id:request.artifact_id.clone(),selected_engine:request.selected_engine.clone(),title:request.title.clone(),kind:"Asset".into(),build_version:"fixture".into(),source:String::new(),engines:vec!["5.7".into()],bytes:0,download_bytes:0,files:0,path:vault.join(&id).to_string_lossy().into_owned(),hashes:BTreeMap::new()};
  (base,vault,request,Plan{info,intent:None,files:BTreeMap::new()})
 }
 #[test]fn queued_transfer_resume_keeps_exact_saved_plan_and_cancellation_forgets_only_its_metadata(){
  let f=ChunkFixture::new();let(base,vault,request,plan)=queue_fixture(&f);save_at(&base,&plan).unwrap();
  let partial=vault.join(".partial").join(&plan.info.id).join("chunks/fixture.part");fs::create_dir_all(partial.parent().unwrap()).unwrap();fs::write(&partial,b"downloaded prefix").unwrap();
  let other=base.join(format!("{}.json",digest(b"other request")));fs::write(&other,b"other task metadata").unwrap();
  let restored=queued_at(&base,&request,&plan.info.id,&vault).unwrap().unwrap();assert_eq!(serde_json::to_vec(&restored).unwrap(),serde_json::to_vec(&plan).unwrap());
  forget_queued_at(&base,&request,&plan.info.id,&vault).unwrap();assert!(!owned(&base,&plan.info.id,"json").unwrap().exists());assert!(!owned(&base,&plan.info.id,"zlib").unwrap().exists());assert_eq!(fs::read(partial).unwrap(),b"downloaded prefix");assert_eq!(fs::read(other).unwrap(),b"other task metadata");
 }
 #[test]fn explicit_manual_resume_preserves_the_confirmed_destination_and_rejects_other_intents(){
  let f=ChunkFixture::new();let(base,vault,mut request,mut plan)=queue_fixture(&f);
  let intent=Intent{mode:"install".into(),project:f.root.join("Game.uproject").to_string_lossy().into(),project_name:"Game".into(),engine_version:"5.7".into(),update_id:None};
  plan.intent=Some(intent.clone());save_at(&base,&plan).unwrap();request.manual_intent=Some(intent);
  assert!(queued_at(&base,&request,&plan.info.id,&vault).unwrap().is_some());
  request.manual_intent.as_mut().unwrap().project="Other.uproject".into();
  assert!(queued_at(&base,&request,&plan.info.id,&vault).is_err());assert!(owned(&base,&plan.info.id,"zlib").unwrap().exists());
 }
 #[test]fn queued_resume_and_cancel_refuse_manual_intents_or_mismatched_scope_without_changing_metadata(){
  let f=ChunkFixture::new();let(base,vault,request,mut plan)=queue_fixture(&f);
  for mode in ["vault","install"]{
   plan.intent=Some(Intent{mode:mode.into(),project:"X:/Fixture/Game.uproject".into(),project_name:"Game".into(),engine_version:"5.7".into(),update_id:None});save_at(&base,&plan).unwrap();let original=fs::read(owned(&base,&plan.info.id,"zlib").unwrap()).unwrap();
   assert!(queued_at(&base,&request,&plan.info.id,&vault).is_err());assert!(forget_queued_at(&base,&request,&plan.info.id,&vault).is_err());assert_eq!(fs::read(owned(&base,&plan.info.id,"zlib").unwrap()).unwrap(),original);
  }
  plan.intent=None;save_at(&base,&plan).unwrap();let original=fs::read(owned(&base,&plan.info.id,"zlib").unwrap()).unwrap();
  for field in ["asset","artifact","engine","vault"]{
   let mut mismatched=request.clone();let mut target=vault.clone();match field{"asset"=>mismatched.asset_id="another".into(),"artifact"=>mismatched.artifact_id="another".into(),"engine"=>mismatched.selected_engine="5.8".into(),_=>target=f.root.join("OtherVault")}
   assert!(forget_queued_at(&base,&mismatched,&plan.info.id,&target).is_err());assert_eq!(fs::read(owned(&base,&plan.info.id,"zlib").unwrap()).unwrap(),original);
  }
 }
 #[tokio::test]async fn accepted_cancel_prevents_commit_gate_and_closed_gate_disables_late_controls(){
  let state=crate::vault::queue_test_state();state.cancel.store(true,Ordering::SeqCst);
  assert!(begin_finalization(&state).await.is_err());assert!(state.queue_control_open.load(Ordering::SeqCst));assert!(state.pause_available.load(Ordering::SeqCst));
  state.cancel.store(false,Ordering::SeqCst);begin_finalization(&state).await.unwrap();assert!(!state.queue_control_open.load(Ordering::SeqCst));assert!(!state.pause_available.load(Ordering::SeqCst));
 }
 #[tokio::test]async fn metadata_wait_yields_to_stop_without_waiting_for_network_timeout(){
  let state=std::sync::Arc::new(VaultState::default());let worker=state.clone();
  let task=tokio::spawn(async move{crate::vault::queue_wait(&worker,std::future::pending::<()>()).await});
  tokio::task::yield_now().await;state.cancel.store(true,Ordering::SeqCst);assert!(tokio::time::timeout(Duration::from_secs(1),task).await.unwrap().unwrap().is_err());
 }
 fn accept_request(server:&std::net::TcpListener)->(std::net::TcpStream,String){
  server.set_nonblocking(true).unwrap();let start=Instant::now();let mut stream=loop{match server.accept(){Ok((s,_))=>break s,Err(e)if e.kind()==std::io::ErrorKind::WouldBlock&&start.elapsed()<Duration::from_secs(5)=>std::thread::sleep(Duration::from_millis(5)),Err(e)=>panic!("Fixture accept: {e}")}};
  stream.set_nonblocking(false).unwrap();stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();stream.set_write_timeout(Some(Duration::from_secs(5))).unwrap();let mut bytes=vec![];let mut b=[0];while !bytes.ends_with(b"\r\n\r\n"){assert!(bytes.len()<8192);stream.read_exact(&mut b).unwrap();bytes.push(b[0]);}(stream,String::from_utf8(bytes).unwrap().to_lowercase())
 }
 #[tokio::test]async fn corrupt_full_partial_416_restarts_only_its_chunk(){
  let f=ChunkFixture::new();let key=digest(b"guid");let partial=f.root.join(format!("{key}.part"));let bad=encoded(b"wrong");let mut invalid=bad.clone();*invalid.last_mut().unwrap()^=1;fs::write(&partial,&invalid).unwrap();
  let sibling=f.root.join(format!("{}.chunk",digest(b"keep-guid")));let keep=encoded(b"verified keep");fs::write(&sibling,&keep).unwrap();let keep_time=fs::metadata(&sibling).unwrap().modified().unwrap();let server=std::net::TcpListener::bind("127.0.0.1:0").unwrap();let address=server.local_addr().unwrap();let expected=vec![9u8;65536];let raw=encoded(&expected);let body=raw.clone();let offset=invalid.len();
  let worker=std::thread::spawn(move||{let(mut s,h)=accept_request(&server);assert!(h.contains(&format!("range: bytes={offset}-")));write!(s,"HTTP/1.1 416 Range Not Satisfiable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();drop(s);let(mut s,h)=accept_request(&server);assert!(!h.contains("range:"));write!(s,"HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len()).unwrap();s.write_all(&body).unwrap();});
  let mut network=0;let result=chunk(&reqwest::Client::new(),&reqwest::Url::parse(&format!("http://{address}/chunk")).unwrap(),"guid",&f.root,&VaultState::default(),&mut network).await.unwrap();worker.join().unwrap();assert_eq!(result,expected);assert_eq!(network,raw.len()as u64);assert!(!partial.exists());assert_eq!(fs::read(sibling.clone()).unwrap(),keep);assert_eq!(fs::metadata(sibling).unwrap().modified().unwrap(),keep_time);
 }
 #[tokio::test]async fn repeatedly_corrupt_server_is_bounded_and_does_not_leave_poisoned_partial(){
  let f=ChunkFixture::new();let server=std::net::TcpListener::bind("127.0.0.1:0").unwrap();let address=server.local_addr().unwrap();let mut body=encoded(b"bad server");*body.last_mut().unwrap()^=1;
  let worker=std::thread::spawn(move||{for _ in 0..2{let(mut s,h)=accept_request(&server);assert!(!h.contains("range:"));write!(s,"HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len()).unwrap();s.write_all(&body).unwrap();}});
  let mut network=0;assert!(chunk(&reqwest::Client::new(),&reqwest::Url::parse(&format!("http://{address}/chunk")).unwrap(),"guid",&f.root,&VaultState::default(),&mut network).await.is_err());worker.join().unwrap();assert!(!f.root.join(format!("{}.part",digest(b"guid"))).exists());assert!(!f.root.join(format!("{}.chunk",digest(b"guid"))).exists());
 }
 #[tokio::test]async fn oversized_cached_partial_and_chunk_restart_without_reading_the_oversized_body(){
  for extension in ["part","chunk"]{
   let f=ChunkFixture::new();let poison=f.root.join(format!("{}.{extension}",digest(b"guid")));let file=OpenOptions::new().write(true).create_new(true).open(&poison).unwrap();file.set_len(CHUNK_LIMIT as u64+1).unwrap();drop(file);
   let sibling=f.root.join(format!("{}.chunk",digest(b"keep")));fs::write(&sibling,b"untouched").unwrap();let server=std::net::TcpListener::bind("127.0.0.1:0").unwrap();let address=server.local_addr().unwrap();let body=encoded(b"replacement");
   let worker=std::thread::spawn(move||{let(mut s,h)=accept_request(&server);assert!(!h.contains("range:"));write!(s,"HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len()).unwrap();s.write_all(&body).unwrap();});
   let mut network=0;assert_eq!(chunk(&reqwest::Client::new(),&reqwest::Url::parse(&format!("http://{address}/chunk")).unwrap(),"guid",&f.root,&VaultState::default(),&mut network).await.unwrap(),b"replacement");worker.join().unwrap();assert_eq!(fs::read(sibling).unwrap(),b"untouched");assert!(!f.root.join(format!("{}.part",digest(b"guid"))).exists());
  }
 }
 #[tokio::test]async fn oversized_stream_restarts_once_and_then_accepts_valid_block(){
  let f=ChunkFixture::new();let server=std::net::TcpListener::bind("127.0.0.1:0").unwrap();let address=server.local_addr().unwrap();let worker=std::thread::spawn(move||{for body in [encoded(&vec![4u8;2048]),encoded(b"replacement")]{let(mut s,h)=accept_request(&server);assert!(!h.contains("range:"));write!(s,"HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len()).unwrap();s.write_all(&body).unwrap();}});
  let mut network=0;assert_eq!(chunk_with_limit(&reqwest::Client::new(),&reqwest::Url::parse(&format!("http://{address}/chunk")).unwrap(),"guid",&f.root,&VaultState::default(),&mut network,1024).await.unwrap(),b"replacement");worker.join().unwrap();assert!(!f.root.join(format!("{}.part",digest(b"guid"))).exists());
 }
 #[tokio::test]async fn repeatedly_oversized_stream_stops_after_one_restart_and_removes_poison(){
  let f=ChunkFixture::new();let server=std::net::TcpListener::bind("127.0.0.1:0").unwrap();let address=server.local_addr().unwrap();let body=encoded(&vec![4u8;2048]);let worker=std::thread::spawn(move||{for _ in 0..2{let(mut s,h)=accept_request(&server);assert!(!h.contains("range:"));write!(s,"HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len()).unwrap();s.write_all(&body).unwrap();}});
  let mut network=0;assert!(chunk_with_limit(&reqwest::Client::new(),&reqwest::Url::parse(&format!("http://{address}/chunk")).unwrap(),"guid",&f.root,&VaultState::default(),&mut network,1024).await.unwrap_err().contains("Слишком большой блок"));worker.join().unwrap();assert!(!f.root.join(format!("{}.part",digest(b"guid"))).exists());assert!(!f.root.join(format!("{}.chunk",digest(b"guid"))).exists());
 }
 #[tokio::test]async fn abrupt_stream_failure_keeps_prefix_and_next_call_resumes_it(){
  let f=ChunkFixture::new();let server=std::net::TcpListener::bind("127.0.0.1:0").unwrap();let address=server.local_addr().unwrap();let expected=vec![3u8;32768];let raw=encoded(&expected);let body=raw.clone();let half=8000;
  let worker=std::thread::spawn(move||{let(mut s,h)=accept_request(&server);assert!(!h.contains("range:"));write!(s,"HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len()).unwrap();s.write_all(&body[..half]).unwrap();drop(s);let(mut s,h)=accept_request(&server);assert!(h.contains(&format!("range: bytes={half}-")));write!(s,"HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nContent-Range: bytes {}-{}/{}\r\nConnection: close\r\n\r\n",body.len()-half,half,body.len()-1,body.len()).unwrap();s.write_all(&body[half..]).unwrap();});
  let url=reqwest::Url::parse(&format!("http://{address}/chunk")).unwrap();let mut network=0;let state=VaultState::default();assert!(chunk(&reqwest::Client::new(),&url,"guid",&f.root,&state,&mut network).await.is_err());let partial=f.root.join(format!("{}.part",digest(b"guid")));assert_eq!(fs::read(&partial).unwrap(),raw[..half]);
  assert_eq!(chunk(&reqwest::Client::new(),&url,"guid",&f.root,&state,&mut network).await.unwrap(),expected);worker.join().unwrap();assert_eq!(network,raw.len()as u64);assert!(!partial.exists());
 }
 #[tokio::test]async fn paused_task_waits_and_cancel_unblocks_it(){let state=std::sync::Arc::new(VaultState::default());state.paused.store(true,Ordering::SeqCst);let s=state.clone();let task=tokio::spawn(async move{checkpoint(&s).await});tokio::time::sleep(Duration::from_millis(20)).await;assert!(!task.is_finished());state.cancel.store(true,Ordering::SeqCst);assert!(tokio::time::timeout(Duration::from_secs(1),task).await.unwrap().unwrap().is_err());}
 #[test]fn chunk_guard_removes_only_its_temporary_file(){let base=std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());fs::create_dir_all(&base).unwrap();fs::write(base.join("own.tmp"),b"partial").unwrap();fs::write(base.join("keep"),b"keep").unwrap();drop(Temporary(base.join("own.tmp")));assert!(!base.join("own.tmp").exists());assert_eq!(fs::read(base.join("keep")).unwrap(),b"keep");fs::remove_dir_all(base).unwrap();}
 fn fixture(root:&Path)->Plan{
  let id=digest(root.to_string_lossy().as_bytes());let hash=digest(b"real file data");let name="Content/Material.uasset".to_string();
  let file=FileManifestList{filename:name.clone(),file_hash:hash.clone(),file_chunk_parts:vec![egs_api::api::types::download_manifest::FileChunkPart{guid:"some-guid".into(),link:Some(reqwest::Url::parse("https://example.com/chunk").unwrap()),offset:4000,size:14}]};
  Plan{intent:Some(Intent{mode:"install".into(),project:"X:/Fixture/Game.uproject".into(),project_name:"Game".into(),engine_version:"5.8".into(),update_id:None}),info:Package{artifact_id:"artifact".into(),selected_engine:"5.8".into(),build_version:"build".into(),source:String::new(),asset_id:"asset-id".into(),id:id.clone(),title:"Material".into(),kind:"Asset".into(),engines:vec!["5.8".into()],bytes:14,download_bytes:4096,files:1,path:root.join(id).to_string_lossy().into_owned(),hashes:BTreeMap::from([(name.clone(),hash)])},files:BTreeMap::from([(name,file)])}
 }
 #[test]fn snapshot_survives_restart_with_exact_version_offsets_and_project_intent(){let base=std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());let plan=fixture(&base);save_at(&base.join("tasks"),&plan).unwrap();let restored=load_at(&base.join("tasks"),&plan.info.id).unwrap();assert_eq!(restored.files,plan.files);assert_eq!(restored.info.selected_engine,"5.8");assert_eq!(restored.intent.unwrap().project,"X:/Fixture/Game.uproject");assert!(owned(&base,"../other","json").is_err());fs::remove_dir_all(base).unwrap();}
 fn legacy_project_fixture(root:&Path)->Plan{
  let mut plan=fixture(root);for name in ["DMD_MSS.uproject","Config/DefaultEngine.ini"]{let hash=digest(b"");plan.info.hashes.insert(name.into(),hash.clone());plan.files.insert(name.into(),FileManifestList{filename:name.into(),file_hash:hash,file_chunk_parts:vec![]});}plan.info.files=plan.files.len();plan
 }
 #[test]fn old_asset_resume_repairs_project_kind_and_discards_only_unsafe_memory_intent(){
  let f=ChunkFixture::new();let base=f.root.join("tasks");let mut plan=legacy_project_fixture(&f.root);let existing=f.root.join("Existing.uproject");fs::write(&existing,b"existing user project").unwrap();plan.intent.as_mut().unwrap().project=existing.to_string_lossy().into_owned();save_at(&base,&plan).unwrap();
  let compressed=fs::read(owned(&base,&plan.info.id,"zlib").unwrap()).unwrap();let json=fs::read(owned(&base,&plan.info.id,"json").unwrap()).unwrap();let loaded=load_at(&base,&plan.info.id).unwrap();assert_eq!(loaded.info.kind,"Project");assert!(loaded.intent.is_none());assert_eq!(loaded.files,plan.files);assert_eq!(loaded.info.id,plan.info.id);assert_eq!(loaded.info.artifact_id,plan.info.artifact_id);assert_eq!(loaded.info.selected_engine,"5.8");
  let known=known_packages_at(&base,&f.root);assert_eq!(known.len(),1);assert_eq!(known[&plan.info.id].kind,"Project");let mut task:Task=serde_json::from_slice(&json).unwrap();repair_task_kind(&mut task,&known[&plan.info.id]);assert_eq!(task.kind,"Project");assert!(task.intent.is_none());assert_eq!(task.phase,PROJECT_DESTINATION_REQUIRED);
  assert_eq!(fs::read(owned(&base,&plan.info.id,"zlib").unwrap()).unwrap(),compressed);assert_eq!(fs::read(owned(&base,&plan.info.id,"json").unwrap()).unwrap(),json);assert_eq!(fs::read(existing).unwrap(),b"existing user project");
 }
 #[test]fn project_resume_keeps_vault_only_and_explicit_new_project_destinations(){
  let f=ChunkFixture::new();for vault_only in [true,false]{let base=f.root.join(if vault_only{"vault-only"}else{"new-project"});let mut plan=legacy_project_fixture(&f.root);if vault_only{plan.intent.as_mut().unwrap().mode="vault".into();}else{plan.info.kind="Project".into();plan.intent.as_mut().unwrap().project=f.root.join("NewProject").to_string_lossy().into_owned();}save_at(&base,&plan).unwrap();let loaded=load_at(&base,&plan.info.id).unwrap();assert_eq!(loaded.info.kind,"Project");assert_eq!(loaded.intent.as_ref().unwrap().mode,plan.intent.as_ref().unwrap().mode);assert_eq!(loaded.intent.as_ref().unwrap().project,plan.intent.as_ref().unwrap().project);}
 }
 #[test]fn known_saved_metadata_skips_corrupt_and_invalid_entries_without_mutating_them(){
  let f=ChunkFixture::new();let base=f.root.join("tasks");let plan=legacy_project_fixture(&f.root);save_at(&base,&plan).unwrap();let broken_id=digest(b"broken saved plan");let broken=owned(&base,&broken_id,"zlib").unwrap();fs::write(&broken,b"not compressed metadata").unwrap();let mut invalid=legacy_project_fixture(&f.root);invalid.info.id=digest(b"invalid saved path");invalid.info.path=f.root.join(&invalid.info.id).to_string_lossy().into_owned();invalid.info.hashes.insert("../Other.uproject".into(),digest(b""));invalid.info.files=invalid.info.hashes.len();save_at(&base,&invalid).unwrap();let known=known_packages_at(&base,&f.root);assert_eq!(known.len(),1);assert_eq!(known[&plan.info.id].kind,"Project");assert_eq!(fs::read(broken).unwrap(),b"not compressed metadata");
 }
 fn encoded(data:&[u8])->Vec<u8>{let mut raw=vec![0u8;62];raw[0..4].copy_from_slice(&2986228386u32.to_le_bytes());raw[4..8].copy_from_slice(&2u32.to_le_bytes());raw[8..12].copy_from_slice(&62u32.to_le_bytes());raw[12..16].copy_from_slice(&(data.len()as u32).to_le_bytes());raw[41..61].copy_from_slice(&Sha1::digest(data));raw[61]=2;raw.extend_from_slice(data);raw}
 #[tokio::test]async fn interrupted_http_block_resumes_with_range_and_is_reused_without_network(){
  use std::net::{TcpListener,TcpStream};use std::sync::{Arc,atomic::AtomicUsize};
  fn headers(stream:&mut TcpStream)->String{let mut bytes=vec![];let mut b=[0];while !bytes.ends_with(b"\r\n\r\n"){stream.read_exact(&mut b).unwrap();bytes.push(b[0]);}String::from_utf8(bytes).unwrap()}
  let base=std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());let data=vec![7u8;65536];let raw=encoded(&data);let half=12345;let server=TcpListener::bind("127.0.0.1:0").unwrap();let address=server.local_addr().unwrap();let calls=Arc::new(AtomicUsize::new(0));let count=calls.clone();let body=raw.clone();
  let worker=std::thread::spawn(move||{
   let(mut first,_)=server.accept().unwrap();first.set_read_timeout(Some(Duration::from_secs(5))).unwrap();let h=headers(&mut first);assert!(!h.to_lowercase().contains("range:"));count.fetch_add(1,Ordering::SeqCst);
   write!(first,"HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len()).unwrap();first.write_all(&body[..half]).unwrap();first.flush().unwrap();let _=first.read(&mut[0u8;1]);drop(first);
   let(mut second,_)=server.accept().unwrap();second.set_read_timeout(Some(Duration::from_secs(5))).unwrap();let h=headers(&mut second);assert!(h.to_lowercase().contains(&format!("range: bytes={half}-")));count.fetch_add(1,Ordering::SeqCst);
   write!(second,"HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nContent-Range: bytes {}-{}/{}\r\nConnection: close\r\n\r\n",body.len()-half,half,body.len()-1,body.len()).unwrap();second.write_all(&body[half..]).unwrap();
  });
  let state=Arc::new(VaultState::default());let s=state.clone();let dir=base.clone();let url=reqwest::Url::parse(&format!("http://{address}/chunk")).unwrap();let original=url.clone();
  let task=tokio::spawn(async move{let mut network=0;chunk(&reqwest::Client::new(),&original,"guid",&dir,&s,&mut network).await});
  let partial=base.join(format!("{}.part",digest(b"guid")));
  tokio::time::timeout(Duration::from_secs(3),async{loop{if fs::metadata(&partial).map(|m|m.len()as usize==half).unwrap_or(false){break;}tokio::time::sleep(Duration::from_millis(10)).await;}}).await.unwrap();
  state.paused.store(true,Ordering::SeqCst);tokio::time::sleep(Duration::from_millis(250)).await;assert!(!task.is_finished());assert_eq!(fs::metadata(&partial).unwrap().len(),half as u64);
  state.cancel.store(true,Ordering::SeqCst);assert!(tokio::time::timeout(Duration::from_secs(2),task).await.unwrap().unwrap().is_err());
  let restarted=VaultState::default();let mut network=0;let result=chunk(&reqwest::Client::new(),&url,"guid",&base,&restarted,&mut network).await.unwrap();assert_eq!(result,data);assert_eq!(network,(raw.len()-half)as u64);assert_eq!(calls.load(Ordering::SeqCst),2);
  let reused=chunk(&reqwest::Client::new(),&url,"guid",&base,&restarted,&mut network).await.unwrap();assert_eq!(reused,data);assert_eq!(calls.load(Ordering::SeqCst),2);worker.join().unwrap();fs::remove_dir_all(base).unwrap();
 }
 #[test]fn paused_progress_has_zero_speed_and_disables_pause_during_finalization(){let state=VaultState::default();state.paused.store(true,Ordering::SeqCst);state.pause_available.store(true,Ordering::SeqCst);emit(&state,Progress{phase:"Downloading".into(),done:40,total:100,files_done:1,files_total:3,network_bytes:70,bytes_per_second:90,paused:false,can_pause:false});let p=state.latest.lock().unwrap().clone().unwrap();assert!(p.paused&&p.can_pause);assert_eq!(p.done,40);assert_eq!(p.bytes_per_second,0);state.paused.store(false,Ordering::SeqCst);state.pause_available.store(false,Ordering::SeqCst);emit(&state,p);let p=state.latest.lock().unwrap().clone().unwrap();assert!(!p.paused&&!p.can_pause);}
 #[test]fn saved_task_validation_rejects_foreign_paths_reserved_metadata_and_bad_offsets(){
  let root=crate::storage::vault();let mut plan=fixture(&root);assert!(validate(&plan).is_ok());
  plan.files.values_mut().next().unwrap().file_chunk_parts[0].offset=u128::MAX;assert!(validate(&plan).is_err());
  let mut plan=fixture(&root);plan.info.path=root.join("other").to_string_lossy().into_owned();assert!(validate(&plan).is_err());
  let mut plan=fixture(&root);let mut f=plan.files.pop_first().unwrap().1;f.filename="package.um.json".into();plan.info.hashes=BTreeMap::from([(f.filename.clone(),f.file_hash.clone())]);plan.files.insert(f.filename.clone(),f);assert!(validate(&plan).is_err());
 }
 #[tokio::test]async fn server_without_range_restarts_only_the_incomplete_block(){
  use std::net::TcpListener;let base=std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());fs::create_dir_all(&base).unwrap();let data=b"complete block".to_vec();let raw=encoded(&data);fs::write(base.join(format!("{}.part",digest(b"guid"))),&raw[..20]).unwrap();
  let server=TcpListener::bind("127.0.0.1:0").unwrap();let address=server.local_addr().unwrap();let body=raw.clone();let worker=std::thread::spawn(move||{let(mut stream,_)=server.accept().unwrap();stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();let mut h=vec![];let mut byte=[0];while !h.ends_with(b"\r\n\r\n"){stream.read_exact(&mut byte).unwrap();h.push(byte[0]);}assert!(String::from_utf8(h).unwrap().to_lowercase().contains("range: bytes=20-"));write!(stream,"HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len()).unwrap();stream.write_all(&body).unwrap();});
  let mut network=0;let result=chunk(&reqwest::Client::new(),&reqwest::Url::parse(&format!("http://{address}/chunk")).unwrap(),"guid",&base,&VaultState::default(),&mut network).await.unwrap();assert_eq!(result,data);assert_eq!(network,raw.len()as u64);worker.join().unwrap();fs::remove_dir_all(base).unwrap();
 }
 #[test]fn successful_download_cleanup_removes_owned_temporaries_but_preserves_unknown_files(){
  let base=std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());let id=digest(base.to_string_lossy().as_bytes());let stage=base.join(&id);fs::create_dir_all(stage.join("chunks")).unwrap();fs::write(stage.join("chunks").join(format!("{}.chunk",digest(b"block"))),b"cached").unwrap();let temp=stage.join(format!("{}.tmp",uuid::Uuid::new_v4().simple()));fs::write(&temp,b"old assembly").unwrap();fs::write(stage.join("keep.txt"),b"keep").unwrap();assert!(cleanup(&stage,&id).is_err());assert!(!temp.exists());assert_eq!(fs::read(stage.join("keep.txt")).unwrap(),b"keep");fs::remove_file(stage.join("keep.txt")).unwrap();cleanup(&stage,&id).unwrap();assert!(!stage.exists());
 }
}
