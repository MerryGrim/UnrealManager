const assert = require('node:assert/strict');
const env = require('./test-env.cjs');
const marketplaceWarning = 'Старые покупки UE Marketplace загружены не полностью. Обновите библиотеку, чтобы повторить.';
const marketplaceId = 'legacy-vault-office';
const marketplaceArtifact = 'LegacyOffice-426';

const events = `export async function listen(name,fn) {window.listeners[name]=fn;return ()=>delete window.listeners[name];}`;
const native = `
export class Channel {constructor(callback){this.onmessage=callback;}}
export async function invoke(name,args){
 window.calls.push({name,args});
 switch(name){
 case 'vault_queue_get':return structuredClone(window.queue);
 case 'vault_epic_status':return {directory:'',items:[],warnings:[]};
 case 'plugins_installed':case 'engine_resume_tasks':return [];
 case 'vault_list':return [...window.packages];
 case 'vault_resume_tasks':return [window.task];
 case 'vault_storage_get':return {vaultPath:'X:/Vault'};
 case 'fab_cached_library': return {items:window.catalogue,cachedAt:1,stale:false,legacyVaultWarning:window.marketplaceWarning};
 case 'fab_library': {
  if (window.holdMarketplaceSync) {
   args.onProgress.onmessage({phase:'legacy',pages:1,items:window.catalogue.length,done:1,total:3});
   await new Promise(resolve=>window.finishMarketplaceSync=resolve);
   window.marketplaceWarning=${JSON.stringify(marketplaceWarning)};
   return {items:window.catalogue,legacyVaultWarning:window.marketplaceWarning};
  }
  return {items:window.catalogue};
 }
 case 'fab_details': {
  if (args.id!==${JSON.stringify(marketplaceId)}) throw Error('Unexpected detail item');
  return {id:args.id,description:'Fixture description from the Epic catalogue',author:'Fixture publisher',images:[],url:null,cachedAt:1,notice:''};
 }
 case 'vault_check_update':{
  const latestId=window.latest[args.id]||args.id;
  return {currentId:args.id,latestId,status:args.id===latestId?'current':window.packages.some(p=>p.id===latestId)?'downloaded':'available',changed:1,added:0,removed:0,downloadBytes:100};
 }
 case 'vault_queue_enqueue':{
  const r=args.request;
  if(r.assetId==='a'&&window.holdFirst)await new Promise(resolve=>window.releaseFirst=resolve);
  if(window.failNext){window.failNext=false;throw 'Fixture request failed';}
  const id='q-'+r.assetId+'-'+r.artifactId;
  if(window.queue.items.some(row=>row.id===id))throw 'Duplicate queue request';
  const active=!window.queue.activeId&&!window.queue.paused;
  if(active)window.queue.activeId=id;
  window.queue.items.push({...r,id,status:active?'downloading':'pending',error:null,packageId:active?window.latest[r.updateId]:null,requestedVaultPath:'X:/Vault',progress:null});
  return window.emitQueue();
 }
 case 'vault_queue_resume':return window.emitQueue();
 case 'vault_queue_install_preview':{
  const p=window.packages.find(item=>item.assetId===args.id);
  return [{...p,id:'previewed-'+args.id},{target:args.project,compatible:false,conflicts:[],files:1,existing:0}];
 }
 case 'vault_discard':return;
 default:throw Error('Unexpected IPC '+name);
 }
}`;

