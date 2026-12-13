// Browser-only updater regression tests. Native commands and packages are
// simulated; these checks do not establish that a real update was installed.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const evidence = path.join(process.env.UM_VERIFICATION_OUTPUT_DIRECTORY || path.join(__dirname, 'current'), `app-updates-${stamp}`);
// Chromium still creates a few paths through MAX_PATH-limited Windows APIs.
// Keep browser internals short even when the evidence runner nests reports.
fs.mkdirSync(path.join(__dirname, 'current'), { recursive: true });
const temporary = fs.mkdtempSync(path.join(__dirname, 'current', 'upt-'));
process.env.UM_VERIFICATION_OUTPUT_DIRECTORY = evidence;
process.env.TEMP = temporary;
process.env.TMP = temporary;
const { root, esbuild, playwright, browserLaunchOptions } = require('./test-env.cjs');
const translations = JSON.parse(fs.readFileSync(path.join(root, 'src/locales/app-updates.json'), 'utf8'));
const localeOverrides = JSON.parse(fs.readFileSync(path.join(root, 'src/locales/overrides.json'), 'utf8'));
const checkedAt = 1792396800;
const release = { version: '0.2.0-beta.99', notes: 'Fictional regression release.\nNo package is installed.', url: 'https://github.com/MerryGrim/UnrealManager/releases/tag/v0.2.0-beta.99', size: 8000000, staged: false };
const bilingualNotes = [
  '## Русский', '', '- Стабильная версия **UE 5.9** появилась в основных релизах.',
  '- При запуске можно посмотреть изменения и обновиться.', '',
  '## English', '', '- Find the **UE 5.9** release under Stable.',
  '- Review changes and update at startup.',
].join('\r\n');
const baseSettings = { enabled: true, channel: 'beta', configured: true, currentVersion: JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version, mode: 'portable', supported: true };
const core = `
export class Channel { constructor(callback){this.onmessage=callback;} }
export async function invoke(command,args={}) {
 window.nativeCalls.push({command,args});
 const f=window.fixture;
 if(command==='set_ui_language')return;
 if(command==='settings_read')return {};
 if(command==='settings_write')return;
 if(command==='app_update_settings_get'){if(f.settingsError)throw Error(f.settingsError);return {...f.settings};}
 if(command==='app_update_settings_set'){if(f.saveError)throw Error(f.saveError);f.settings.enabled=args.enabled;f.settings.channel=args.channel;return;}
 if(command==='app_update_check'){
   if(f.checkError)throw Error(f.checkError);
   if(!args.manual&&!f.settings.enabled)return {status:'disabled',release:null,checkedAt:0,cached:false};
   if(!args.manual&&f.holdFirstCheck){
     f.holdFirstCheck=false;
     return new Promise(resolve=>{window.finishBackgroundCheck=()=>resolve(f.result);});
   }
   return args.manual?(f.manualResult||f.result):f.result;
 }
 if(command==='app_update_download'){
   if(f.downloadError)throw Error(f.downloadError);
   window.downloadProgress=args.onProgress;
   args.onProgress.onmessage({phase:'downloading',received:4000000,total:8000000,percent:50});
   return new Promise(resolve=>{window.completeDownload=()=>resolve({...f.result.release,staged:true});});
 }
 if(command==='app_update_apply'){if(f.applyError)throw Error(f.applyError);window.appliedVersion=args.version;return;}
 if(command==='app_update_clean_downloads'){
   if(f.cleanError)throw Error(f.cleanError);
   const result=f.cleanup||{removedBytes:9000000,staged:false,error:null};
   if(f.result?.release)f.result.release={...f.result.release,staged:result.staged};
   return result;
 }
 throw Error('Unexpected updater UI command: '+command);
}`;
// A single full-App case covers the navigation boundary; updater state and
// apply/download failure cases below retain their focused component harness.
const appCore = core.replace(" throw Error('Unexpected updater UI command: '+command);", `
 if(command==='app_update_ui_ready')return false;
 if(command==='vault_queue_get')return {revision:0,paused:true,activeId:null,items:[],error:null};
 if(command==='epic_status')return {signedIn:false,displayName:''};
 if(['scan_engines','scan_projects','engine_catalog','engine_pending','engine_resume_tasks','vault_list','vault_resume_tasks'].includes(command))return [];
 if(command==='vault_epic_status')return {directory:'X:/Fixture/Epic/VaultCache',items:[],warnings:[]};
 if(command==='fab_cached_library')return {items:[],cachedAt:1,stale:false};
 if(command==='fab_library')return {items:[],scope:'synthetic-settings-test'};
 if(command==='close_behavior_get')return 'ask';
 if(command==='graphics_settings_get')return {hardwareAcceleration:false,activeHardwareAcceleration:false};
 if(command==='download_limit_get')return 8*1048576;
 if(command==='vault_storage_get')return {vaultPath:'X:/Fixture/Vault',keepEngineBackup:false};
 if(command==='storage_info')return {dataPath:'X:/Fixture/Data',settingsPath:'X:/Fixture/Data/Settings',cachePath:'X:/Fixture/Data/Cache',cacheBytes:1048576};
 if(command==='project_association_get')return {enabled:false,windowsChoiceRequired:false};
 if(command==='explorer_menu_get')return {supported:true,enabled:false,installed:false,requiresAdmin:true};
 window.unexpectedSettingsCalls.push(command);throw Error('Unexpected full-App settings command: '+command);`);

