const assert = require('node:assert/strict');
const fs = require('node:fs');
const { root, outputDirectory, esbuild, playwright, browserLaunchOptions } = require('./test-env.cjs');

const mock = `
 export async function invoke(name, args) {
  const state=window.fixture;
  state.calls.push({name,args});
  if(name==='project_association_get') return {enabled:false,windowsChoiceRequired:false};
  if(name==='project_association_set') return {enabled:args.enabled,windowsChoiceRequired:args.enabled};
  if(name==='explorer_menu_get'){
   if(state.getError) throw state.getError;
   if(state.legacy) return undefined;
   return {...state.menu};
  }
  if(name==='explorer_menu_set'){
   if(state.pause) await new Promise(resolve=>window.finish=resolve);
   if(state.setError) throw state.setError;
   state.menu={...state.menu,enabled:args.enabled,installed:true,requiresAdmin:false};
   return {...state.menu};
  }
 }
`;
const entry = `
 import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {ProjectAssociationSettings} from './src/ProjectAssociationSettings';
 import {setLanguagePreference,useLanguage} from './src/i18n';
 function App(){
  useLanguage();
  return <div className="settings"><ProjectAssociationSettings/></div>;
 }
 window.changeLocale=setLanguagePreference;
 createRoot(document.getElementById('root')).render(<React.StrictMode><App/></React.StrictMode>);
`;

