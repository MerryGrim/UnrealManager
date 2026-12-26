// Headless plugin upgrades. All Epic, Vault and engine operations use fixtures.
const assert = require('node:assert/strict');
const path = require('node:path');
const env = require('./test-env.cjs');

const events = `export async function listen(name, fn) {window.listeners[name]=fn;return ()=>delete window.listeners[name]}`;
const native = `
export class Channel {constructor(callback){this.onmessage=callback}}
export async function invoke(name,args) {
 window.calls.push({name,args});
 switch (name) {
 case 'vault_queue_get': return structuredClone(window.queue);
 case 'vault_epic_status': return {directory:'',items:[],warnings:[]};
 case 'plugins_installed': return [...window.installed];
 case 'vault_resume_tasks':case 'engine_resume_tasks':return [];
 case 'vault_list': return [...window.packages];
 case 'vault_storage_get': return {vaultPath:'X:/Vault'};
 case 'fab_cached_library': case 'fab_library': return {items:window.catalogue};
 case 'vault_check_update': {
   const current=window.packages.find(p=>p.id===args.id);
   if(current.assetId!==args.assetId)throw Error('Wrong plugin');
   const latestId=window.releases[args.artifact] || args.id;
   const status=latestId===args.id?'current':window.packages.some(p=>p.id===latestId)?'downloaded':'available';
   return {currentId:args.id,latestId,status,changed:1,added:1,downloadBytes:1024*1024};
 }
 case 'vault_queue_enqueue': {
   const r=args.request;
   if(window.fail===r.selectedEngine){window.fail=null;throw 'Fixture error';}
   window.queue.items.push({...r,id:'q-'+r.artifactId,status:'pending',packageId:window.releases[r.artifactId]});
   return window.emit();
 }
 case 'vault_install_preview': return {target:args.project,compatible:true,conflicts:[],files:1,existing:0};
 case 'vault_install': window.installed.push({engine:'5.9',vaultIds:[args.id]});return 1;
 default: throw Error('Unexpected '+name);
 }
}`;
const harness=`
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {useVault} from './src/Vault';
import {UpdatesView} from './src/UpdatesView';
import {PluginsView} from './src/PluginsView';
import {PageActionsTarget} from './src/PageActions';
import {updateTargets} from './src/lib/updateChoices';
window.targets=updateTargets;
function Harness(){
 const [engines,setEngines]=useState(window.engines);
 const [count,setCount]=useState(0);
 const [show,setShow]=useState(false);
 const v=useVault([],()=>{},engines);
 window.changeEngines=setEngines;
 return <PageActionsTarget.Provider value={document.getElementById('actions')}>
  <button onClick={()=>setShow(!show)}>plugins</button><output>{count}</output>
  <div hidden={show}><UpdatesView items={v.items} account={{signedIn:true,displayName:'Fixture'}} busy={v.busy} onDownload={v.openUpdate}
      transfers={v.updateTransfers} queueItems={v.queue.items} onCount={setCount} onProjectUpdate={(old,id)=>window.project=[old.id,id]} engines={engines} onInstall={v.openInstall}/></div>
  {show&&<PluginsView items={v.items} engines={engines} busy={v.busy} onInstall={v.openInstall} onLibrary={()=>{}} onRefresh={v.refresh}
      onDownload={(i,key)=>v.select(i,false,true,key)} onUpdate={v.openProjectUpdate} transfers={v.updateTransfers} downloadProgress={v.tileProgress}/>}
  {v.dialog}
 </PageActionsTarget.Provider>
}
createRoot(document.getElementById('root')).render(<Harness/>);`;

