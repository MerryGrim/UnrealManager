// Actual React views with mocked native IPC. No Epic session, network auth,
// native app, cached payload, download or filesystem task is accessed.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {Script}=require('node:vm');
const current=path.resolve(__dirname,'current'),id=new Date().toISOString().replace(/[:.]/g,'-')+'-'+crypto.randomUUID().slice(0,8);
const evidence=path.join(current,'epic-auth-required-'+id);
fs.mkdirSync(evidence,{recursive:true});
const tempRoot=fs.realpathSync(os.tmpdir());
const temporary=fs.mkdtempSync(path.join(tempRoot,'um-epic-ui-'));
process.env.UM_VERIFICATION_OUTPUT_DIRECTORY=evidence;
process.env.TEMP=process.env.TMP=process.env.TMPDIR=temporary;
const {root,esbuild,playwright,browserLaunchOptions}=require('./test-env.cjs');
const tag='UM_EPIC_AUTH_REQUIRED',message='Не удалось восстановить вход Epic. Проверьте сеть или войдите заново',login='Войти в Epic';
const signInTitle='Вход в Epic Games';
const embeddedLogin='Войти через Epic Games',reloadLogin='Перезагрузить окно Epic',cancelLogin='Отменить вход';
const syntheticCode='syntheticFixtureCode12345';
const throttle='UM_EPIC_THROTTLED:2', throttleMessage='Epic временно ограничила частоту запросов. Повторите попытку позже.';
const throttleCountdown='До следующей попытки в Unreal Manager осталось {seconds} с.';
const pkg={id:'a'.repeat(40),assetId:'synthetic-owned-asset',artifactId:'fixture-artifact',selectedEngine:'5.8',title:'Fictional saved download',kind:'Asset',engines:['5.8'],bytes:100,downloadBytes:100,files:2,path:'X:/Fixture/Vault/'+('a'.repeat(40))};
const task={id:pkg.id,assetId:pkg.assetId,title:pkg.title,kind:pkg.kind,selectedEngine:'5.8',path:pkg.path,phase:'На паузе',done:50,total:100,filesDone:1,filesTotal:2,intent:{mode:'vault',project:'',projectName:'',engineVersion:'5.8'}};
const version=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version;
const core=`export class Channel{constructor(callback){this.onmessage=callback;}}
export async function invoke(name,args={}){
 window.calls.push({name,id:args.id});const f=window.fixture;
 if(name==='settings_write'||name==='set_ui_language'||name==='vault_discard')return;
 if(name==='epic_status'){if(f.mode==='app')throw f.error;return {signedIn:true,displayName:'DemoUser'};}
 if(name==='epic_begin_login'){
  window.rememberChoices.push(args.remember);
  if(f.embeddedThrottleOnce&&window.calls.filter(c=>c.name===name).length===1)throw ${JSON.stringify(throttle)};
  if(f.embedded!=='pending')return {signedIn:true,displayName:'DemoUser'};
  return new Promise((resolve,reject)=>{
   window.resolveEmbedded=()=>resolve({signedIn:true,displayName:'DemoUser'});
   window.cancelEmbedded=()=>reject('Вход отменён');
  });
 }
 if(name==='epic_cancel_login'){
  if(f.embedded!=='pending')throw Error('Unexpected cancellation');
  window.cancelEmbedded();
  return;
 }
 if(name==='epic_reload_login'){
  if(f.embedded!=='pending')throw Error('Unexpected embedded reload');
  if(f.reloadThrottle)throw ${JSON.stringify(throttle)};
  return;
 }
 if(name==='app_update_settings_get')return {enabled:false,channel:'stable',configured:false,currentVersion:${JSON.stringify(version)},mode:'portable',supported:true};
 if(['scan_engines','scan_projects','engine_catalog','engine_pending','engine_resume_tasks','vault_list'].includes(name))return [];
 if(name==='vault_epic_status')return {directory:'X:/Fixture/Epic/VaultCache',items:[],warnings:[]};
 if(name==='vault_storage_get')return {vaultPath:'X:/Fixture/Vault',keepEngineBackup:false};
 if(name==='vault_queue_get')return {revision:1,paused:true,activeId:null,items:[],error:null,completed:null};
 if(name==='vault_resume_tasks')return JSON.parse(JSON.stringify(f.tasks||[]));
 if(name==='fab_cached_library')return f.mode==='fab'?null:{items:[],cachedAt:1,stale:false};
 if(name==='fab_library')throw f.error;
 if(name==='vault_resume_prepare'){if(!window.authorized)throw f.error;return f.pkg;}
 if(name==='vault_download'){args.onProgress.onmessage({phase:'Загружаем и проверяем файлы',done:50,total:100,filesDone:1,filesTotal:2,networkBytes:25,bytesPerSecond:10,paused:false,canPause:true});return new Promise(()=>{});}
 window.unexpected.push(name);throw Error('Unexpected mocked IPC '+name);
}`;
const entry=`import React from 'react';import{createRoot}from'react-dom/client';import App from'./src/App';import{EpicAuthError,isEpicAuthRequired,useEpicAuthLogin,EPIC_LOGIN_EVENT}from'./src/EpicAuthError';import{FabLibrary}from'./src/EpicLibrary';import{useVault}from'./src/Vault';import{VaultQueue}from'./src/VaultQueue';import{setLanguagePreference,useLanguage}from'./src/i18n';
window.chooseLanguage=setLanguagePreference;window.classify=(value)=>isEpicAuthRequired(value);window.classifyError=()=>isEpicAuthRequired(new Error('UM_EPIC_AUTH_REQUIRED'));setLanguagePreference('ru');
function Bridge(){useLanguage();useEpicAuthLogin(()=>{window.loginCalls++;window.authorized=true;});return null;}
function Simple(){useLanguage();const[error,setError]=React.useState(window.fixture.error);window.changeError=setError;return <><Bridge/><EpicAuthError error={error}/></>;}
function Fab(){return <><Bridge/><FabLibrary account={{signedIn:true,displayName:'DemoUser'}} onLogin={()=>{window.legacyLoginCalls++;}} onDownload={()=>{}} downloadBusy={false} downloadProgress={null} refreshSignal={0} downloaded={[]} onVaultChanged={async()=>{}}/></>;}
function Vault(){const vault=useVault([],async()=>{},[]);return <><Bridge/>{vault.view}{vault.dialog}</>;}
function Queue(){return <><Bridge/><VaultQueue queue={window.fixture.queue} busy={false} resumeBusy={false} error={window.fixture.error} onPaused={()=>window.queueActions.push('paused')} onReorder={()=>window.queueActions.push('reorder')} onRemove={()=>window.queueActions.push('remove')} onRetry={()=>window.queueActions.push('retry')} onResume={()=>window.queueActions.push('resume')}/></>;}
const node=window.fixture.mode==='fab'?<Fab/>:window.fixture.mode==='vault'?<Vault/>:window.fixture.mode==='queue'?<Queue/>:window.fixture.mode==='app'?<App/>:<Simple/>;
const tree=createRoot(document.getElementById('root'));window.unmount=()=>tree.unmount();tree.render(<React.StrictMode>{node}</React.StrictMode>);`;
const report={schema:1,mockedNative:true,realExpiredEpicSessionVerified:false,checks:[],errors:[],externalRequests:[]};
const check=(name,details={})=>report.checks.push({name,passed:true,...details});
function verifyEpicResultScript() {
 const file=path.join(root,'src-tauri','src','epic_login_result.js');
 const callback='https://localhost/um-login/fixture-nonce';
 const epicOrigin='https://www.epicgames.com',resultPath='/id/api/redirect';
 const approvedQuery='?clientId=34a02cf8f4414e29b15921876da36f9a';
 const source=fs.readFileSync(file,'utf8').replaceAll('__CALLBACK__',JSON.stringify(callback));
 const scripts=new Map([true,false].map(allowCode=>[
  allowCode,new Script(source.replaceAll('__ALLOW_CODE__',String(allowCode)),{filename:file})
 ]));

 function run(pageText,origin=epicOrigin,pathname=resultPath,allowCode=true,search=approvedQuery) {
  let text=pageText;
  const calls=[];
  const body={
   get innerText(){return text;},
   set textContent(value){text=value;}
  };
  const context={document:{body},location:{origin,pathname,search,replace:url=>calls.push(url)},URLSearchParams};
  context.window=context;
  const script=scripts.get(allowCode);
  script.runInNewContext(context);
  script.runInNewContext(context);
  return {text,calls};
 }

 const incomplete=['','<html>Temporary error</html>','{','null','{}','{"authorizationCode":null}'];
 for(const value of ['',17,'too-short','invalid-code!with-symbols','a'.repeat(513)]) {
  incomplete.push(JSON.stringify({authorizationCode:value}));
 }
 for(const pageText of incomplete) assert.deepEqual(run(pageText),{text:pageText,calls:[]});
 check('Empty, missing, malformed and invalid authorization responses leave Epic’s own page intact without a callback');

 const valid=JSON.stringify({authorizationCode:syntheticCode});
 for(const [origin,pathname] of [[epicOrigin,'/id/login'],['https://evil.invalid',resultPath],['http://www.epicgames.com',resultPath]]) {
  assert.deepEqual(run(valid,origin,pathname),{text:valid,calls:[]});
 }
 assert.deepEqual(run(valid,epicOrigin,resultPath,false),{text:valid,calls:[]});
 for(const query of ['','?clientId=unrelated-app']) {
  assert.deepEqual(run(valid,epicOrigin,resultPath,true,query),{text:valid,calls:[]});
 }
 check('A code from any other origin, page, app client or capture mode stays on Epic’s page');

 assert.deepEqual(run(valid),{
  text:'Завершаем вход в Unreal Manager…',
  calls:[callback+'?code='+syntheticCode]
 });
 check('A valid code sends exactly one nonce-scoped callback even if the script evaluates again');

 const throttleResponse={errorCode:'errors.com.epicgames.common.throttled',message:'Fixture rate-limit message',metadata:{},correlationId:'fixture-correlation'};
 const limited=JSON.stringify({...throttleResponse,authorizationCode:syntheticCode});
 assert.deepEqual(run(limited,epicOrigin,'/id/login',false,'').calls,[callback+'?error=throttled']);
 assert.deepEqual(run(limited).calls,[callback+'?error=throttled']);
 for(const [origin,pathname] of [[epicOrigin,'/other'],['https://www.epicgames.com.evil.invalid','/id/login'],['http://www.epicgames.com','/id/login']]) {
  assert.deepEqual(run(limited,origin,pathname,false,''),{text:limited,calls:[]});
 }
 const generic=JSON.stringify({...throttleResponse,errorCode:throttleResponse.errorCode+'.unrelated'});
 assert.deepEqual(run(generic,epicOrigin,'/id/login',false,''),{text:generic,calls:[]});
 check('A trusted Epic identity page sends one nonce-scoped throttle callback without response text, correlation ID or code');
}
async function main(){
 verifyEpicResultScript();
 const built=await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,define:{'process.env.NODE_ENV':'"development"'},loader:{'.svg':'dataurl'},plugins:[{name:'mock-epic-auth',setup(build){build.onResolve({filter:/^@tauri-apps\/api\/(core|event)$/},a=>({path:a.path,namespace:'auth-mock'}));build.onLoad({filter:/.*/,namespace:'auth-mock'},a=>({contents:a.path.endsWith('/event')?'export async function listen(){return ()=>{};}':core,loader:'js'}));}}]});
 const browser=await playwright.chromium.launch(browserLaunchOptions),css=fs.readFileSync(path.join(root,'src/styles.css'),'utf8');
 const flush=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 async function open(fixture){const context=await browser.newContext({viewport:{width:1280,height:800},locale:'ru-RU',reducedMotion:'reduce'});await context.route('**/*',route=>{if(route.request().url()==='http://um-auth.invalid/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><meta charset="utf-8"><style>'+css+'</style></head><body><div id="root"></div></body></html>'});report.externalRequests.push(route.request().url());return route.abort();});const page=await context.newPage();page.on('pageerror',e=>report.errors.push(e.message));await page.goto('http://um-auth.invalid/');await page.evaluate(f=>{window.fixture=f;window.calls=[];window.unexpected=[];window.loginCalls=0;window.legacyLoginCalls=0;window.authorized=false;window.queueActions=[];window.loginEvents=[];window.rememberChoices=[];window.addEventListener('um-epic-login',event=>window.loginEvents.push({type:event.type,hasDetail:'detail'in event}));},fixture);await page.addScriptTag({content:built.outputFiles[0].text});await flush(page);return {page,context};}
 const count=(page,name)=>page.evaluate(name=>window.calls.filter(c=>c.name===name).length,name);
 async function close(context,page){assert.deepEqual(await page.evaluate(()=>window.unexpected),[]);await context.close();}
 async function signInDialog(page) {
  await page.locator('.account-notice').getByRole('button',{name:login,exact:true}).click();
  const dialog=page.getByRole('dialog',{name:signInTitle,exact:true});
  await dialog.waitFor();
  return dialog;
 }
 try{
  {const{page,context}=await open({mode:'simple',error:tag});assert.equal(await page.evaluate(()=>window.classifyError()),true);assert.equal(await page.evaluate(t=>window.classify(t),tag),true);for(const value of ['HTTP 403 Forbidden','HTTP 401 Unauthorized',tag+' suffix','prefix '+tag,tag+'\n','{"error":"'+tag+'"}'])assert.equal(await page.evaluate(v=>window.classify(v),value),false);check('Only the exact native tag or Error message classifies as an Epic authentication requirement');
   assert.equal(await page.evaluate(()=>window.loginCalls),0);assert.deepEqual(await page.evaluate(()=>window.loginEvents),[]);assert.equal(await count(page,'epic_begin_login'),0);assert(!(await page.getByRole('alert').innerText()).includes(tag));check('Rendering an auth error translates it without raw tag, event or native sign-in');
   await page.getByRole('button',{name:login,exact:true}).click();assert.equal(await page.evaluate(()=>window.loginCalls),1);assert.deepEqual(await page.evaluate(()=>window.loginEvents),[{type:'um-epic-login',hasDetail:false}]);assert.equal(await count(page,'epic_begin_login'),0);check('One explicit click emits one payload-free event and one active StrictMode listener callback');
   for(const locale of ['ru','en','de','it','es','fr','zh','ja','ko']){const dict=locale==='ru'?{}:{...JSON.parse(fs.readFileSync(path.join(root,'src/locales/'+locale+'.json'),'utf8')),...JSON.parse(fs.readFileSync(path.join(root,'src/locales/overrides.json'),'utf8'))[locale]};await page.evaluate(l=>window.chooseLanguage(l),locale);await page.getByRole('button',{name:dict[login]||login,exact:true}).waitFor();assert((await page.getByRole('alert').innerText()).includes(dict[message]||message));}check('Authentication recovery message and action translate in all nine languages');
   await page.evaluate(()=>window.unmount());await page.evaluate(()=>window.dispatchEvent(new Event('um-epic-login')));assert.equal(await page.evaluate(()=>window.loginCalls),1);check('Unmount removes the login event listener');await close(context,page);}
  {const{page,context}=await open({mode:'simple',error:'HTTP 403 Forbidden'});assert.equal(await page.getByRole('button').count(),0);assert.deepEqual(await page.evaluate(()=>window.loginEvents),[]);await page.evaluate(t=>window.changeError(t+' suffix'),tag);await flush(page);assert.equal(await page.getByRole('button').count(),0);check('Generic CDN 403 and forged tag substrings do not offer sign-in');await close(context,page);}
  {
   const {page,context}=await open({mode:'simple',error:throttle});
   for(const locale of ['ru','en','de','it','es','fr','zh','ja','ko']) {
    const dict=locale==='ru'?{}:JSON.parse(fs.readFileSync(path.join(root,'src/locales/'+locale+'.json'),'utf8'));
    if(locale!=='ru') {
     assert(dict[throttleMessage]);
     assert(dict[throttleCountdown]?.includes('{seconds}'));
    }
    await page.evaluate(locale=>window.chooseLanguage(locale),locale);
    await page.getByText(dict[throttleMessage]||throttleMessage,{exact:true}).waitFor();
   }
   assert.equal(await page.getByRole('button').count(),0);
   assert.equal(await count(page,'epic_begin_login'),0);
   check('An Epic request cooldown has a localized message in every supported language and never prompts sign-in in a library error');
   await close(context,page);
  }
  for(const error of [tag,'CDN HTTP 403 Forbidden']){const{page,context}=await open({mode:'fab',error});await page.getByRole('alert').waitFor();assert((await count(page,'fab_library'))>0);if(error===tag){assert(!(await page.getByRole('alert').innerText()).includes(tag));await page.getByRole('button',{name:login,exact:true}).click();assert.equal(await page.evaluate(()=>window.loginCalls),1);check('Actual Fab library authentication failure offers explicit shared login');}else{assert.equal(await page.getByRole('button',{name:login,exact:true}).count(),0);check('Actual Fab library CDN 403 remains a generic error');}assert.equal(await count(page,'epic_begin_login'),0);await close(context,page);}
  {const fixture={mode:'vault',error:tag,pkg,tasks:[task]};const{page,context}=await open(fixture);const resume=page.getByRole('button',{name:'Продолжить загрузку',exact:true});await resume.waitFor();await resume.click();await page.getByRole('button',{name:login,exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>window.fixture.tasks),[task]);assert.equal(await count(page,'vault_resume_prepare'),1);for(const name of ['vault_resume_forget','vault_cancel','vault_download'])assert.equal(await count(page,name),0);assert.equal(await page.getByText('50%',{exact:true}).count(),1);check('Actual saved Vault resume auth failure preserves the same task/progress and never forgets, cancels or retries');await page.getByRole('button',{name:login,exact:true}).click();await flush(page);assert.equal(await count(page,'vault_resume_prepare'),1);assert.equal(await count(page,'vault_download'),0);await resume.click();await page.waitForFunction(()=>window.calls.some(c=>c.name==='vault_download'));assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>c.name==='vault_resume_prepare').map(c=>c.id)),[pkg.id,pkg.id]);assert.equal(await count(page,'vault_download'),1);check('Login alone does not resume; a second explicit Continue reuses the exact saved package');await close(context,page);}
  for(const status of ['interrupted','needsAction']){const items=[{id:'11111111-1111-4111-8111-111111111111',assetId:pkg.assetId,artifactId:'fixture',selectedEngine:'5.8',title:'Fictional attention row',requestedVaultPath:'X:/Fixture/Vault',status,packageId:pkg.id,error:tag,progress:null},{id:'22222222-2222-4222-8222-222222222222',assetId:'second-fictional-asset',artifactId:'fixture2',selectedEngine:'5.8',title:'Fictional waiting row',requestedVaultPath:'X:/Fixture/Vault',status:'pending',packageId:null,error:null,progress:null}];const queue={revision:7,paused:false,activeId:null,items,error:tag,completed:null};const{page,context}=await open({mode:'queue',error:tag,queue});await page.locator('[data-queue-id="'+items[0].id+'"]').getByRole('button',{name:login,exact:true}).click();assert.deepEqual(await page.evaluate(()=>window.fixture.queue),queue);assert.deepEqual(await page.evaluate(()=>window.queueActions),[]);assert.equal(await page.evaluate(()=>window.loginCalls),1);assert.equal(await page.locator('[data-queue-id]').count(),2);check('Actual queue '+status+' auth action preserves rows, revision and pending order without automatic retry/removal');await close(context,page);}
  {const{page,context}=await open({mode:'app',error:tag,tasks:[]});const recovery=page.locator('.account-notice').getByRole('button',{name:login,exact:true});await recovery.waitFor();assert(!(await page.locator('.account-notice').innerText()).includes(tag));assert.equal(await count(page,'epic_begin_login'),0);await recovery.click();await page.getByRole('dialog',{name:'Вход в Epic Games',exact:true}).waitFor();assert.equal(await count(page,'epic_begin_login'),0);check('Actual App event bridge opens existing login UI without automatically calling the native login command');await close(context,page);}
  {
   const {page,context}=await open({mode:'app',error:tag,embedded:'pending'});
   const dialog=await signInDialog(page);
   const actions=dialog.locator('.dialog-actions').getByRole('button');
   assert.deepEqual(await actions.allTextContents(),[embeddedLogin]);
   assert.equal(await dialog.locator('input:not([type="checkbox"]), form, a[href]').count(),0);
   check('Epic login offers a single embedded entry point with only the remember checkbox and no manual code field');

   await dialog.getByRole('checkbox',{name:'Запомнить вход на этом компьютере'}).uncheck();
   await dialog.getByRole('button',{name:embeddedLogin,exact:true}).click();
   await page.waitForFunction(()=>typeof window.resolveEmbedded==='function');
   assert.deepEqual(await actions.allTextContents(),['Выполняется вход…',reloadLogin,cancelLogin]);
   assert.equal(await dialog.locator('input:not([type="checkbox"]), form, a[href]').count(),0);
   await page.evaluate(()=>window.resolveEmbedded());
   await dialog.waitFor({state:'hidden'});
   await page.getByText('DemoUser',{exact:true}).waitFor();
   assert.equal(await count(page,'epic_begin_login'),1);
   assert.deepEqual(await page.evaluate(()=>window.rememberChoices),[false]);
   check('A single successful embedded sign-in attaches the account with the chosen remember preference');
   await close(context,page);
  }
  {
   const {page,context}=await open({mode:'app',error:tag,embedded:'pending'});
   const dialog=await signInDialog(page);
   const begin=dialog.getByRole('button',{name:embeddedLogin,exact:true});
   await begin.click();
   await page.waitForFunction(()=>typeof window.cancelEmbedded==='function');
   await dialog.getByRole('button',{name:reloadLogin,exact:true}).click();
   await page.waitForFunction(()=>window.calls.some(call=>call.name==='epic_reload_login'));
   await dialog.getByText('Ожидаем вход в Epic Games…',{exact:true}).waitFor();
   assert.equal(await count(page,'epic_begin_login'),1);
   assert.equal(await count(page,'epic_reload_login'),1);
   assert.equal(await count(page,'epic_cancel_login'),0);
   check('Reloading the embedded Epic window keeps the same pending attempt');

   await dialog.getByRole('button',{name:cancelLogin,exact:true}).click();
   await dialog.getByText('Вход отменён',{exact:true}).waitFor();
   assert(!(await begin.isDisabled()));
   assert.deepEqual(await page.evaluate(()=>window.calls.filter(call=>call.name.startsWith('epic_')&&call.name!=='epic_status').map(call=>call.name)),
    ['epic_begin_login','epic_reload_login','epic_cancel_login']);
   check('Cancel settles the pending embedded attempt and returns to an explicit retry');
   await close(context,page);
  }
  {
   const {page,context}=await open({mode:'app',error:tag,embeddedThrottleOnce:true});
   const dialog=await signInDialog(page);
   const begin=dialog.getByRole('button',{name:embeddedLogin,exact:true});
   await begin.click();
   await dialog.getByText(throttleMessage,{exact:true}).waitFor();
   await dialog.getByText(/^До следующей попытки в Unreal Manager осталось [12] с\.$/).waitFor();
   assert(await begin.isDisabled());
   assert.equal(await dialog.getByRole('button',{name:reloadLogin,exact:true}).count(),0);
   assert(!(await dialog.innerText()).includes('UM_EPIC_THROTTLED'));
   await dialog.getByRole('button',{name:'Закрыть вход',exact:true}).click();
   await dialog.waitFor({state:'hidden'});
   await page.evaluate(()=>window.dispatchEvent(new Event('um-epic-login')));
   await dialog.getByText(throttleMessage,{exact:true}).waitFor();
   assert(await begin.isDisabled());
   await page.waitForFunction(label=>Array.from(document.querySelectorAll('[role="dialog"] button')).some(button=>button.textContent===label&&!button.disabled),embeddedLogin);
   assert.equal(await count(page,'epic_begin_login'),1);
   await begin.click();
   await page.getByText('DemoUser',{exact:true}).waitFor();
   assert.equal(await count(page,'epic_begin_login'),2);
   check('Embedded Epic throttle keeps the deadline across dialog dismissal and clears without an automatic retry');
   await close(context,page);
  }
  {
   const {page,context}=await open({mode:'app',error:tag,embedded:'pending',reloadThrottle:true});
   const dialog=await signInDialog(page);
   await dialog.getByRole('button',{name:embeddedLogin,exact:true}).click();
   await page.waitForFunction(()=>typeof window.cancelEmbedded==='function');
   const reload=dialog.getByRole('button',{name:reloadLogin,exact:true});
   await reload.click();
   await dialog.getByText(throttleMessage,{exact:true}).waitFor();
   assert(await reload.isDisabled());
   const cancel=dialog.getByRole('button',{name:cancelLogin,exact:true});
   assert(!(await cancel.isDisabled()));
   await cancel.click();
   await dialog.getByRole('button',{name:embeddedLogin,exact:true}).waitFor();
   assert.equal(await count(page,'epic_begin_login'),1);
   assert.equal(await count(page,'epic_reload_login'),1);
   assert.equal(await count(page,'epic_cancel_login'),1);
   check('A rate-limited reload keeps cancellation available and makes no second reload or sign-in attempt');
   await close(context,page);
  }
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.externalRequests,[]);report.passed=true;
 }finally{await browser.close();}
}
main().catch(error=>{
 report.passed=false;
 report.failure=error.stack;
 process.exitCode=1;
}).finally(()=>{
 const owned=fs.realpathSync(temporary);
 assert.equal(owned,temporary);
 assert.equal(path.dirname(owned),tempRoot);
 fs.rmSync(owned,{recursive:true,force:true});
 report.temporaryRemoved=!fs.existsSync(temporary);
 report.scope='Headless React with simulated IPC, and the production result script with synthetic responses.';
 const sources=[
  'src/EpicAuthError.tsx','src/App.tsx','src/EpicLibrary.tsx',
  'src/Vault.tsx','src/DownloadsView.tsx','src/VaultQueue.tsx',
  'src-tauri/src/epic_login_result.js'
 ];
 report.sources=sources.map(name=>({
  path:'source/'+name,
  sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(root,name))).digest('hex')
 }));
 fs.writeFileSync(path.join(evidence,'ui-report.json'),JSON.stringify(report,null,2),{flag:'wx'});
 console.log((report.passed?'PASS':'FAIL')+' '+report.checks.length+' Epic auth checks; evidence '+evidence);
 if(report.failure)console.error(report.failure);
});