const harness = `
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {useVault} from './src/Vault';
import {UpdatesView} from './src/UpdatesView';
import {PluginsView} from './src/PluginsView';
import {FabLibrary} from './src/EpicLibrary';
import {PageActionsTarget} from './src/PageActions';
function Harness(){
 const v=useVault([{name:'Game',path:'X:/Project/Game.uproject',engineAssociation:'5.7'}],()=>{});
 const [tab,setTab]=useState('updates');
 return <><header>{['updates','plugins','library','downloads'].map(id=><button key={id} onClick={()=>setTab(id)}>{id}</button>)}</header>
 <PageActionsTarget.Provider value={document.getElementById('actions')}>
 <div hidden={tab!=='updates'}><UpdatesView items={v.items} account={{signedIn:true,displayName:'Fixture'}} busy={v.busy} onDownload={v.openUpdate} transfers={v.updateTransfers} queueItems={v.queue.items} onCount={()=>{}} onProjectUpdate={v.openProjectUpdate}/></div>
 {tab==='plugins'&&<PluginsView items={v.items} busy={v.busy} onInstall={v.openInstall} onLibrary={()=>setTab('library')} onRefresh={v.refresh} onDownload={i=>v.select(i,false,true)} onUpdate={v.openProjectUpdate} transfers={v.updateTransfers} downloadProgress={v.tileProgress}/>}
 {tab==='library'&&<FabLibrary account={{signedIn:true,displayName:'Fixture'}} onLogin={()=>{}} onDownload={v.select} downloadBusy={v.busy} downloadProgress={v.tileProgress} pendingProgress={v.pendingProgress} refreshSignal={0} downloaded={v.items} onVaultChanged={v.refresh}/>}
 {tab==='downloads'&&v.view}{v.dialog}</PageActionsTarget.Provider></>;
}
createRoot(document.getElementById('root')).render(<Harness/>);`;