(async()=>{
 const bundle=await env.esbuild.build({stdin:{contents:harness,resolveDir:env.root,loader:'tsx'},bundle:true,write:false,loader:{'.svg':'dataurl'},
    plugins:[{name:'native',setup(build){
     build.onResolve({filter:/^@tauri-apps\/api\/(core|event)$/},args=>({path:args.path,namespace:'fixture'}));
     build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path.endsWith('/event')?events:native}));
    }}]});
 const browser=await env.playwright.chromium.launch(env.browserLaunchOptions);
 try {
  const page=await browser.newPage({locale:'ru-RU',viewport:{width:920,height:760}});
  const errors=[];
  page.setDefaultTimeout(6000);
  page.on('pageerror',e=>errors.push(String(e)));
  await page.route('http://um-plugins.test/',route=>route.fulfill({contentType:'text/html',body:'<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><div id="actions"></div><div id="root"></div></body></html>'}));
  await page.goto('http://um-plugins.test/');
  await page.addStyleTag({path:path.join(env.root,'src/styles.css')});
  await page.evaluate(()=>{
   window.calls=[];window.listeners={};window.installed=[];
   window.engines=[{version:'5.8',path:'X:/UE58'},{version:'5.9',path:'X:/UE59'}];
   window.queue={revision:0,paused:true,activeId:null,items:[],completed:null};
   window.emit=(completed=null)=>{
    window.queue.revision++;
    const response=structuredClone({...window.queue,completed});
    window.listeners['vault-queue-changed']?.({payload:response});return response;
   };
   const row=(artifactId,engine,platform='Win64')=>({artifactId,engines:['UE_'+engine],platforms:[platform]});
   window.catalogue=['Tools','Bridge','Cached','Missing','Material'].map(title=>({
      id:title,title,kind:title==='Material'?'Asset':'Plugin',source:'Fab',engineVersions:['5.8','5.9'],categories:[],
      versions:[row(title+'58','5.8'),row(title+'57','5.7'),row(title+'59','5.9',title==='Missing'?'Darwin':'Windows')]
   }));
   window.catalogue[0].versions.push(row('Tools59','5.9'),row('Tools510','5.10'),row('Tools511','5.11','Mac'));
   window.catalogue[1].versions.push(row('Bridge59b','5.9'));
   window.packages=window.catalogue.map(p=>({id:p.id+'-old',title:p.title,assetId:p.id,kind:p.kind,engines:['UE_5.8'],selectedEngine:'5.8',artifactId:p.id+'58',path:'X:/Vault/'+p.id}));
   window.packages.push({...window.packages[0],id:'Tools-older',artifactId:'ToolsLegacy'});
   window.packages.push({...window.packages[2],id:'Cached-new',selectedEngine:'5.9',engines:['5.9'],artifactId:'Cached59'});
   window.installed.push({engine:'5.9',vaultIds:['Cached-new']});
   window.releases={Tools58:'new58',Tools59:'new59',Tools510:'new510',Bridge59b:'bridge59',Cached59:'Cached-new'};
   window.complete=artifact=>{
     const entry=window.queue.items.find(row=>row.artifactId===artifact);
     const copy={...window.packages[0],artifactId:artifact,selectedEngine:entry.selectedEngine,engines:[entry.selectedEngine],id:entry.packageId};
     window.packages.push(copy);window.queue.items=window.queue.items.filter(q=>q!==entry);window.emit(copy);
   };
  });
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  const button=name=>page.getByRole('button',{name,exact:true});
  const check=async()=>{await button('Проверить обновления').click();await button('Проверить обновления').waitFor()};
  const card=page.locator('.update-card').filter({has:page.getByRole('heading',{name:'Tools'})});
  const select=card.getByRole('combobox');
  await check();
  await button('Скачать для UE 5.9').waitFor();
  assert.equal(await page.locator('.update-card').count(),1);
  await page.locator('output').filter({hasText:/^1$/}).waitFor();
  assert.match(await card.locator('.update-title').innerText(),/UE 5\.8 → UE 5\.9/);
  const checked=await page.evaluate(()=>window.calls.filter(c=>c.name==='vault_check_update').map(c=>c.args.artifact));
  assert.deepEqual(checked.filter(a=>a.startsWith('Tools')).sort(),['Tools510','Tools58','Tools59']);
  assert(!checked.includes('Material59')&&!checked.includes('Missing59')&&!checked.includes('Bridge59'));
  assert.equal(await select.locator('option').count(),3);
  await page.locator('.update-check-issues select').selectOption(JSON.stringify(['Bridge59b','5.9']));
  await check();
  assert.equal(await page.locator('.update-card').count(),2);
  await page.locator('output').filter({hasText:/^2$/}).waitFor();
  await page.screenshot({path:path.join(env.outputDirectory,'plugin-updates.png')});
  await button('plugins').click();
  const tile=page.getByRole('button',{name:'Tools',exact:true});
  await tile.locator('.plugin-upgrade').waitFor();
  await tile.click({button:'right'});
  await page.getByRole('menuitem',{name:'Скачать для UE 5.9'}).click();
  assert.equal(await page.getByRole('combobox',{name:'Версия Unreal Engine для материала'}).inputValue(),JSON.stringify(['Tools59','5.9']));
  await button('Закрыть загрузку').click();
  await button('plugins').click();
  await page.evaluate(()=>window.fail='5.9');
  await card.getByRole('button',{name:'Скачать для UE 5.9'}).click();
  await card.getByText('Fixture error').waitFor();
  const branch=v=>select.selectOption('plugin:Tools:'+v);
  await branch('5.10');
  assert.equal(await card.getByText('Fixture error').count(),0);
  await card.getByText('UE 5.10 не установлен. Плагин можно скачать в Vault.').waitFor();
  await branch('5.9');
  await card.getByRole('button',{name:'Повторить'}).click();
  await card.locator('.update-status').filter({hasText:'В очереди'}).waitFor();
  await branch('5.8');
  await card.getByRole('button',{name:'Обновить',exact:true}).click();
  await page.waitForFunction(()=>window.queue.items.length===2);
  assert.deepEqual(await page.evaluate(()=>window.queue.items.map(q=>[q.updateId,q.artifactId,q.selectedEngine])),[
    ['Tools-old','Tools59','5.9'],['Tools-old','Tools58','5.8']
  ]);
  await page.evaluate(()=>window.complete('Tools59'));
  await branch('5.9');
  await card.getByRole('button',{name:'Установить в UE 5.9'}).waitFor();
  await button('plugins').click();
  await tile.click({button:'right'});
  await page.getByRole('menuitem',{name:'Установить в UE 5.9'}).click();
  assert.equal(await page.getByRole('combobox',{name:'Движок для плагина'}).inputValue(),'X:/UE59');
  await button('Закрыть установку').click();
  await button('plugins').click();
  await check();
  await card.getByRole('button',{name:'Установить в UE 5.9'}).click();
  const destination=page.getByRole('combobox',{name:'Движок для плагина'});
  assert.equal(await destination.inputValue(),'X:/UE59');
  assert.equal(await destination.locator('option').count(),2);
  await button('Закрыть установку').click();
  await page.evaluate(()=>window.changeEngines([...window.engines,{version:'5.9',path:'X:/Second59'}]));
  await card.getByRole('button',{name:'Установить в UE 5.9'}).click();
  assert.equal(await destination.inputValue(),'');
  assert.equal(await destination.locator('option').count(),3);
  assert(await button('Далее').isDisabled());
  await destination.selectOption('X:/Second59');
  await button('Далее').click();
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='vault_install').length),0);
  await button('Установить плагин').click();
  await page.getByRole('dialog').waitFor({state:'hidden'});
  await page.waitForFunction(()=>!document.querySelector('.update-options option[value="plugin:Tools:5.9"]'));
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>['vault_install_preview','vault_install'].includes(c.name)).map(c=>[c.args.id,c.args.project])),
    [['new59','X:/Second59'],['new59','X:/Second59']]);
  await page.evaluate(()=>window.complete('Tools58'));
  await branch('5.8');
  await card.getByRole('button',{name:'Обновить установленный плагин…'}).click();
  assert.deepEqual(await page.evaluate(()=>window.project),['Tools-old','new58']);
  assert.equal(await card.count(),1);
  assert.deepEqual(errors,[]);
  console.log('PASS one card per plugin, exact Windows build, installed branch first, 5.10 > 5.9, ambiguous builds, plugin shortcut, branch-specific errors, two queued branches, isolated install with preview and two paths, same-branch update.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
