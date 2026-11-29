const fs=require('fs'),assert=require('assert');
const {build}=require('./test-env.cjs').esbuild;
const {chromium}=require('./test-env.cjs').playwright;
const {root,outputDirectory}=require('./test-env.cjs');
(async()=>{
const mock=`export class Channel{};export async function invoke(name,args){window.calls.push({name,args});if(name==='engine_pending')return [];if(name==='engine_catalog'){const data=[{appName:'UE_5.8',version:'5.8',build:args.cachedOnly?'5.8.2-1':'5.8.3-2',installed:[{path:'X:/Fixture/UE_5.8',version:'5.8.1',build:'5.8.1-0',updateAvailable:true}]}];if(args.cachedOnly)return data;return new Promise(resolve=>window.finishCatalogue=()=>resolve(data));}if(name==='engine_delete_preview')return {path:args.path,version:'5.8.1'};if(name==='engine_delete')return 'Движок удалён.';}`;
const b=await build({stdin:{contents:`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {EnginesView} from './src/EnginesView';window.calls=[];function Test(){const [active,setActive]=useState(true);return <div style={{height:'100vh',display:'grid',gridTemplateRows:'90px minmax(0,1fr) 60px'}}><header className="workspace-topbar"><button onClick={()=>setActive(!active)}>Навигация</button></header><main className="main workspace-main"><header><button>Проверить</button></header><div hidden={!active}><EnginesView active={active} engines={[{path:'X:/Fixture/UE_5.8',version:'5.8'}]} onRefresh={async()=>{}} onProgress={()=>{}}/></div></main><footer className="workspace-footer"><button onClick={()=>setActive(false)}>Загрузки</button><button onClick={()=>setActive(false)}>Настройки</button></footer></div>}createRoot(document.getElementById('root')).render(<Test/>);`,resolveDir:root,loader:'tsx'},bundle:true,write:false,loader:{'.svg':'dataurl'},plugins:[{name:'mock',setup(b){b.onResolve({filter:/^@tauri-apps\/api\/core$/},()=>({path:'mock',namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:mock,loader:'js'}));}}]});
const browser=await chromium.launch(require('./test-env.cjs').browserLaunchOptions);try{const page=await browser.newPage({locale:"ru-RU",viewport:{width:1280,height:800}});const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.setContent('<html><head><meta charset="UTF-8"><style>'+fs.readFileSync(root+'/src/styles.css','utf8')+'</style></head><body><div id="root"></div></body></html>');await page.addScriptTag({content:b.outputFiles[0].text});await page.getByRole('button',{name:'Доступные',exact:true}).click();await page.getByRole('button',{name:'Установить Unreal Engine 5.8.2',exact:true}).waitFor();await page.waitForFunction(()=>!!window.finishCatalogue);await page.evaluate(()=>window.finishCatalogue());await page.getByRole('button',{name:'Установить Unreal Engine 5.8.3',exact:true}).waitFor();const before=await page.evaluate(()=>window.calls.filter(c=>c.name==='engine_catalog').length);await page.getByRole('button',{name:'Навигация',exact:true}).click();await page.getByRole('button',{name:'Навигация',exact:true}).click();assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='engine_catalog').length),before);await page.getByRole('button',{name:'Установленные',exact:true}).click();
const cardDelete = page.locator('.card.engine').getByRole('button',{name:'Удалить навсегда',exact:true});
const dialog = page.getByRole('alertdialog',{name:'Удаление движка',exact:true});
await cardDelete.click();
await dialog.getByRole('button',{name:'Удалить навсегда',exact:true}).waitFor();
assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='engine_delete').length),0);
await dialog.getByRole('button',{name:'Отмена',exact:true}).click();
assert.equal(await dialog.count(),0);
await cardDelete.click();
await dialog.getByRole('button',{name:'Удалить навсегда',exact:true}).click();
await dialog.getByText('Движок удалён.',{exact:true}).waitFor();
const deletion=await page.evaluate(()=>window.calls.filter(c=>c.name==='engine_delete'));
assert.equal(deletion.length,1);
const {onProgress,...identity}=deletion[0].args;
assert(onProgress);
assert.deepEqual(identity,{path:'X:/Fixture/UE_5.8',expectedVersion:'5.8.1'});
const reread=await page.evaluate(()=>window.calls.filter(c=>c.name==='engine_catalog').at(-1));
assert.equal(reread.args.cachedOnly,true);
assert.deepEqual(errors,[]);
console.log('PASS cached catalogue renders before network, refresh replaces it, navigation reuses it and confirmed removal rereads it');
}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});

