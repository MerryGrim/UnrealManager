// Actual ProjectsView, folder dialog, tiles and focus with synthetic native IPC.
// No host folder, project descriptor, profile, scanner or application is opened.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const current=path.resolve(__dirname,'current'),parent=path.resolve(process.env.UM_VERIFICATION_OUTPUT_DIRECTORY||current);
assert(parent===current||parent.startsWith(current+path.sep),'Evidence must remain under verification/current');
const id=new Date().toISOString().replace(/[:.]/g,'-')+'-'+crypto.randomUUID().slice(0,8);
const evidence=path.join(parent,'project-discovery-'+id),temporary=path.join(current,'pdi-'+crypto.randomUUID().slice(0,8));
assert.equal(path.dirname(temporary),current);assert.match(path.basename(temporary),/^pdi-[0-9a-f]{8}$/);
fs.mkdirSync(evidence,{recursive:true});fs.mkdirSync(temporary);
process.env.UM_VERIFICATION_OUTPUT_DIRECTORY=evidence;process.env.TEMP=temporary;process.env.TMP=temporary;
const environment=require('./test-env.cjs'),{root,browserLaunchOptions}=environment;
const alpha={name:'Project Alpha',path:'X:/Fixture/Projects/Alpha/Alpha.uproject',engineAssociation:'5.8',modifiedUnix:10};
const beta={name:'Project Beta',path:'X:/Fixture/Chosen/Nested/Beta/Beta.uproject',engineAssociation:'5.8',modifiedUnix:20};
const selectedRoot='X:/Fixture/Chosen',otherRoot='X:/Fixture/Other';
async function fixtureInvoke(name,args={}){
 const f=window.fixture;window.calls.push({name,path:args.path,id:args.id,folder:args.folder,folders:args.folders?.slice(),hasProgress:!!args.onProgress});
 if(name==='set_ui_language'||name==='settings_write')return;
 if(f.projectActions){
  if(name==='switch_project_engine')return new Promise((resolve,reject)=>{window.switchDialog={resolve,reject};});
  if(name==='project_delete_preview')return args.path.slice(0,args.path.lastIndexOf('/'));
  if(['reveal_project','run_project_game','generate_project_files','launch_project'].includes(name))return;
 }
 if(name==='list_scan_folders'){
  if(f.loadError)throw Error(f.loadError);
  if(f.holdList)return new Promise((resolve,reject)=>window.pendingLists.push({resolve,reject}));
  return f.folders.slice();
 }
 if(name==='choose_project_location')return f.chosenRoot;
 if(name==='set_scan_folders'){
  if(f.saveError)throw Error(f.saveError);
  if(f.holdSave)return new Promise((resolve,reject)=>{window.pendingSave={resolve:value=>{f.folders=args.folders.slice();resolve(value||f.folders.slice());},reject,folders:args.folders.slice()};});
  f.folders=args.folders.slice();return f.folders.slice();
 }
 if(name==='refresh_projects'){
  if(window.pendingScan)throw Error('A duplicate synthetic scan started');
  return new Promise((resolve,reject)=>{window.pendingScan={id:args.id,progress:args.onProgress,foldersAtStart:f.folders.slice(),resolve,reject};window.scanHistory.push(window.pendingScan);});
 }
 if(name==='project_discovery_cancel')return !!window.pendingScan&&args.id===window.pendingScan.id;
 window.unexpected.push(name);throw Error('Unexpected project fixture IPC '+name);
}
const core='export class Channel{constructor(callback){this.onmessage=callback;}}\nexport const invoke='+fixtureInvoke.toString()+';';
function fixtureClient(){
 window.chooseLanguage=setLanguagePreference;setLanguagePreference(window.fixture.locale||'ru');
 function Harness(){
  useLanguage();const[projects,setProjects]=React.useState(window.fixture.projects||[]),[initialLoading,setInitialLoading]=React.useState(!!window.fixture.initialLoading),[active,setActive]=React.useState(true),[target,setTarget]=React.useState(null);
  window.replaceProjects=setProjects;window.setInitialLoading=setInitialLoading;window.setProjectPageActive=setActive;
  const accept=rows=>{window.acceptedLists.push(rows);setProjects(rows);};
  const onEngineChanged=(path,engineAssociation)=>setProjects(rows=>rows.map(project=>project.path===path?{...project,engineAssociation}:project));
  return React.createElement(React.Fragment,null,React.createElement('header',{className:'fixture-actions',ref:setTarget}),React.createElement(PageActionsTarget.Provider,{value:active?target:null},React.createElement(ProjectsView,{projects,onProjects:accept,initialLoading,active,onEngineChanged,onRemoved:path=>setProjects(rows=>rows.filter(row=>row.path!==path))})));
 }
 const tree=createRoot(document.getElementById('root'));window.unmount=()=>tree.unmount();tree.render(React.createElement(React.StrictMode,null,React.createElement(Harness)));
}
const entry="import React from'react';import{createRoot}from'react-dom/client';import{ProjectsView}from'./src/ProjectsView';import{PageActionsTarget}from'./src/PageActions';import{setLanguagePreference,useLanguage}from'./src/i18n';\n"+fixtureClient.toString()+'\nfixtureClient();';
const report={schema:2,mockedNative:true,realFilesystemDiscoveryVerified:false,realPreferencePersistenceVerified:false,checks:[],cases:[],externalRequests:[],errors:[]};
const check=(name,details={})=>report.checks.push({name,passed:true,...details});
async function main(){
 const {esbuild,playwright}=environment;
 const built=await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,define:{'process.env.NODE_ENV':'"development"'},loader:{'.svg':'dataurl'},plugins:[{name:'project-folder-fixture',setup(build){build.onResolve({filter:/^@tauri-apps\/api\/core$/},()=>({path:'core',namespace:'project-fixture'}));build.onLoad({filter:/.*/,namespace:'project-fixture'},()=>({contents:core,loader:'js'}));}}]});
 const browser=await playwright.chromium.launch(browserLaunchOptions),css=fs.readFileSync(path.join(root,'src/styles.css'),'utf8');
 const addon=JSON.parse(fs.readFileSync(path.join(root,'src/locales/project-discovery.json'),'utf8')),folders=JSON.parse(fs.readFileSync(path.join(root,'src/locales/project-folders.json'),'utf8')),overrides=JSON.parse(fs.readFileSync(path.join(root,'src/locales/overrides.json'),'utf8'));
 const dictionaries=Object.fromEntries(['en','de','it','es','fr','zh','ja','ko'].map(locale=>[locale,{...JSON.parse(fs.readFileSync(path.join(root,'src/locales/'+locale+'.json'),'utf8')),...overrides[locale],...addon[locale],...folders[locale]}]));
 function text(source,locale='ru'){const translated=locale==='ru'?source:dictionaries[locale][source];assert.equal(typeof translated,'string','Missing translation '+locale+': '+source);return translated;}
 const flush=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 const status=page=>page.locator('.projects-discovery-status'),toast=page=>page.locator('.projects-toast');
 const callCount=(page,name)=>page.evaluate(name=>window.calls.filter(call=>call.name===name).length,name);
 async function open(fixture={},options={}){
  const context=await browser.newContext({viewport:options.viewport||{width:1280,height:800},locale:'ru-RU',reducedMotion:'reduce'});
  await context.route('**/*',route=>{if(route.request().url()==='https://um-project-discovery.invalid/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><meta charset="utf-8"><style>'+css+'</style></head><body><div id="root"></div></body></html>'});report.externalRequests.push(route.request().url());return route.abort();});
  const page=await context.newPage();page.on('pageerror',error=>report.errors.push(error.message));await page.goto('https://um-project-discovery.invalid/');
  if(options.clock)await page.clock.install();
  await page.evaluate(f=>{window.fixture={folders:['X:/Fixture/Chosen'],chosenRoot:'X:/Fixture/Other',...f};window.calls=[];window.unexpected=[];window.pendingScan=null;window.scanHistory=[];window.pendingLists=[];window.pendingSave=null;window.acceptedLists=[];},fixture);
  await page.addScriptTag({content:built.outputFiles[0].text});await flush(page);return{page,context};
 }
 async function close(context,page){assert.deepEqual(await page.evaluate(()=>window.unexpected),[]);report.cases.push({calls:await page.evaluate(()=>window.calls)});await context.close();}
 async function dialog(page,locale='ru'){await page.getByRole('button',{name:text('Папки проектов',locale),exact:true}).click();const form=page.getByRole('dialog',{name:text('Папки проектов',locale),exact:true});await form.waitFor();return form;}
 async function begin(page,locale='ru'){await page.getByRole('button',{name:text('Обновить список',locale),exact:true}).click();await page.waitForFunction(()=>!!window.pendingScan);return page.evaluate(()=>window.pendingScan.id);}
 async function progress(page,extra={}){await page.evaluate(extra=>{const pending=window.pendingScan;pending.progress.onmessage({id:pending.id,directories:3,scannedEntries:12,found:1,skipped:1,currentDirectory:'X:/Fixture/Chosen/Nested',phase:'scan',limited:false,limitReason:null,errors:[],...extra});},extra);await flush(page);}
 async function finish(page,rows=[],extra={}){await page.evaluate(({rows,extra})=>{const pending=window.pendingScan;window.pendingScan=null;pending.resolve({projects:rows,summary:{id:pending.id,root:pending.foldersAtStart[0]||'',directories:3,scannedEntries:12,found:rows.length,added:0,skipped:0,cancelled:false,limited:false,limitReason:null,errors:[],...extra}});},{rows,extra});await flush(page);}
 async function rowPaths(page){return page.locator('.project-scan-folder-list li span').allTextContents();}
 async function persisted(page){return page.evaluate(()=>window.fixture.folders.slice());}
 try{
  {
   const {page,context}=await open({projects:[alpha,beta],projectActions:true});
   const tile=page.locator('.project-tile').first(),menu=page.getByRole('menu'),buttons=menu.getByRole('menuitem');
   const rightClick=async()=>{await tile.click({button:'right'});await menu.waitFor();};
   const versions=()=>page.locator('.project-version').allTextContents();
   await tile.focus();await page.keyboard.press('Shift+F10');
   assert.deepEqual(await buttons.allTextContents(),['Открыть','Запустить игру','Сменить версию Unreal Engine…','Создать файлы проекта Visual Studio','Перейти к расположению','Удалить проект']);
   assert(await buttons.first().evaluate(e=>e===document.activeElement));
   await page.keyboard.press('ArrowUp');assert(await buttons.last().evaluate(e=>e===document.activeElement));
   await page.keyboard.press('Home');await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowDown');
   await page.keyboard.press('Enter');await page.waitForFunction(()=>!!window.switchDialog);
   assert(await tile.isDisabled());assert.equal(await callCount(page,'switch_project_engine'),1);
   await page.evaluate(()=>window.switchDialog.resolve('5.9'));await flush(page);
   assert.deepEqual(await versions(),['UE 5.9','UE 5.8']);
   for(const cancel of [true,false]){
    await rightClick();await buttons.nth(2).click();
    await page.evaluate(cancel=>cancel?window.switchDialog.resolve(null):window.switchDialog.reject('Engine unavailable'),cancel);await flush(page);
    assert.deepEqual(await versions(),['UE 5.9','UE 5.8']);assert(await tile.isEnabled());
    if(!cancel)assert.equal(await page.getByRole('alert').innerText(),'Engine unavailable');
   }
   assert.equal(await callCount(page,'refresh_projects'),0);assert.equal(await callCount(page,'scan_projects'),0);
   check('Keyboard menu, switch lock, one updated tile, no rescan, unchanged association on cancellation and failure');
   for(const [index,command] of [[3,'generate_project_files'],[4,'reveal_project'],[5,'project_delete_preview'],[1,'run_project_game']]){
    await rightClick();await buttons.nth(index).click();
    assert.equal(await callCount(page,command),1);
    if(index===5){await page.getByRole('dialog').waitFor();await page.keyboard.press('Escape');assert.equal(await callCount(page,'delete_project'),0);}
   }
   assert.equal(await callCount(page,'launch_project'),0);
   await page.locator('.project-tile').last().dblclick();assert.equal(await callCount(page,'launch_project'),1);
   const calls=await page.evaluate(()=>window.calls.filter(c=>c.path));
   assert.equal(calls.length,8);assert(calls.every(c=>c.path===(c.name==='launch_project'?beta.path:alpha.path)));
   check('Game, generation, folder, delete preview and editor use separate commands with exact project paths');
   await close(context,page);
  }
  {
   const {page,context}=await open({projects:[alpha]},{viewport:{width:365,height:240}});
   const tile=page.locator('.project-tile'),menu=page.getByRole('menu');
   for(const locale of ['ru','en','de','it','es','fr','zh','ja','ko']){
    await page.evaluate(locale=>window.chooseLanguage(locale),locale);await flush(page);
    await tile.evaluate(el=>el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:364,clientY:239,button:2})));await menu.waitFor();
    const rect=await menu.boundingBox();
    assert(rect.x>=7&&rect.y>=7&&rect.x+rect.width<=358&&rect.y+rect.height<=233,locale+' menu fits viewport '+JSON.stringify(rect));
    assert(await menu.evaluate(el=>el.scrollWidth===el.clientWidth));
    for(const item of ['Запустить игру','Сменить версию Unreal Engine…','Создать файлы проекта Visual Studio']){
     assert.equal(await menu.getByRole('menuitem',{name:text(item,locale),exact:true}).count(),1);
    }
    await page.keyboard.press('End');await flush(page);
    assert(await menu.getByRole('menuitem').last().evaluate(e=>e===document.activeElement&&e.getBoundingClientRect().bottom<=240));
    await page.keyboard.press('Escape');assert(await tile.evaluate(e=>e===document.activeElement));
   }
   check('Context menu stays visible at the lower right, scrolls internally and restores focus in all nine languages');
   await close(context,page);
  }
  {const{page,context}=await open({projects:[],initialLoading:true});await status(page).getByText('Обновляем список проектов…',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Папки проектов',exact:true}).isDisabled(),true);assert.equal(await page.getByRole('button',{name:'Обновить список',exact:true}).isDisabled(),true);assert.equal(await callCount(page,'refresh_projects'),0);assert.equal(await page.locator('.projects-discovery-help').count(),0);assert.equal(await page.getByText('Проекты не найдены',{exact:true}).count(),0);await page.evaluate(()=>window.setInitialLoading(false));await flush(page);check('Initial loading has visible feedback and never starts an implicit configured-root scan');await close(context,page);}
  {const{page,context}=await open({folders:[selectedRoot,otherRoot],projects:[alpha]});const form=await dialog(page);await form.getByText(selectedRoot,{exact:true}).waitFor();assert.deepEqual(await rowPaths(page),[selectedRoot,otherRoot]);assert.equal(await callCount(page,'refresh_projects'),0);assert.equal(await callCount(page,'choose_project_location'),0);await page.keyboard.press('Escape');await form.waitFor({state:'detached'});await page.getByRole('button',{name:'Папки проектов',exact:true}).evaluate(button=>{if(document.activeElement!==button)throw Error('Dialog did not return focus to its opener');});assert.deepEqual(await persisted(page),[selectedRoot,otherRoot]);check('Configured defaults are displayed without scanning and Escape restores opener focus without saving');await close(context,page);}
  {const{page,context}=await open({folders:[selectedRoot],holdList:true});const form=await dialog(page);await form.getByText('Загружаем папки…',{exact:true}).waitFor();assert.equal(await form.getByRole('button',{name:'Сохранить',exact:true}).isDisabled(),true);await page.evaluate(()=>{window.fixture.holdList=false;for(const pending of window.pendingLists.splice(0))pending.resolve(window.fixture.folders.slice());});await form.getByText(selectedRoot,{exact:true}).waitFor();assert.equal(await form.getByRole('button',{name:'Сохранить',exact:true}).isEnabled(),true);check('Delayed preference loading cannot save an unconfirmed empty list');await close(context,page);}
  {const{page,context}=await open({folders:[selectedRoot],loadError:'simulated preference read failure'});let form=await dialog(page);await form.getByRole('alert').filter({hasText:'simulated preference read failure'}).waitFor();assert.equal(await form.getByRole('button',{name:'Сохранить',exact:true}).isDisabled(),true);assert.equal(await form.getByRole('button',{name:'Добавить папку',exact:true}).isDisabled(),true);await form.getByRole('button',{name:'Сохранить',exact:true}).evaluate(button=>button.click());assert.equal(await callCount(page,'set_scan_folders'),0);await page.keyboard.press('Escape');await form.waitFor({state:'detached'});await page.evaluate(()=>window.fixture.loadError=null);form=await dialog(page);await form.getByText(selectedRoot,{exact:true}).waitFor();assert.equal(await form.getByRole('button',{name:'Сохранить',exact:true}).isEnabled(),true);check('A failed preference read cannot erase configured folders; reopening performs a fresh read');await close(context,page);}
  {const{page,context}=await open({folders:[selectedRoot],chosenRoot:'x:\\fixture\\chosen\\'});const form=await dialog(page);await form.getByText(selectedRoot,{exact:true}).waitFor();await form.getByRole('button',{name:'Добавить папку',exact:true}).click();await flush(page);assert.deepEqual(await rowPaths(page),[selectedRoot]);await page.evaluate(value=>window.fixture.chosenRoot=value,otherRoot);await form.getByRole('button',{name:'Добавить папку',exact:true}).click();await form.getByText(otherRoot,{exact:true}).waitFor();assert.deepEqual(await rowPaths(page),[selectedRoot,otherRoot]);assert.deepEqual(await persisted(page),[selectedRoot]);await form.getByRole('button',{name:'Сохранить',exact:true}).click();await form.waitFor({state:'detached'});assert.deepEqual(await persisted(page),[selectedRoot,otherRoot]);const save=await page.evaluate(()=>window.calls.find(call=>call.name==='set_scan_folders'));assert.deepEqual(save.folders,[selectedRoot,otherRoot]);const reopened=await dialog(page);await reopened.getByText(otherRoot,{exact:true}).waitFor();assert.deepEqual(await rowPaths(page),[selectedRoot,otherRoot]);check('Folder add/dedup preserves order and only explicit Save commits the synthetic preference');await close(context,page);}
  {const{page,context}=await open({folders:[selectedRoot],chosenRoot:null,projects:[alpha]});let form=await dialog(page);await form.getByText(selectedRoot,{exact:true}).waitFor();await form.getByRole('button',{name:'Добавить папку',exact:true}).click();await flush(page);assert.deepEqual(await rowPaths(page),[selectedRoot]);await form.locator('.project-scan-folder-list button').click();await form.getByText('Папки не выбраны.',{exact:true}).waitFor();await form.getByRole('button',{name:'Отмена',exact:true}).click();await form.waitFor({state:'detached'});assert.deepEqual(await persisted(page),[selectedRoot]);form=await dialog(page);await form.getByText(selectedRoot,{exact:true}).waitFor();assert.equal(await page.locator('.project-tile').count(),1);assert.equal(await callCount(page,'set_scan_folders'),0);check('Picker cancellation and unsaved removal do not change saved folders or project cards');await close(context,page);}
  {const{page,context}=await open({folders:[selectedRoot],projects:[alpha]});const form=await dialog(page);await form.getByText(selectedRoot,{exact:true}).waitFor();await form.locator('.project-scan-folder-list button').click();await form.getByRole('button',{name:'Сохранить',exact:true}).click();await form.waitFor({state:'detached'});assert.deepEqual(await persisted(page),[]);assert.equal(await page.locator('.project-tile').count(),1);const saved=await persisted(page);await close(context,page);const restarted=await open({folders:saved,projects:[alpha]});const next=await dialog(restarted.page);await next.getByText('Папки не выбраны.',{exact:true}).waitFor();assert.deepEqual(await rowPaths(restarted.page),[]);await next.getByRole('button',{name:'Отмена',exact:true}).click();await next.waitFor({state:'detached'});await begin(restarted.page);assert.deepEqual(await restarted.page.evaluate(()=>window.pendingScan.foldersAtStart),[]);await finish(restarted.page,[alpha]);assert.equal(await restarted.page.locator('.project-tile').count(),1);check('Explicit empty configuration survives a synthetic restart and refresh preserves known projects without restoring default roots');await close(restarted.context,restarted.page);}
  {const folders=Array.from({length:16},(_,n)=>'X:/Fixture/Folder'+n);const{page,context}=await open({folders});const form=await dialog(page);await form.getByText(folders[15],{exact:true}).waitFor();assert.equal(await form.getByRole('button',{name:'Добавить папку',exact:true}).isDisabled(),true);await form.getByText('Можно выбрать до 16 папок.',{exact:true}).waitFor();await form.getByRole('button',{name:'Добавить папку',exact:true}).evaluate(button=>button.click());assert.equal(await callCount(page,'choose_project_location'),0);check('The folder dialog enforces the 16-choice bound before opening another picker');await close(context,page);}
  {const{page,context}=await open({folders:[selectedRoot],holdSave:true});const form=await dialog(page);await form.getByText(selectedRoot,{exact:true}).waitFor();await form.getByRole('button',{name:'Добавить папку',exact:true}).click();await form.getByText(otherRoot,{exact:true}).waitFor();await form.getByRole('button',{name:'Сохранить',exact:true}).click();await page.waitForFunction(()=>!!window.pendingSave);await page.keyboard.press('Escape');assert.equal(await form.isVisible(),true);assert.equal(await form.getByRole('button',{name:'Отмена',exact:true}).isDisabled(),true);assert.deepEqual(await persisted(page),[selectedRoot]);await page.evaluate(()=>{const p=window.pendingSave;window.pendingSave=null;p.reject(Error('simulated atomic save denial'));});await form.getByRole('alert').filter({hasText:'simulated atomic save denial'}).waitFor();assert.deepEqual(await rowPaths(page),[selectedRoot,otherRoot]);assert.deepEqual(await persisted(page),[selectedRoot]);await page.evaluate(()=>window.fixture.holdSave=false);await form.getByRole('button',{name:'Сохранить',exact:true}).click();await form.waitFor({state:'detached'});assert.deepEqual(await persisted(page),[selectedRoot,otherRoot]);check('Busy Save guards close/Escape; failure retains edits and old configuration until one explicit retry');await close(context,page);}
  {const{page,context}=await open({folders:[selectedRoot],projects:[alpha]});await begin(page);await status(page).getByText('Ищем проекты…',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Папки проектов',exact:true}).isDisabled(),true);assert.equal(await page.getByRole('button',{name:'Обновить список',exact:true}).isDisabled(),true);await page.getByRole('button',{name:'Обновить список',exact:true}).evaluate(button=>button.click());assert.equal(await callCount(page,'refresh_projects'),1);assert.equal(await callCount(page,'choose_project_location'),0);await progress(page);const before=await status(page).innerText();await progress(page,{id:'11111111-1111-4111-8111-111111111111',found:999,currentDirectory:'X:/Fixture/Stale'});assert.equal(await status(page).innerText(),before);assert.equal(await page.locator('progress').count(),0);assert.equal(await page.getByPlaceholder('Поиск проектов',{exact:true}).count(),0);await finish(page,[alpha]);await toast(page).getByRole('status').filter({hasText:'Список обновлён'}).waitFor();assert.equal(await status(page).count(),0);await begin(page);assert.deepEqual(await page.evaluate(()=>window.pendingScan.foldersAtStart),[selectedRoot]);await finish(page,[alpha,beta]);assert.equal(await page.locator('.project-tile').count(),2);assert.equal(await callCount(page,'choose_project_location'),0);assert.equal(await callCount(page,'scan_projects'),0);check('Refresh uses remembered folders, accepts a later neighbour, keeps one UUID job, ignores stale progress and shows no fabricated percentage');await close(context,page);}
  {const{page,context}=await open({projects:[alpha]});const id=await begin(page);await progress(page,{found:1});await page.getByRole('button',{name:'Остановить поиск',exact:true}).click();await status(page).getByRole('status').filter({hasText:'Останавливаем поиск…'}).waitFor();assert.equal(await page.evaluate(()=>window.calls.find(call=>call.name==='project_discovery_cancel').id),id);await finish(page,[alpha,beta],{found:1,added:1,cancelled:true});await toast(page).getByRole('status').filter({hasText:'Поиск остановлен'}).waitFor();assert.equal(await page.locator('.project-tile').count(),2);assert.equal(await callCount(page,'project_discovery_cancel'),1);await page.evaluate(()=>window.scanHistory[0].progress.onmessage({id:window.scanHistory[0].id,phase:'scan',directories:999,scannedEntries:999,found:999,skipped:0,currentDirectory:'X:/Fixture/Late'}));await flush(page);assert.equal(await status(page).count(),0);assert(!(await toast(page).innerText()).includes('999'));check('Authoritative cancellation summary retains partial rows without a terminal Channel event, and late delivery cannot replace it');await close(context,page);}
  {const{page,context}=await open({projects:[alpha]});await begin(page);await progress(page,{phase:'save',found:1});await status(page).getByText('Сохраняем найденные проекты…',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Остановить поиск',exact:true}).isDisabled(),true);await page.getByRole('button',{name:'Остановить поиск',exact:true}).evaluate(button=>button.click());assert.equal(await callCount(page,'project_discovery_cancel'),0);await finish(page,[alpha,beta]);assert.equal(await page.locator('.project-tile').count(),2);check('Atomic save phase cannot be cancelled and the returned project list commits once');await close(context,page);}
  {const{page,context}=await open({projects:[alpha]});await begin(page);await progress(page,{found:0});await finish(page,[alpha,beta],{directories:9,scannedEntries:50,found:2,skipped:4,limited:true,limitReason:'entries',errors:['simulated unavailable configured folder']});await status(page).getByText('Не все папки удалось проверить.',{exact:true}).waitFor();await page.getByText('Поиск ограничен. Можно выбрать более узкую папку.',{exact:true}).waitFor();assert.deepEqual(await page.locator('.projects-discovery-counts dd').allTextContents(),['9','2','4']);await page.locator('.projects-scan-errors summary').click();await page.getByText('simulated unavailable configured folder',{exact:true}).waitFor();assert.equal(await toast(page).count(),0);assert.equal(await page.locator('.project-tile').count(),2);check('Returned limit/errors/counts are authoritative without terminal delivery and never become an unqualified success toast');await close(context,page);}
  {const{page,context}=await open({projects:[alpha]});await begin(page);await progress(page);await page.evaluate(()=>{const p=window.pendingScan;window.pendingScan=null;p.reject(Error('simulated native scanner failure'));});await page.getByRole('alert').filter({hasText:'simulated native scanner failure'}).waitFor();assert.equal(await page.locator('.project-tile').count(),1);assert.equal(await page.evaluate(()=>window.acceptedLists.length),0);assert.equal(await callCount(page,'refresh_projects'),1);assert.equal(await page.getByRole('button',{name:'Обновить список',exact:true}).isEnabled(),true);check('Native refresh failure retains the existing catalogue and requires an explicit new attempt');await close(context,page);}
  {const{page,context}=await open({projects:[alpha]},{clock:true});await begin(page);await finish(page,[alpha]);await toast(page).waitFor();await page.getByRole('button',{name:'Закрыть уведомление',exact:true}).click();assert.equal(await toast(page).count(),0);await begin(page);await finish(page,[alpha]);await toast(page).waitFor();await page.clock.runFor(5100);await toast(page).waitFor({state:'detached'});assert.equal(await status(page).count(),0);check('Completed refresh uses a dismissible five-second toast rather than a permanent status card');await close(context,page);}
  {const{page,context}=await open({projects:[alpha]});const form=await dialog(page);await form.getByText(selectedRoot,{exact:true}).waitFor();await page.evaluate(()=>window.setProjectPageActive(false));await form.waitFor({state:'detached'});assert.equal(await toast(page).count(),0);assert.deepEqual(await persisted(page),[selectedRoot]);await page.evaluate(()=>window.setProjectPageActive(true));await flush(page);assert.equal(await page.getByRole('dialog').count(),0);check('Leaving Projects closes configuration without saving or reopening it on return');await close(context,page);}
  for(const locale of ['ru','en','de','it','es','fr','zh','ja','ko']){const{page,context}=await open({locale,projects:[],folders:[]});const form=await dialog(page,locale);await form.getByText(text('Папки не выбраны.',locale),{exact:true}).waitFor();await form.getByText(text('Кнопка «Обновить список» ищет проекты в этих папках и их подпапках.',locale),{exact:true}).waitFor();await form.getByRole('button',{name:text('Отмена',locale),exact:true}).click();await begin(page,locale);await status(page).getByText(text('Ищем проекты…',locale),{exact:true}).waitFor();await finish(page,[]);await toast(page).getByRole('status').filter({hasText:text('Список обновлён',locale)}).waitFor();if(locale!=='ru')assert(!/[А-Яа-яЁё]/.test(await toast(page).innerText()),'Untranslated completion in '+locale);check('Folder configuration, visible busy state and zero-result completion translate in '+locale);await close(context,page);}
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.externalRequests,[]);report.passed=true;
 }finally{await browser.close();}
}
main().catch(error=>{report.passed=false;report.failure=error.stack;process.exitCode=1;}).finally(()=>{
 try{if(path.dirname(temporary)!==current||fs.lstatSync(temporary).isSymbolicLink())throw Error('Unexpected transient cleanup target');fs.rmSync(temporary,{recursive:true,force:true,maxRetries:10,retryDelay:100});}catch(error){report.cleanupFailure=error.stack;report.passed=false;process.exitCode=1;}
 report.temporaryRemoved=!fs.existsSync(temporary);
 report.scope='Headless actual React components with synthetic folder preferences, channels and returned summaries only. Does not prove filesystem discovery, real preference persistence, drive traversal, permissions or native cancellation.';
 report.sources=['src/ProjectsView.tsx','src/ProjectScanFoldersDialog.tsx','src/ModalFocusScope.tsx','src/App.tsx','src/ProjectTile.tsx','src/i18n.ts','src/locales/project-discovery.json','src/locales/project-folders.json'].filter(name=>fs.existsSync(path.join(root,name))).map(name=>({path:'source/'+name,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(root,name))).digest('hex')}));
 fs.writeFileSync(path.join(evidence,'ui-report.json'),JSON.stringify(report,null,2),{flag:'wx'});console.log((report.passed?'PASS':'FAIL')+' '+report.checks.length+' project folder/discovery UI checks; evidence '+evidence);if(report.failure)console.error(report.failure);if(report.cleanupFailure)console.error(report.cleanupFailure);
});