(async () => {
 const bundle = await esbuild.build({
  stdin: {contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,
  plugins:[{name:'mock-tauri',setup(build){
   build.onResolve({filter:/^@tauri-apps\/api\/core$/},()=>({path:'mock',namespace:'mock'}));
   build.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:mock,loader:'js'}));
  }}],
 });
 const browser = await playwright.chromium.launch(browserLaunchOptions);
 try {
  const page = await browser.newPage({locale:'ru-RU',viewport:{width:760,height:900}});
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(5000);
  const label='Команды в основном меню Windows 11';
  const menu=page.getByRole('checkbox',{name:label,exact:true});
  const association=page.getByRole('checkbox',{name:'Открывать .uproject сразу в Unreal Editor',exact:true});
  const details=page.locator('#explorer-menu-details');
  const css=fs.readFileSync(root+'/src/styles.css','utf8');
  async function render(options={}) {
   await page.reload();
   await page.setContent('<!doctype html><style>'+css+'html,body,#root{height:auto;overflow:auto}</style><div id="root"></div>');
   await page.evaluate(data=>window.fixture=data,{
    calls:[],menu:{supported:true,installed:false,enabled:false,requiresAdmin:true,...options.menu},
    legacy:options.legacy,getError:options.getError,
   });
   await page.addScriptTag({content:bundle.outputFiles[0].text});
   await page.locator('input[type="checkbox"]:enabled').first().waitFor();
  }
  const saves=()=>page.evaluate(()=>window.fixture.calls.filter(c=>c.name.endsWith('_set')));
  await render();
  await menu.waitFor();
  assert.equal(await menu.isChecked(),false);
  assert.deepEqual(await saves(),[]);
  assert.match(await details.innerText(),/неподписанный тестовый компонент.*для всех пользователей/);
  assert.match(await details.innerText(),/Windows запросит разрешение администратора/);
  assert.match(await details.innerText(),/только для вашей учётной записи Windows/);
  await page.screenshot({path:outputDirectory+'/explorer-menu-first-use.png',fullPage:true});

  for(const lang of ['en','de','it','es','fr','zh','ja','ko']) {
   await page.evaluate(code=>window.changeLocale(code),lang);
   const title=JSON.parse(fs.readFileSync(root+'/src/locales/'+lang+'.json','utf8'))[label];
   await page.getByRole('checkbox',{name:title,exact:true}).waitFor();
   assert.doesNotMatch(await page.locator('.eyebrow').innerText(),/[А-Яа-яЁё]/);
   assert.doesNotMatch(await details.innerText(),/[А-Яа-яЁё]/);
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),lang+' width');
  }
  await page.evaluate(()=>window.changeLocale('ru'));
  await page.evaluate(()=>{window.fixture.pause=true;window.fixture.setError='MENU_CANCELLED';});
  await menu.click();
  await page.getByText('Сохраняем…',{exact:true}).waitFor();
  assert(await menu.isDisabled());
  assert(!(await menu.isChecked()));
  assert(await association.isEnabled());
  assert.deepEqual(await saves(),[{name:'explorer_menu_set',args:{enabled:true}}]);
  await page.evaluate(()=>window.finish());
  await page.getByRole('status').filter({hasText:'Установка отменена.'}).waitFor();
  assert(!(await menu.isChecked()));
  assert(await menu.isEnabled());
  assert.equal(await page.getByRole('alert').count(),0);
  await page.evaluate(()=>{window.fixture.pause=false;window.fixture.setError=null;});
  await menu.check();
  assert(!(await association.isChecked()));
  assert.doesNotMatch(await details.innerText(),/неподписанный|администратора/);
  assert.equal(await page.getByText('Установка отменена.').count(),0);
  await association.check();
  await page.getByText(/Windows уже выбрала/).waitFor();
  assert(await menu.isChecked());
  await menu.uncheck();
  assert(await association.isChecked());
  assert.doesNotMatch(await details.innerText(),/неподписанный|администратора/);
  assert.deepEqual(await saves(),[
   {name:'explorer_menu_set',args:{enabled:true}},
   {name:'explorer_menu_set',args:{enabled:true}},
   {name:'project_association_set',args:{enabled:true}},
   {name:'explorer_menu_set',args:{enabled:false}},
  ]);

  await render({menu:{requiresAdmin:false}});
  await menu.waitFor();
  assert.doesNotMatch(await details.innerText(),/неподписанный|администратора/);
  assert.match(await details.innerText(),/Скачивать компонент отдельно не нужно/);
  await render({getError:'MENU_STATUS_ERROR'});
  await page.getByText(/Не удалось проверить состояние/).waitFor();
  await page.evaluate(()=>window.fixture.getError=null);
  await page.getByRole('button',{name:'Повторить проверку'}).click();
  await menu.waitFor();
  for(const [error,text] of [
   ['MENU_UNSUPPORTED',/не поддерживает/],['MENU_BUSY',/уже настраивается/],
   ['MENU_INSTALL_FAILED',/Не удалось установить/],['MENU_CONFLICT',/другая версия компонента/],
   ['MENU_REGISTRY_ERROR',/реестре Windows/],
  ]){
   await page.evaluate(code=>{window.fixture.setError=code;},error);
   await menu.click();
   await page.getByRole('alert').filter({hasText:text}).waitFor();
   assert(!(await menu.isChecked()));
   assert(await menu.isEnabled());
  }
  await render({menu:{enabled:true,installed:true,requiresAdmin:false}});
  assert(await menu.isChecked());
  await page.evaluate(()=>window.fixture.setError='MENU_REGISTRY_ERROR');
  await menu.click();
  await page.getByRole('alert').filter({hasText:/реестре Windows/}).waitFor();
  assert(await menu.isChecked());
  for(const options of [{menu:{supported:false}},{legacy:true},{getError:'MENU_UNSUPPORTED'}]){
   await render(options);
   await association.check();
   await page.getByText(/Windows уже выбрала/).waitFor();
   assert.equal(await menu.count(),0);
   assert.equal(await page.getByRole('alert').count(),0);
   assert.deepEqual(await saves(),[{name:'project_association_set',args:{enabled:true}}]);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS mocked Explorer menu: 9 languages, first-use disclosure, signed package, UAC cancellation, busy, enable/disable, independent association, errors, retry, restoration, unsupported and legacy hosts');
 } finally {
  await browser.close();
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