(async()=>{
 const bundle=await env.esbuild.build({stdin:{contents:harness,resolveDir:env.root,loader:'tsx'},bundle:true,write:false,loader:{'.svg':'dataurl'},
 plugins:[{name:'native',setup(build){
  build.onResolve({filter:/^@tauri-apps\/api\/(core|event)$/},args=>({path:args.path,namespace:'fixture'}));
  build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path.endsWith('/event')?events:native}));
 }}]});
 const browser=await env.playwright.chromium.launch(env.browserLaunchOptions);
 try{
  const page=await browser.newPage({locale:'ru-RU'});
  const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  await page.route('http://um-queue.test/',route=>route.fulfill({contentType:'text/html',body:'<html><head><meta charset="utf-8"></head><body><div id="actions"></div><div id="root"></div></body></html>'}));
  await page.goto('http://um-queue.test/');
  await page.evaluate(({marketplaceId,marketplaceArtifact})=>{
   window.calls=[];window.listeners={};window.holdFirst=true;
   window.queue={revision:0,paused:false,activeId:null,items:[],completed:null};
   window.emitQueue=(completed=null)=>{
    window.queue.revision++;
    const result=structuredClone({...window.queue,completed});
    window.listeners['vault-queue-changed']?.({payload:result});return result;
   };
   window.catalogue=['a','b','c','d','e','f'].map((id,index)=>({id,title:['First','Second','Plugin','Asset','Project','Retry'][index],kind:index===2?'Plugin':index===4?'Project':'Asset',categories:[],source:'Fab',engineVersions:['5.8'],versions:[{artifactId:'artifact-'+id,engines:['5.8'],platforms:['Windows']}]}));
   window.catalogue[2].versions.push({artifactId:'older-c',engines:['5.7'],platforms:['Windows']});
   window.packages=window.catalogue.map(item=>({id:'old-'+item.id,assetId:item.id,title:item.title,kind:item.kind,engines:['5.8'],artifactId:'artifact-'+item.id,selectedEngine:'5.8',bytes:100,downloadBytes:100,files:1,path:'X:/Vault/old-'+item.id}));
   window.catalogue.push(
    {id:marketplaceId,title:'Vault Office',kind:'Asset',categories:['Environments'],source:'UE Marketplace',legacyVault:true,engineVersions:['UE_4.26'],versions:[{artifactId:marketplaceArtifact,engines:['UE_4.26'],platforms:['Windows']}]},
    {id:'fab-office',title:'Fab Office',kind:'Asset',categories:['UI & Interfaces'],source:'Fab',engineVersions:['4.26'],versions:[{artifactId:'fab-office-426',engines:['4.26'],platforms:['Windows']}]}
   );
   window.latest=Object.fromEntries(window.packages.map(p=>[p.id,'new-'+p.assetId]));
   window.task={id:'saved-task',assetId:'saved-asset',title:'Saved transfer',kind:'Asset',selectedEngine:'5.8',path:'X:/Vault/saved-task',phase:'На паузе',done:30,total:100};
  },{marketplaceId,marketplaceArtifact});
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  const tab=name=>page.getByRole('button',{name,exact:true});
  const check=tab('Проверить обновления');
  const row=title=>page.locator('.update-card').filter({has:page.getByRole('heading',{name:title,exact:true})});
  const update=title=>row(title).getByRole('button',{name:'Обновить',exact:true});
  await check.click();
  await update('First').click();
  await page.waitForFunction(()=>!!window.releaseFirst);
  await update('Second').click();
  await row('Second').getByText('Обновляется',{exact:true}).waitFor();
  await page.evaluate(()=>window.releaseFirst());
  await row('First').getByText('В очереди',{exact:true}).waitFor();
  assert.equal(await update('First').count(),0);
  assert(await check.isEnabled());
  await check.click();
  await page.getByRole('button',{name:'Проверить обновления',exact:true}).waitFor();
  await page.evaluate(()=>window.failNext=true);
  await update('Retry').click();
  await row('Retry').getByText('Fixture request failed',{exact:true}).waitFor();
  await row('Retry').getByRole('button',{name:'Повторить',exact:true}).click();
  await row('Retry').getByText('В очереди',{exact:true}).waitFor();

  await tab('plugins').click();
  const plugin=page.locator('.plugin-tile');
  await plugin.waitFor();
  const pluginSearch=page.getByRole('textbox',{name:'Поиск плагинов'});
  const pluginClear=page.getByRole('button',{name:'Очистить поиск',exact:true});
  const pluginEngine=page.getByRole('combobox',{name:'Версия UE для плагинов'});
  await pluginEngine.selectOption('5.8');
  assert.equal(await pluginClear.count(),0);
  await pluginSearch.fill('missing-plugin');
  await plugin.waitFor({state:'hidden'});
  assert.equal(await page.locator('.search-field-clear').count(),1);
  await pluginClear.click();
  await plugin.waitFor();
  assert.equal(await pluginSearch.inputValue(),'');
  assert(await pluginSearch.evaluate(input=>document.activeElement===input));
  assert.equal(await pluginEngine.inputValue(),'5.8');
  assert.equal(await pluginClear.count(),0);
  assert(await plugin.isEnabled());
  await plugin.click({button:'right'});
  await page.getByRole('menuitem',{name:'Скачать в хранилище'}).click();
  const dialog=()=>page.getByRole('dialog');
  const choose=id=>dialog().getByRole('combobox',{name:'Версия Unreal Engine для материала',exact:true}).selectOption(JSON.stringify(['artifact-'+id,'5.8']));
  await choose('c');
  await dialog().getByRole('button',{name:'Добавить в очередь',exact:true}).click();
  await plugin.click({button:'right'});
  await page.getByRole('menuitem',{name:'Скачать в хранилище'}).click();
  await choose('c');
  assert(await dialog().getByRole('button',{name:'В очереди',exact:true}).isDisabled());
  await dialog().getByRole('combobox',{name:'Версия Unreal Engine для материала'}).selectOption(JSON.stringify(['older-c','5.7']));
  await dialog().getByRole('button',{name:'Добавить в очередь',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.queue.items.filter(row=>row.assetId==='c').length),2);
  await tab('library').click();
  const fabSource=page.getByRole('tab',{name:'Fab',exact:true});
  const legacySource=page.getByRole('tab',{name:'UE Marketplace',exact:true});
  const versionFilter=page.getByRole('combobox',{name:'Версия Unreal Engine',exact:true});
  const topicFilter=page.getByRole('combobox',{name:'Тематика',exact:true});
  const marketplaceTile=tab('Открыть Vault Office');
  const fabTile=tab('Открыть Fab Office');
  const librarySearch=page.getByRole('textbox',{name:'Поиск в библиотеке',exact:true});
  await versionFilter.getByRole('option',{name:'4.26',exact:true}).waitFor({state:'attached'});
  assert.equal(await fabSource.getAttribute('aria-selected'),'true');
  assert.equal(await marketplaceTile.count(),0);
  assert(await fabTile.isVisible());
  assert.deepEqual(await versionFilter.locator('option').allTextContents(),['Все версии UE','5.8','4.26']);
  assert.deepEqual(await topicFilter.locator('option').allTextContents(),['Все тематики','Интерфейсы']);
  assert.match(await page.locator('.library-summary').innerText(),/^7 материалов/);
  await versionFilter.selectOption('5.8');
  await topicFilter.selectOption({label:'Интерфейсы'});
  await librarySearch.fill('Office');
  const callsBeforeSwitch=await page.evaluate(()=>window.calls.filter(call=>['fab_library','fab_cached_library'].includes(call.name)).length);
  await fabSource.press('ArrowRight');
  assert.equal(await legacySource.getAttribute('aria-selected'),'true');
  assert(await legacySource.evaluate(el=>document.activeElement===el));
  assert(await page.getByRole('tabpanel',{name:'UE Marketplace',exact:true}).isVisible());
  assert.equal(await versionFilter.inputValue(),'All');
  assert.equal(await topicFilter.inputValue(),'');
  assert.equal(await librarySearch.inputValue(),'Office');
  assert.deepEqual(await versionFilter.locator('option').allTextContents(),['Все версии UE','4.26']);
  assert.deepEqual(await topicFilter.locator('option').allTextContents(),['Все тематики','Окружения']);
  assert.match(await page.locator('.library-summary').innerText(),/^1 материалов/);
  assert.match(await page.locator('.downloaded-filter').innerText(),/\(0\)/);
  assert.equal(await fabTile.count(),0);
  assert(await marketplaceTile.getByText('UE Marketplace',{exact:true}).isVisible());
  assert.equal(await page.evaluate(()=>window.calls.filter(call=>['fab_library','fab_cached_library'].includes(call.name)).length),callsBeforeSwitch);
  await versionFilter.selectOption('4.26');

  await page.evaluate(()=>{window.holdMarketplaceSync=true;});
  await tab('Обновить библиотеку').click();
  const legacyProgress=page.getByRole('progressbar',{name:'Проверяем UE Marketplace…'});
  await legacyProgress.waitFor();
  assert.equal(await legacyProgress.getAttribute('value'),'1');
  assert.equal(await legacyProgress.getAttribute('max'),'3');
  await page.getByText('Проверено материалов UE Marketplace: 1 / 3',{exact:true}).waitFor();
  await page.evaluate(()=>window.finishMarketplaceSync());
  await legacyProgress.waitFor({state:'hidden'});
  assert.equal(await page.getByText(marketplaceWarning,{exact:true}).count(),0);
  assert(await marketplaceTile.isVisible());

  await marketplaceTile.click({button:'right'});
  await page.getByRole('menuitem',{name:'Информация',exact:true}).click();
  await dialog().getByText('Fixture description from the Epic catalogue',{exact:true}).waitFor();
  assert.equal(await dialog().getByRole('button',{name:'Открыть на Fab'}).count(),0);
  await dialog().getByRole('button',{name:'Скачать в хранилище',exact:true}).click();
  await dialog().getByRole('combobox',{name:'Версия Unreal Engine для материала',exact:true}).selectOption(JSON.stringify([marketplaceArtifact,'4.26']));
  await dialog().getByRole('button',{name:'Добавить в очередь',exact:true}).click();
  await page.waitForFunction(id=>window.queue.items.some(q=>q.assetId===id),marketplaceId);
  const request=await page.evaluate(id=>window.calls.find(call=>call.name==='vault_queue_enqueue'&&call.args.request.assetId===id).args.request,marketplaceId);
  assert.deepEqual(request,{assetId:marketplaceId,artifactId:marketplaceArtifact,selectedEngine:'4.26',title:'Vault Office'});
  await page.evaluate(()=>{window.holdMarketplaceSync=false;});
  const syncs=await page.evaluate(()=>window.calls.filter(call=>call.name==='fab_library').length);
  await tab('plugins').click();
  await tab('library').click();
  await fabTile.waitFor();
  assert.equal(await fabSource.getAttribute('aria-selected'),'true');
  assert.equal(await page.getByText(marketplaceWarning,{exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>window.calls.filter(call=>call.name==='fab_library').length),syncs);
  for(const [id,title,action,target] of [['d','Asset','Добавить в проект','X:/Project/Game.uproject'],['e','Project','Создать проект','X:/Project/NewProject']]){
   await page.locator('.fab-tile').filter({hasText:title}).click({button:'right'});
   await page.getByRole('menuitem',{name:action,exact:true}).click();
   await choose(id);
   await dialog().getByRole('textbox',{name:'Назначение материала'}).fill(target);
   await dialog().getByRole('button',{name:'Далее',exact:true}).click();
   const add=dialog().getByRole('button',{name:'Добавить в очередь',exact:true});
   await add.waitFor();assert(await add.isDisabled());
   await dialog().getByRole('checkbox').check();await add.click();
   await page.waitForFunction(id=>window.queue.items.some(q=>q.assetId===id),id);
   const intent=await page.evaluate(id=>window.queue.items.find(q=>q.assetId===id).install,id);
   assert.equal(intent.project,target);assert.equal(intent.packageId,'previewed-'+id);assert.equal(intent.acceptVersion,true);
  }
  await tab('downloads').click();
  await page.locator('.vault-resume-tasks').getByRole('button',{name:'Продолжить загрузку'}).click();
  await page.waitForFunction(()=>window.calls.some(c=>c.name==='vault_queue_resume'&&c.args.id==='saved-task'));
  await tab('updates').click();
  await page.evaluate(()=>{
   const original=window.packages.find(p=>p.assetId==='b');
   const downloaded={...original,id:'new-b'};window.packages.push(downloaded);
   window.queue.activeId=null;window.queue.items=window.queue.items.filter(q=>q.assetId!=='b');window.emitQueue(downloaded);
  });
  const dismiss=row('Second').getByRole('button',{name:'Убрать из списка: Second'});
  await dismiss.click();
  assert.equal(await row('Second').count(),0);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('unreal-manager.dismissed-updates.v1'))['old-b']),'new-b');
  await check.click();
  await check.waitFor();
  assert.equal(await row('Second').count(),0);
  await page.evaluate(()=>window.latest['old-b']='next-b');
  await check.click();
  await update('Second').waitFor();
  const calls=await page.evaluate(()=>window.calls.map(c=>c.name));
  assert(!calls.some(name=>['vault_download','vault_prepare','vault_delete','vault_install','vault_resume_prepare'].includes(name)));
  assert.deepEqual(errors,[]);
  console.log('PASS Fab and UE Marketplace tabs show separate tiles, counts and engine/topic options. Tab navigation keeps search, clears source-specific filters, and uses the cached library. Live sync progress remains visible, completed sync banners are absent, and Marketplace UE 4.26 queues the exact artifact without an installed engine.');
  console.log('PASS concurrent Fab update submissions, active and queued rows, metadata refresh, enqueue retry, plugin tile, asset/project destinations and compatibility, saved resume, completed row dismiss and a newer release.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