async function main() {
  const built = await esbuild.build({
    stdin: { contents: `import React,{useState} from 'react';import{createRoot}from'react-dom/client';import{AppUpdateSettings,AppUpdateNotice,useAppUpdates}from'./src/AppUpdateSettings';import{setLanguagePreference,useLanguage}from'./src/i18n';window.chooseLanguage=setLanguagePreference;setLanguagePreference('en');function Harness(){useLanguage();const updates=useAppUpdates();const[open,setOpen]=useState(!window.fixture.startClosed);return <><button id="show-settings" onClick={()=>setOpen(true)}>Show settings</button>{open?<><button id="hide-settings" onClick={()=>setOpen(false)}>Hide settings</button><AppUpdateSettings updates={updates}/></>:<AppUpdateNotice updates={updates} onOpen={()=>setOpen(true)}/>}</>;}createRoot(document.getElementById('root')).render(<React.StrictMode><Harness/></React.StrictMode>);`, resolveDir: root, loader: 'tsx' },
    bundle: true, write: false,
    plugins: [{ name: 'mock-update-native', setup(build) {
      build.onResolve({ filter: /^@tauri-apps\/api\/core$/ }, args => ({ path: args.path, namespace: 'update-mock' }));
      build.onLoad({ filter: /.*/, namespace: 'update-mock' }, () => ({ contents: core, loader: 'js' }));
    } }],
  });
  const browser = await playwright.chromium.launch(browserLaunchOptions);
  const report = { mockedNative: true, realInstallVerified: false, checks: [], errors: [], externalRequests: [] };
  const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  async function fixturePage(overrides = {}) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    await context.route('**/*', route => {
      if (route.request().url() === 'http://um-update.invalid/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><meta charset="utf-8"><style>${css}html,body,#root{overflow:auto;height:auto}#root{padding:24px}.app-update-settings{padding:24px;background:var(--panel);max-width:900px;border:1px solid var(--border)}</style></head><body><div id="root"></div></body></html>` });
      report.externalRequests.push(route.request().url());
      return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', error => report.errors.push(error.message));
    await page.goto('http://um-update.invalid/');
    await mountFixture(page, overrides);
    if (!overrides.startClosed) {
      await page.locator('#app-update-settings').waitFor();
      await page.waitForFunction(() => !document.querySelector('.app-update-state').textContent.includes('Loading update settings'));
    }
    return { page, context };
  }
  async function mountFixture(page, overrides = {}) {
    await page.evaluate(value => { window.fixture = value; window.nativeCalls = []; }, { settings: { ...baseSettings }, result: { status: 'available', release: { ...release }, checkedAt, cached: false }, ...overrides });
    await page.addScriptTag({ content: built.outputFiles[0].text });
  }

  const check = (name, details = {}) => report.checks.push({ name, passed: true, ...details });
  try {
    {
      const app = await esbuild.build({
        stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import App from'./src/App';import{setLanguagePreference}from'./src/i18n';window.chooseLanguage=setLanguagePreference;setLanguagePreference('ru');createRoot(document.getElementById('root')).render(<React.StrictMode><App/></React.StrictMode>);`, resolveDir: root, loader: 'tsx' },
        bundle: true, write: false, loader: { '.svg': 'dataurl' },
        plugins: [{ name: 'mock-settings-native', setup(build) {
          build.onResolve({ filter: /^@tauri-apps\/api\/(core|event)$/ }, args => ({ path: args.path, namespace: 'settings-mock' }));
          build.onLoad({ filter: /.*/, namespace: 'settings-mock' }, args => ({ contents: args.path.endsWith('/event') ? 'export async function listen(){return ()=>{};}' : appCore, loader: 'js' }));
        } }],
      });
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU', reducedMotion: 'reduce' });
      await context.route('**/*', route => {
        if (route.request().url() === 'http://um-settings.invalid/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><div id="root"></div></body></html>` });
        report.externalRequests.push(route.request().url()); return route.abort();
      });
      const page = await context.newPage(); page.on('pageerror', error => report.errors.push(error.message));
      await page.goto('http://um-settings.invalid/');
      await page.evaluate(value => { window.nativeCalls = []; window.unexpectedSettingsCalls = []; window.fixture = value; }, { settings: { ...baseSettings }, result: { status: 'available', release: { ...release, notes:bilingualNotes }, checkedAt, cached: false }, holdFirstCheck:true });
      await page.addScriptTag({ content: app.outputFiles[0].text });
      const settings = page.locator('.workspace-footer').getByRole('button', { name: 'Настройки', exact: true });
      await settings.click();
      const categories = page.locator('.settings-navigation[role=tablist]');
      const category = name => categories.getByRole('tab', { name, exact: true });
      const selected = name => category(name).getAttribute('aria-selected');
      const callCount = command => page.evaluate(name => window.nativeCalls.filter(call => call.command === name).length, command);
      assert.deepEqual(await categories.getByRole('tab').allTextContents(), ['Интерфейс', 'Загрузки', 'Хранилище', 'Проекты', 'Обновления приложения']);
      assert.equal(await categories.getAttribute('aria-label'), 'Разделы настроек');
      assert.equal(await selected('Интерфейс'), 'true');
      await page.getByRole('heading', { name: 'Графика интерфейса', exact: true }).waitFor();
      for (const command of ['download_limit_get', 'vault_storage_get', 'storage_info', 'project_association_get', 'explorer_menu_get']) assert.equal(await callCount(command), 0, `${command} stays lazy`);
      await page.screenshot({ path: path.join(evidence, 'settings-interface-desktop.png') });
      await category('Загрузки').click();
      const limit = page.getByLabel('Ограничение скорости скачивания', { exact: true });
      await limit.fill('17.5');
      await category('Хранилище').click();
      const folder = page.getByLabel('Папка хранилища', { exact: true });
      await folder.fill('X:/Fixture/Unsaved Vault');
      await category('Проекты').click();
      await page.getByRole('heading', { name: 'Открытие проектов из Проводника', exact: true }).waitFor();
      const loaded = [await callCount('download_limit_get'), await callCount('vault_storage_get')];
      await category('Загрузки').click(); assert.equal(await limit.inputValue(), '17.5');
      await category('Хранилище').click(); assert.equal(await folder.inputValue(), 'X:/Fixture/Unsaved Vault');
      assert.deepEqual([await callCount('download_limit_get'), await callCount('vault_storage_get')], loaded, 'Visited category inputs stay mounted');
      assert.equal(await callCount('download_limit_set'), 0); assert.equal(await callCount('vault_storage_set'), 0);
      check('Five settings categories mount lazily and retain unsaved limit/folder between categories');
      await page.getByRole('button', { name: 'Unreal Manager — Главная', exact: true }).click();
      await settings.click(); assert.equal(await selected('Хранилище'), 'true');
      await page.getByRole('button', { name: 'Unreal Manager — Главная', exact: true }).click();
      await page.evaluate(() => window.finishBackgroundCheck());
      const updateNotice=page.getByRole('dialog',{name:'Доступно обновление Unreal Manager'});
      await updateNotice.waitFor();
      const box=await updateNotice.boundingBox();
      const {width,height}=page.viewportSize();
      assert(Math.abs(box.x+box.width/2-width/2)<2 && Math.abs(box.y+box.height/2-height/2)<2,'The update dialog is centered');
      assert.match(await updateNotice.textContent(),/Стабильная версия UE 5.9/);
      assert.doesNotMatch(await updateNotice.textContent(),/Find the|##|\*\*/);
      assert.equal(await updateNotice.locator('.app-update-notes strong').textContent(),'UE 5.9');
      assert.equal(await callCount('app_update_download'),0);
      assert.deepEqual(await page.evaluate(() => window.nativeCalls.find(call => call.command === 'app_update_check').args), { manual:false, startup:true });
      await page.screenshot({path:path.join(evidence,'update-notice-desktop.png')});
      await updateNotice.getByRole('button', { name: 'Обновить', exact: true }).click();
      assert.equal(await selected('Обновления приложения'), 'true');
      await page.getByRole('heading', { name: 'Обновления Unreal Manager', exact: true }).waitFor();
      await page.waitForFunction(() => document.activeElement?.id === 'settings-panel-appupdates');
      await page.waitForFunction(() => document.querySelector('.app-update-progress progress')?.value === 50);
      assert.equal(await callCount('app_update_download'), 1);
      await page.evaluate(() => window.completeDownload());
      await page.getByRole('button',{name:'Установить и перезапустить',exact:true}).waitFor();
      assert.equal(await callCount('app_update_apply'), 0);
      const cleanupGap = await page.locator('.app-update-settings > .app-update-actions').evaluate(actions =>
        actions.nextElementSibling.getBoundingClientRect().top - actions.getBoundingClientRect().bottom);
      assert(cleanupGap >= 16, 'Leave room between update actions and the cleanup separator');
      check('Space before the downloaded packages section', { cleanupGap });
      assert.equal(await callCount('app_update_settings_get'), 1); assert.equal(await callCount('app_update_check'), 1);
      check('Localized startup notes and one-click download with progress and explicit install');
      await page.screenshot({ path: path.join(evidence, 'settings-categories-desktop.png') });
      await page.setViewportSize({ width: 900, height: 600 });
      await category('Интерфейс').focus(); await page.keyboard.press('End');
      assert.equal(await selected('Обновления приложения'), 'true'); assert.equal(await category('Обновления приложения').evaluate(node => node === document.activeElement), true);
      await page.keyboard.press('Home'); assert.equal(await selected('Интерфейс'), 'true');
      await page.keyboard.press('ArrowDown'); assert.equal(await selected('Загрузки'), 'true');
      await page.keyboard.press('ArrowLeft'); assert.equal(await selected('Интерфейс'), 'true');
      await page.keyboard.press('Tab'); assert.equal(await page.getByRole('tabpanel').evaluate(node => node.contains(document.activeElement)), true);
      for (const name of ['Интерфейс', 'Загрузки', 'Хранилище', 'Проекты', 'Обновления приложения']) {
        await category(name).click();
        assert.equal(await page.getByRole('tabpanel').count(), 1, 'Only the selected settings panel is accessible');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth || [...document.querySelectorAll('.settings-navigation,.settings-panel:not([hidden])')].some(node => node.scrollWidth > node.clientWidth + 1)), false, `${name} fits minimum window width`);
      }
      await page.screenshot({ path: path.join(evidence, 'settings-updates-small.png') });
      await category('Интерфейс').click(); await page.screenshot({ path: path.join(evidence, 'settings-categories-small.png') });
      for (const locale of ['ru', 'en', 'de', 'it', 'es', 'fr', 'zh', 'ja', 'ko']) {
        const dictionary = locale === 'ru' ? null : { ...JSON.parse(fs.readFileSync(path.join(root, `src/locales/${locale}.json`), 'utf8')), ...localeOverrides[locale] };
        const copy = key => dictionary ? dictionary[key] : key;
        await page.evaluate(value => window.chooseLanguage(value), locale);
        assert.deepEqual(await categories.getByRole('tab').allTextContents(), ['Интерфейс', 'Загрузки', 'Хранилище', 'Проекты', 'Обновления приложения'].map(copy));
        assert.equal(await categories.getAttribute('aria-label'), copy('Разделы настроек'));
        assert.equal(await categories.evaluate(node => node.scrollWidth > node.clientWidth + 1), false, `${locale} settings navigation fits minimum width`);
      }
      await page.evaluate(() => window.chooseLanguage('ru'));
      check('All nine settings category labels and accessible group names translate at minimum width');
      assert.equal(await callCount('app_update_check'), 1);
      assert.deepEqual(await page.evaluate(() => window.unexpectedSettingsCalls), []);
      check('Settings tabs support keyboard focus/activation and fit the minimum 900×600 window');
      await context.close();
    }
    if (process.argv.includes('--navigation-only')) {
      assert.deepEqual(report.errors, []);
      assert.deepEqual(report.externalRequests, []);
      report.passed = true;
      fs.writeFileSync(path.join(evidence, 'ui-report.json'), JSON.stringify(report, null, 2));
      console.log(`PASS ${report.checks.length} settings navigation checks; evidence ${evidence}`);
      return;
    }
    {
      const {page, context} = await fixturePage({startClosed: true, holdFirstCheck: true});
      await page.waitForFunction(() => typeof window.finishBackgroundCheck === 'function');
      await page.evaluate(() => {
        window.appFocused = false;
        document.hasFocus = () => window.appFocused;
        const blockingDialog = document.createElement('div');
        blockingDialog.id = 'blocking-dialog';
        blockingDialog.setAttribute('role','dialog');
        blockingDialog.textContent = 'Engine installation fixture';
        document.body.append(blockingDialog);
        window.finishBackgroundCheck();
      });
      const notice = page.getByRole('dialog', {name:'Unreal Manager update available'});
      assert.equal(await notice.count(), 0);
      await page.evaluate(() => {
        window.appFocused = true;
        window.dispatchEvent(new Event('focus'));
      });
      assert.equal(await notice.count(), 0, 'An open engine wizard takes precedence');
      await page.locator('#show-settings').focus();
      await page.evaluate(async () => {
        window.appFocused = false;
        document.querySelector('#blocking-dialog').remove();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      assert.equal(await notice.count(), 0, 'A background window does not announce the update yet');
      await page.evaluate(() => {
        window.appFocused = true;
        window.dispatchEvent(new Event('focus'));
      });
      await notice.waitFor();
      assert.equal(await notice.getByRole('button', {name:'Later',exact:true}).evaluate(node => node === document.activeElement), true);
      await page.keyboard.press('Escape');
      await notice.waitFor({state:'hidden'});
      assert.equal(await page.locator('#show-settings').evaluate(node => node === document.activeElement), true);
      await page.evaluate(version => localStorage.setItem('unreal-manager.dismissed-app-update-notices.v1', JSON.stringify([version])), release.version);
      await page.reload();
      await mountFixture(page, {startClosed:true});
      await notice.waitFor();
      assert.equal(await page.evaluate(() => window.nativeCalls.filter(call => call.command === 'app_update_check' && call.args.startup).length), 1);
      await notice.getByRole('button',{name:'Later',exact:true}).click();
      await page.locator('#show-settings').click();
      await page.locator('#hide-settings').click();
      assert.equal(await notice.count(),0,'Later dismisses this version in the current session');
      await page.locator('#show-settings').click();
      await page.getByRole('button', {name:'Check for updates',exact:true}).click();
      await page.getByRole('button', {name:'Download update',exact:true}).waitFor();
      await page.locator('#hide-settings').click();
      assert.equal(await notice.count(), 0, 'Manual checks show results in settings only');
      check('Open dialog or hidden window defers the notice. Escape restores focus. Restart checks again, including old saved dismissals.');
      await context.close();
    }
    {
      const notes = bilingualNotes + '\n- <img src="https://invalid.example">\n' + '- Long notes '.repeat(220);
      const {page,context} = await fixturePage({startClosed:true, result:{status:'available',release:{...release,notes,staged:true},checkedAt,cached:false}});
      await page.setViewportSize({width:900,height:600});
      const notice = page.getByRole('dialog',{name:'Unreal Manager update available'});
      await notice.waitFor();
      const changes = notice.getByRole('region',{name:'Release changes'});
      assert.match(await changes.textContent(), /Find the UE 5.9 release/);
      assert.doesNotMatch(await changes.textContent(), /Стабильная версия|##|\*\*/);
      assert.equal(await changes.locator('img').count(),0);
      assert(await changes.evaluate(node => node.scrollHeight > node.clientHeight && node.scrollWidth <= node.clientWidth));
      const install = notice.getByRole('button',{name:'Install and restart',exact:true});
      const buttonBox = await install.boundingBox();
      assert(buttonBox.y + buttonBox.height <= 600);
      await install.click();
      const confirm = page.getByRole('dialog',{name:'Update Unreal Manager?'});
      await confirm.waitFor();
      assert.equal(await page.evaluate(() => window.nativeCalls.filter(call => ['app_update_download','app_update_apply'].includes(call.command)).length),0);
      assert.equal(await page.evaluate(() => document.activeElement?.textContent),'Cancel');
      await page.keyboard.press('Escape');
      await page.locator('#hide-settings').click();
      assert.equal(await notice.count(),0);
      check('Long notes scroll safely. A staged package opens restart confirmation without downloading or applying.');
      await context.close();
    }
    {
      const {page, context} = await fixturePage({startClosed:true,downloadError:'Synthetic download failure'});
      const notice = page.getByRole('dialog',{name:'Unreal Manager update available'});
      await notice.getByRole('button',{name:'Update',exact:true}).click();
      await page.getByRole('alert').waitFor();
      await page.evaluate(() => { window.fixture.downloadError = ''; });
      await page.getByRole('button',{name:'Download update',exact:true}).click();
      await page.waitForFunction(() => typeof window.completeDownload === 'function');
      await page.evaluate(() => window.completeDownload());
      await page.getByRole('button',{name:'Install and restart',exact:true}).waitFor();
      await page.locator('#hide-settings').click();
      assert.equal(await notice.count(),0);
      check('Failed download from update notice can be retried in settings');
      await context.close();
    }
    {
      const {page,context} = await fixturePage({settings:{...baseSettings,enabled:false}});
      await page.getByText('Automatic checking is disabled.', {exact:true}).waitFor();
      assert.equal(await page.evaluate(() => window.nativeCalls.filter(call => call.command === 'app_update_check').length),0);
      check('Opting out disables startup checks');
      await context.close();
    }
    {
      const current = {status:'current', release:null, checkedAt, cached:false};
      const manual = {status:'available', release:{...release}, checkedAt, cached:false};
      const {page, context} = await fixturePage({result:current, manualResult:manual});
      await page.getByRole('button',{name:'Check for updates',exact:true}).click();
      await page.getByRole('button',{name:'Download update',exact:true}).waitFor();
      await page.locator('#hide-settings').click();
      assert.equal(await page.getByRole('dialog',{name:'Unreal Manager update available'}).count(),0);
      assert.equal(await page.evaluate(() => window.nativeCalls.filter(call => call.command === 'app_update_check' && call.args.manual === true).length),1);
      check('A manually discovered release is actionable in settings and does not show a centered notice');
      await context.close();
    }
    {
      const now = Math.floor(Date.now() / 1000);
      const {page, context} = await fixturePage({
        startClosed:true,
        result:{status:'deferred',release:null,checkedAt:0,cached:false,nextCheckAt:now+6*60*60},
      });
      await page.waitForFunction(() => window.nativeCalls.some(call => call.command === 'app_update_check'));
      await page.evaluate(result => {
        const clock = Date.now.bind(Date);
        window.clockOffset = 60_000;
        Date.now = () => clock() + window.clockOffset;
        window.fixture.result = result;
        window.dispatchEvent(new Event('focus'));
      }, {status:'available',release:{...release,version:'0.9.99'},checkedAt:now,cached:false});
      assert.equal(await page.evaluate(() => window.nativeCalls.filter(call => call.command === 'app_update_check').length),1,'Focus before the deadline does not check again');
      await page.evaluate(() => {
        window.clockOffset = 7 * 60 * 60_000;
        window.dispatchEvent(new Event('focus'));
      });
      const notice = page.getByRole('dialog',{name:'Unreal Manager update available'});
      await notice.getByText('0.9.99',{exact:true}).waitFor();
      assert.equal(await page.evaluate(() => window.nativeCalls.filter(call => call.command === 'app_update_check' && call.args.manual === false).length),2);
      assert.equal(await page.evaluate(() => window.nativeCalls.filter(call => call.command === 'app_update_check' && call.args.startup).length),1);
      await notice.getByRole('button',{name:'Later',exact:true}).click();
      check('A long-running app checks again only after the next native deadline and shows a newer release');
      await context.close();
    }
    {
      const { page, context } = await fixturePage();
      assert.equal(await page.evaluate(() => window.nativeCalls.filter(call => call.command === 'app_update_settings_get').length), 1);
      assert.equal(await page.evaluate(() => window.nativeCalls.filter(call => call.command === 'app_update_check' && call.args.manual === false).length), 1);
      await page.getByRole('button', { name: 'Check for updates', exact: true }).click();
      assert.equal(await page.evaluate(() => window.nativeCalls.filter(call => call.command === 'app_update_check' && call.args.manual === true).length), 1);
      check('StrictMode startup checks once; manual check bypass is explicit');
      for (const locale of ['ru', 'en', 'de', 'it', 'es', 'fr', 'zh', 'ja', 'ko']) {
        await page.evaluate(value => window.chooseLanguage(value), locale);
        const copy = key => locale === 'ru' ? key : translations[locale][key];
        await page.getByRole('heading', { name: copy('Обновления Unreal Manager'), exact: true }).waitFor();
        assert.equal(await page.locator('#app-update-channel option[value=stable]').textContent(), copy('Стабильные версии'));
        assert.equal(await page.getByRole('button', { name: copy('Скачать обновление'), exact: true }).count(), 1);
        assert.equal(await page.getByRole('button', { name: copy('Очистить скачанные пакеты'), exact: true }).count(), 1);
        assert.equal(await page.locator('#app-updates-enabled').isChecked(), true);
        check('Localized updater controls', { locale });
      }
      await page.evaluate(() => window.chooseLanguage('ru'));
      await page.screenshot({ path: path.join(evidence, 'updates-ru.png') });
      await page.evaluate(() => window.chooseLanguage('en'));
      await page.locator('#app-update-channel').selectOption('stable');
      await page.waitForFunction(() => window.fixture.settings.channel === 'stable');
      assert.equal(await page.getByRole('button', { name: 'Download update', exact: true }).count(), 0);
      await page.locator('#app-updates-enabled').uncheck();
      await page.waitForFunction(() => window.fixture.settings.enabled === false);
      assert.equal(await page.locator('.app-update-notice').count(), 0);
      assert.equal(await page.evaluate(() => window.nativeCalls.filter(call => call.command === 'app_update_check').length), 2);
      check('Channel and automatic preference save without another background check');
      await context.close();
    }
    {
      const { page, context } = await fixturePage();
      await page.getByRole('button', { name: 'Download update', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.app-update-progress progress')?.value === 50);
      assert.equal(await page.getByRole('button', { name: 'Clear downloaded packages' }).isDisabled(), true);
      assert.equal(await page.locator('#app-update-channel').isDisabled(), true);
      await page.evaluate(() => window.downloadProgress.onmessage({ phase: 'verifying', received: 8000000, total: 8000000, percent: 100 }));
      await page.getByRole('progressbar', { name: 'Verifying update package…' }).waitFor();
      await page.evaluate(() => window.completeDownload());
      const install = page.getByRole('button', { name: 'Install and restart', exact: true });
      await install.waitFor();
      assert.equal(await page.getByText('The package is verified and ready to install.', { exact: true }).count(), 1);
      assert.equal(await page.evaluate(() => window.nativeCalls.filter(call => call.command === 'app_update_apply').length), 0);
      await install.click();
      const dialog = page.getByRole('dialog', { name: 'Update Unreal Manager?' });
      await dialog.waitFor();
      assert.match(await dialog.textContent(), /safely stopped and saved/);
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Cancel');
      await page.keyboard.press('Escape');
      assert.equal(await dialog.count(), 0);
      await install.click();
      await dialog.getByRole('button', { name: 'Install and restart', exact: true }).click();
      await page.waitForFunction(() => window.appliedVersion === '0.2.0-beta.99');
      assert.equal(await dialog.getByRole('button', { name: 'Install and restart', exact: true }).isDisabled(), true);
      assert.equal(await page.locator('.app-update-settings').getByRole('button', { name: 'Clear downloaded packages' }).isDisabled(), true);
      assert.equal(await page.evaluate(() => window.nativeCalls.some(call => call.command === 'app_update_clean_downloads')), false);
      const downloadCalls = await page.evaluate(() => window.nativeCalls.filter(call => call.command === 'app_update_download').map(call => Object.keys(call.args).sort()));
      assert.deepEqual(downloadCalls, [['onProgress', 'version']]);
      check('Download progress, staged verification and explicit apply confirmation');
      await context.close();
    }
    {
      const { page, context } = await fixturePage({ result: { status: 'available', release: { ...release, staged: true }, checkedAt, cached: true } });
      const clear = page.getByRole('button', { name: 'Clear downloaded packages' });
      await page.evaluate(() => { window.fixture.cleanError = 'Synthetic update in progress'; });
      await clear.click();
      await page.getByRole('alert').waitFor();
      assert.equal(await page.getByRole('button', { name: 'Install and restart', exact: true }).isEnabled(), true);
      await page.evaluate(() => {
        window.fixture.cleanError = '';
        window.fixture.cleanup = { removedBytes: 4000000, staged: true, error: 'Synthetic locked package' };
      });
      await clear.click();
      await page.getByText(/Space freed.*4 MB/).waitFor();
      assert.match(await page.getByRole('alert').textContent(), /Synthetic locked package/);
      assert.equal(await page.getByRole('button', { name: 'Install and restart', exact: true }).isEnabled(), true);
      await page.evaluate(() => { window.fixture.cleanError = ''; });
      await page.evaluate(() => { delete window.fixture.cleanup; });
      await clear.click();
      await page.getByText(/Space freed.*9 MB/).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Install and restart', exact: true }).count(), 0);
      assert.equal(await page.getByRole('button', { name: 'Download update', exact: true }).isEnabled(), true);
      assert.equal(await page.evaluate(() => window.nativeCalls.filter(call => call.command === 'app_update_check').length), 1);
      check('Staged package can be discarded and downloaded again offline; failed cleanup keeps installation available');
      await context.close();
    }
    {
      const { page, context } = await fixturePage({ result: { status: 'current', release: null, checkedAt, cached: true } });
      const clear = page.getByRole('button', { name: 'Clear downloaded packages' });
      await clear.click();
      await page.getByText(/Space freed.*9 MB/).waitFor();
      await page.evaluate(() => { window.fixture.cleanup = { removedBytes: 0, staged: false, error: null }; });
      await clear.click();
      await page.getByText('There are no packages to clear.', { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => window.nativeCalls.filter(call => call.command === 'app_update_clean_downloads').every(call => call.args.version === null)), true);
      check('Previous packages can be cleared after installation with no available update, and repeated cleanup is harmless');
      await context.close();
    }
    {
      const { page, context } = await fixturePage({ applyError: 'Synthetic helper failure', result: { status: 'available', release: { ...release, staged: true }, checkedAt, cached: true } });
      await page.getByRole('button', { name: 'Install and restart', exact: true }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: 'Install and restart', exact: true }).click();
      await dialog.getByRole('alert').waitFor();
      assert.equal(await dialog.getByRole('button', { name: 'Install and restart', exact: true }).isEnabled(), true);
      await page.keyboard.press('Escape');
      check('Apply failure remains recoverable and does not report success');
      await context.close();
    }
    {
      const { page, context } = await fixturePage({ downloadError: 'Synthetic invalid signature' });
      await page.getByRole('button', { name: 'Download update', exact: true }).click();
      await page.getByRole('alert').waitFor();
      assert.equal(await page.getByRole('button', { name: 'Install and restart', exact: true }).count(), 0);
      assert.equal(await page.getByRole('button', { name: 'Download update', exact: true }).isEnabled(), true);
      check('Unverified download failure cannot enable installation');
      await context.close();
    }
    {
      const { page, context } = await fixturePage({ settings: { ...baseSettings, supported: false } });
      assert.equal(await page.getByRole('button', { name: 'Check for updates', exact: true }).isDisabled(), true);
      assert.equal(await page.locator('#app-updates-enabled').isDisabled(), true);
      assert.equal(await page.getByText('Updates are unavailable for this build.', { exact: true }).count(), 1);
      assert.equal(await page.locator('.app-update-notice').count(), 0);
      assert.equal(await page.evaluate(() => window.nativeCalls.filter(call => call.command === 'app_update_check').length), 0);
      check('Development or unsupported builds cannot update or start a network check');
      await context.close();
    }
    {
      const { page, context } = await fixturePage({ settingsError: 'Synthetic settings read failure' });
      await page.getByRole('alert').waitFor();
      await page.evaluate(() => { window.fixture.settingsError = ''; });
      await page.getByRole('button', { name: 'Check for updates', exact: true }).click();
      await page.getByRole('button', { name: 'Download update', exact: true }).waitFor();
      assert.equal(await page.getByRole('alert').count(), 0);
      check('Failed initial settings read can be retried manually');
      await context.close();
    }
    {
      const { page, context } = await fixturePage({ checkError: 'Synthetic offline response' });
      await page.getByRole('alert').waitFor();
      assert.equal(await page.locator('#app-update-channel').isEnabled(), true);
      await page.evaluate(() => { window.fixture.checkError = ''; window.fixture.saveError = 'Synthetic write failure'; });
      await page.locator('#app-update-channel').selectOption('stable');
      await page.getByText('Could not save update settings.', { exact: true }).waitFor();
      assert.equal(await page.locator('#app-update-channel').inputValue(), 'beta');
      await page.evaluate(() => { window.fixture.saveError = ''; });
      await page.getByRole('button', { name: 'Check for updates', exact: true }).click();
      await page.getByRole('button', { name: 'Download update', exact: true }).waitFor();
      assert.equal(await page.getByRole('alert').count(), 0);
      check('Offline checks and settings write errors remain recoverable');
      await context.close();
    }
    {
      const { page, context } = await fixturePage({ settings: { ...baseSettings, lastApplyError: 'Synthetic rollback: original executable restored.' }, checkError: 'Synthetic offline response after rollback' });
      const failure = page.getByRole('alert');
      await failure.getByText('The previous update did not complete.', { exact: true }).waitFor();
      assert.match(await failure.textContent(), /original executable restored/);
      assert.equal(await page.getByText('Could not check for updates.', { exact: true }).count(), 0);
      await page.evaluate(() => { window.fixture.checkError = ''; });
      await page.getByRole('button', { name: 'Check for updates', exact: true }).click();
      await page.getByRole('button', { name: 'Download update', exact: true }).waitFor();
      assert.equal(await page.getByRole('alert').count(), 0);
      check('Previous apply failure survives restart, takes priority and clears on manual retry');
      await context.close();
    }
    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.externalRequests, []);
    report.passed = true;
    fs.writeFileSync(path.join(evidence, 'ui-report.json'), JSON.stringify(report, null, 2));
    console.log(`PASS ${report.checks.length} updater renderer checks; evidence ${evidence}`);
  } catch (error) {
    report.passed = false;
    report.failure = error.stack;
    fs.writeFileSync(path.join(evidence, 'ui-report.json'), JSON.stringify(report, null, 2));
    throw error;
  } finally {
    await browser.close();
  }
}
main().finally(() => {
  const parent = path.resolve(__dirname, 'current');
  if (path.dirname(temporary) !== parent || !path.basename(temporary).startsWith('upt-')) throw Error('Unexpected owned temporary path');
  fs.rmSync(temporary, { recursive: true, force: true });
}).catch(error => { console.error(error); process.exitCode = 1; });
