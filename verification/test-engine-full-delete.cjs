// Exercise the real delete dialog with synthetic IPC only. No files are deleted.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {root,outputDirectory,esbuild,playwright,browserLaunchOptions}=require('./test-env.cjs');
const mock=`
  export class Channel {}
  export async function invoke(name,args){
    if(name==='set_ui_language')return;
    window.calls.push({name,args});
    if(name==='engine_pending'||name==='engine_resume_tasks')return [];
    if(name==='engine_catalog'){
      const data=[{appName:'UE_5.8',version:'5.8',channel:'stable',build:args.cachedOnly?'5.8.2-1':'5.8.3-2',
        installed:[{path:'X:/Fixture/UE_5.8',version:'5.8.1',build:'5.8.1-0',updateAvailable:true}]}];
      if(args.cachedOnly)return data;
      return new Promise(resolve=>window.finishCatalogue=()=>resolve(data));
    }
    if(name==='engine_delete_preview')return {path:args.path,version:'5.8.1'};
    if(name==='engine_delete'){
      window.deleteChannel=args.onProgress;
      return new Promise((resolve,reject)=>{
        window.finishDelete=()=>resolve('Движок удалён.');
        window.failDelete=reject;
      });
    }
    throw new Error('Unexpected native command '+name);
  }
`;
(async()=>{
  const bundle=await esbuild.build({stdin:{contents:`
    import React,{useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {EnginesView} from './src/EnginesView';
    import {setLanguagePreference,useLanguage} from './src/i18n';
    window.calls=[];window.refreshes=0;window.setLanguage=setLanguagePreference;
    function Test(){
      const [active,setActive]=useState(true);
      useLanguage();
      return <div style={{height:'100vh',display:'grid',gridTemplateRows:'90px minmax(0,1fr) 60px'}}>
        <header className="workspace-topbar"><button onClick={()=>setActive(!active)}>Навигация</button></header>
        <main className="main workspace-main"><header><button>Проверить</button></header>
          <div hidden={!active}><EnginesView active={active} engines={[{path:'X:/Fixture/UE_5.8',version:'5.8'}]}
              onRefresh={async()=>{window.refreshes++;}} onProgress={()=>{}}/></div>
        </main><footer className="workspace-footer"/>
      </div>;
    }
    createRoot(document.getElementById('root')).render(<React.StrictMode><Test/></React.StrictMode>);
  `,resolveDir:root,loader:'tsx'},bundle:true,write:false,loader:{'.svg':'dataurl'},plugins:[{name:'mock',setup(b){
    b.onResolve({filter:/^@tauri-apps\/api\/core$/},()=>({path:'mock',namespace:'mock'}));
    b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:mock,loader:'js'}));
  }}]});
  const browser=await playwright.chromium.launch(browserLaunchOptions);
  try{
    const page=await browser.newPage({locale:'ru-RU',viewport:{width:1280,height:800}});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(8000);
    await page.setContent('<html><head><meta charset="UTF-8"><style>'+fs.readFileSync(root+'/src/styles.css','utf8')+'</style></head><body><div id="root"></div></body></html>');
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    const button=(name,parent=page)=>parent.getByRole('button',{name,exact:true});
    const calls=name=>page.evaluate(n=>window.calls.filter(c=>c.name===n).length,name);
    const countDeletes=()=>calls('engine_delete');
    const dialog=page.getByRole('alertdialog'),status=dialog.getByRole('status'),alert=dialog.getByRole('alert');
    const card=page.locator('.card.engine');
    const confirm=button('Удалить навсегда',dialog),cancel=button('Отмена',dialog),retry=button('Удалить оставшееся',dialog);
    const openDelete=async()=>{await button('Удалить навсегда',card).click();await confirm.waitFor();};
    const double=control=>control.evaluate(el=>{el.click();el.click();});
    const fail=message=>page.evaluate(msg=>window.failDelete(msg),message);
    const report=progress=>page.evaluate(p=>window.deleteChannel.onmessage(p),progress);
    const snapshot=name=>page.screenshot({path:outputDirectory+'/'+name+'.png',animations:'disabled'});
    await button('Доступные').click();
    await button('Установить Unreal Engine 5.8.2').waitFor();
    await page.waitForFunction(()=>!!window.finishCatalogue);
    await page.evaluate(()=>window.finishCatalogue());
    await button('Установить Unreal Engine 5.8.3').waitFor();
    const before=await calls('engine_catalog');
    await button('Навигация').click();await button('Навигация').click();
    assert.equal(await calls('engine_catalog'),before);
    await button('Установленные').click();
    await openDelete();
    assert.equal(await countDeletes(),0);
    assert(await cancel.evaluate(el=>document.activeElement===el));
    assert.equal(await button('В корзину').count(),0);
    assert.match(await dialog.innerText(),/только для чтения.*навсегда без корзины/);
    await cancel.click();await openDelete();await page.keyboard.press('Escape');
    assert.equal(await dialog.count(),0);assert.equal(await countDeletes(),0);
    await openDelete();await snapshot('engine-confirm-delete-ui');
    await double(confirm);await page.waitForFunction(()=>!!window.finishDelete);
    assert.equal(await countDeletes(),1);
    assert(await cancel.isDisabled());await page.keyboard.press('Escape');assert.equal(await dialog.count(),1);

    const phase='Удаляем файлы движка';
    for(const n of [0,7,42]){
      await report({phase,done:n,total:0,percent:0,filesDone:n,filesTotal:0,processedBytes:n*1048576,totalBytes:0});
      await status.getByText('Удалено объектов: '+n).waitFor();
      assert.doesNotMatch(await status.innerText(),/%|\/\s*0|Найдено объектов/);
      assert.equal(await status.locator('progress').getAttribute('value'),null);
      assert.equal(await status.locator('progress').getAttribute('aria-valuetext'),null);
    }
    assert.match(await status.innerText(),/42 МБ/);
    await snapshot('engine-delete-progress-ui');
    const prefix='UM_DELETE_REMAINING:';
    const problems=[
      {path:'X:/Fixture/UE_5.8/locked.dll',reason:'locked',detail:'Sharing violation'},
      {path:'X:/Fixture/UE_5.8/'+('LongFolder/'.repeat(20))+'protected.txt',reason:'access',detail:'Access denied'},
      {path:'X:/Fixture/UE_5.8/other.txt',reason:'other',detail:'<img src=x> I/O error'}
    ];
    await fail(prefix+JSON.stringify({removed:42,failed:12,problems}));
    await retry.waitFor();
    assert.equal(await countDeletes(),1);assert.equal(await page.evaluate(()=>window.refreshes),0);
    const text=await alert.innerText();
    assert.match(text,/Удалено объектов: 42.*Не удалено: 12/);
    assert.match(text,/Закройте программы/);assert.match(text,/Проверьте права/);
    for(const problem of problems){assert(text.includes(problem.path));assert(text.includes(problem.detail));}
    assert.equal(await alert.locator('img').count(),0);assert(!text.includes(prefix));
    assert(await cancel.evaluate(el=>document.activeElement===el));
    await snapshot('engine-delete-partial-ui');
    await page.setViewportSize({width:640,height:420});
    for(const locale of ['en','de','it','es','fr','zh','ja','ko','ru']){
      await page.evaluate(lang=>window.setLanguage(lang),locale);
      await page.waitForFunction(lang=>document.documentElement.lang.startsWith(lang),locale);
      if(locale!=='ru')assert.doesNotMatch(await dialog.innerText(),/[А-Яа-яЁё]/,locale);
      assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1),locale+' long paths must wrap');
    }
    assert.equal(await countDeletes(),1);
    await double(retry);assert.equal(await countDeletes(),2);assert(await cancel.isDisabled());
    await fail(prefix+'{"failed":"<script>"}');
    await page.getByText('Не удалось прочитать сведения об удалении. Проверьте папку движка.').waitFor();
    assert(!(await dialog.innerText()).includes(prefix));assert.equal(await retry.count(),0);
    await confirm.click();await fail('Ошибка файловой системы');
    await page.getByText('Ошибка файловой системы',{exact:true}).waitFor();
    assert.equal(await countDeletes(),3);
    await confirm.click();
    // Older native builds may still count the total first.
    await report({phase:'Считаем файлы движка',done:0,total:0,percent:0,filesDone:7,filesTotal:0,processedBytes:0,totalBytes:0});
    await status.getByText('Найдено объектов: 7',{exact:true}).waitFor();
    assert.equal(await status.locator('progress').getAttribute('value'),null);
    await report({phase,done:2,total:10,percent:20,filesDone:2,filesTotal:10,processedBytes:1048576,totalBytes:5242880});
    await status.getByText('Объекты: 2 / 10',{exact:true}).waitFor();
    assert.equal(await status.locator('progress').getAttribute('value'),'20');
    assert((await status.innerText()).includes('Обработано: 1 МБ / 5 МБ'));
    await page.evaluate(()=>window.finishDelete());
    await page.getByText('Движок удалён.',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.refreshes),1);
    await button('Закрыть',dialog).click();
    const deletion=await page.evaluate(()=>window.calls.filter(c=>c.name==='engine_delete'));
    assert.equal(deletion.length,4);
    for(const call of deletion){
      const {onProgress,...deleteArgs}=call.args;
      assert(onProgress);assert.deepEqual(deleteArgs,{path:'X:/Fixture/UE_5.8',expectedVersion:'5.8.1'});
    }
    assert.equal(await card.evaluate(el=>el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))),false);
    await card.click({button:'right'});assert.equal(await page.getByRole('menu').count(),0);
    await card.press('Shift+F10');assert.equal(await page.getByRole('menu').count(),0);
    assert.equal(await countDeletes(),4);await snapshot('engine-full-delete-ui');
    assert.deepEqual(errors,[]);
    console.log('PASS delete confirmation, Cancel/Escape, indeterminate and counted progress, localized partial failures, explicit retry, double-click and target guards');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

