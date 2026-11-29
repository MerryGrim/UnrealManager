const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { root, outputDirectory, esbuild, playwright, browserLaunchOptions } = require('./test-env.cjs');

const fixtures = [
  { version: '5.8', available: '5.8.4', installed: '5.8.2' },
  { version: '5.7', available: '5.7.4' },
  { version: '5.6', available: '5.6.1', installed: '5.6.0' },
];
const releases = fixtures.map(({version, available, installed}) => ({
  appName: 'UE_' + version,
  version,
  build: available + '-123',
  channel: 'stable',
  installed: installed ? [{path: 'X:/Fixtures/UE_' + version, version: installed, build: installed + '-1', updateAvailable: true}] : [],
}));

// Hold each confirmed engine_install invocation open so the browser receives
// independently timed events on the exact progress channel sent for each id.
const nativeMock = `
  export class Channel {}
  export async function invoke(name, args) {
    if (name === 'engine_catalog') return window.releases;
    if (name === 'engine_pending') return [];
    if (name === 'engine_resume_tasks') return window.saved.map(task => ({...task}));
    if (name === 'engine_resume_prepare') {
      window.resumed.push(args.id);
      const saved = window.saved.find(task => task.id === args.id);
      if (!saved) throw new Error('Missing saved job ' + args.id);
      return window.plans.find(plan => plan.id === saved.id);
    }
    if (name === 'engine_discard') return;
    if (name === 'engine_prepare') {
      const release = window.releases.find(release => release.appName === args.appName);
      const plan = {
        id: 'plan-' + (window.plans.length + 1),
        appName: args.appName, path: args.path, build: release.build, update: args.update,
        verify: false, components: [], bytes: 40, downloadBytes: 40, added: 1, changed: 0,
        removed: 0, requiredBytes: 40, freeBytes: 1000, conflicts: []
      };
      window.plans.push(plan);
      return plan;
    }
    if (name === 'engine_install') {
      const plan = window.plans.find(plan => plan.id === args.id);
      if (!plan) throw new Error('Missing plan ' + args.id);
      window.saved = window.saved.filter(task => task.id !== args.id);
      return new Promise((resolve, reject) => {
        window.transfers.push({plan, channel: args.onProgress, resolve, reject});
      });
    }
    if (name === 'engine_cancel') {
      window.stops.push(args.id);
      const stopped = window.transfers.find(t => t.plan.id === args.id);
      window.saved.push({id:args.id, path:stopped.plan.path, build:stopped.plan.build, phase:'Остановка загрузки', percent:0});
      stopped.reject('Остановка загрузки');
      return;
    }
    throw new Error('Unexpected native call ' + name);
  }
`;

async function run() {
  const bundle = await esbuild.build({
    stdin: { resolveDir: root, loader: 'tsx', contents: `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {EnginesView} from './src/EnginesView';
      const engines = window.releases.flatMap(r => r.installed.map(i => ({version:r.version, path:i.path})));
      createRoot(document.getElementById('root')).render(
        <main className="workspace-main"><EnginesView engines={engines} onRefresh={async()=>{}} onProgress={value=>window.footer=value} onQueueChange={rows=>window.waiting=rows}/></main>
      );
    ` },
    bundle: true, write: false, loader: {'.svg': 'dataurl'},
    plugins: [{name: 'native-mock', setup(build) {
      build.onResolve({filter: /^@tauri-apps\/api\/core$/}, () => ({path: 'native', namespace: 'native'}));
      build.onLoad({filter: /.*/, namespace: 'native'}, () => ({loader: 'js', contents: nativeMock}));
    }}],
  });
  const browser = await playwright.chromium.launch(browserLaunchOptions);
  const checks = [];
  try {
    const page = await browser.newPage({locale: 'ru-RU', viewport: {width: 1100, height: 850}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setContent('<html lang="ru"><head><style>' + fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8') + '</style></head><body><div id="root"></div></body></html>');
    await page.evaluate(releases => {
      window.releases = releases; window.plans = []; window.transfers = [];
      window.stops = []; window.saved = []; window.resumed = [];
    }, releases);
    await page.addScriptTag({content: bundle.outputFiles[0].text});
    const button = (view, name) => view.getByRole('button', {name, exact: true});
    const dialog = page.getByRole('dialog');
    const tile = version => button(page, 'Установить Unreal Engine ' + version);
    const installedCard = version => page.locator('.card.engine').filter({has:page.getByRole('heading', {name:version, exact:true})});

    const update = async version => {
      await button(installedCard(version), 'Обновить').click();
      await button(dialog, 'Обновить').click();
    };
    const progress = (index, phase, percent) => page.evaluate(({index, phase, percent}) => {
      window.transfers[index].channel.onmessage({
        phase, percent, done: percent, total: 100, networkBytes: percent,
        canStop: true, canPause: phase === 'Скачиваем движок'
      });
    }, {index, phase, percent});
    const waitForCount = count => page.waitForFunction(count => window.transfers.length === count, count);
    const check = name => { checks.push(name); console.log('PASS ' + name); };

    await update('5.8.2');
    await waitForCount(1);
    await progress(0, 'Скачиваем движок', 17);
    await button(dialog, 'Закрыть').click();
    await page.waitForFunction(() => window.footer?.percent === 17);
    assert.equal(await button(installedCard('5.8.2'), 'Обновить').isDisabled(), true);
    assert.equal(await button(installedCard('5.6.0'), 'Обновить').isEnabled(), true);
    check('A background engine update locks its own row and leaves another installed engine updatable');

    await button(page, 'Доступные').click();
    await tile('5.7.4').dblclick();
    await dialog.getByPlaceholder('Папка движка', {exact: true}).fill('X:/Fixtures/new/UE_5.7');
    await button(dialog, 'Далее').click();
    const confirmInstall = button(dialog, 'Скачать и установить');
    await confirmInstall.waitFor();
    await progress(0, 'Скачиваем движок', 29);
    await page.waitForFunction(() => window.footer?.percent === 29);
    assert.equal(await confirmInstall.isEnabled(), true);
    assert.equal(await dialog.getByRole('progressbar').count(), 0);
    await confirmInstall.evaluate(node => {node.click(); node.click();});
    await waitForCount(2);
    await progress(1, 'В очереди', 0);
    await dialog.getByText('В очереди', {exact:false}).first().waitFor();
    await progress(0, 'Скачиваем движок', 43);
    await page.waitForFunction(() => window.footer?.percent === 43);
    assert.doesNotMatch(await dialog.innerText(), /Скачиваем движок|43\s*%/);
    check('A second installation keeps its own destination, confirmation and queued progress when the active engine reports more bytes');

    await button(dialog, 'Закрыть').click();
    assert.equal(await tile('5.7.4').isDisabled(), true);
    await button(page, 'Установленные').click();
    await update('5.6.0');
    await waitForCount(3);
    await progress(2, 'В очереди', 0);
    await dialog.getByText('В очереди', {exact:false}).first().waitFor();
    const submitted = await page.evaluate(() => window.transfers.map(t => ({
      id: t.plan.id, appName: t.plan.appName, path: t.plan.path, update: t.plan.update
    })));
    assert.deepEqual(submitted, [
      {id:'plan-1', appName:'UE_5.8', path:'X:/Fixtures/UE_5.8', update:true},
      {id:'plan-2', appName:'UE_5.7', path:'X:/Fixtures/new/UE_5.7', update:false},
      {id:'plan-3', appName:'UE_5.6', path:'X:/Fixtures/UE_5.6', update:true},
    ]);
    assert.deepEqual(await page.evaluate(() => window.waiting.map(job => job.taskId)), ['plan-2','plan-3']);
    check('Three distinct engine plans reach the native queue once each, including rapid duplicate confirmation');

    await page.evaluate(() => window.transfers[0].resolve('Готово'));
    await progress(1, 'Скачиваем движок', 7);
    await page.waitForFunction(() => window.footer?.percent === 7);
    assert.doesNotMatch(await dialog.innerText(), /Скачиваем движок|7\s*%/);
    await dialog.getByText('В очереди', {exact:false}).first().waitFor();
    check('Completion of the first job and progress of the next leave the selected queued update intact');

    await button(dialog, 'Закрыть').click();
    await button(page, 'Unreal Engine 5.7.4 · Скачиваем движок').click();
    await dialog.getByRole('heading', {name:'Установка 5.7.4'}).waitFor();
    assert.equal(await dialog.getByRole('progressbar').getAttribute('aria-valuetext'), '7%');
    await button(dialog, 'Закрыть').click();
    await button(page, 'Unreal Engine 5.6.1 · В очереди').click();
    await dialog.getByRole('heading', {name:'Обновление 5.6.1'}).waitFor();
    await button(dialog, 'Остановить загрузку').click();
    await page.waitForFunction(() => window.waiting.length === 0);
    assert.deepEqual(await page.evaluate(() => window.stops), ['plan-3']);
    assert.equal(await page.evaluate(() => window.footer?.taskId), 'plan-2');
    assert.equal(await button(installedCard('5.6.0'), 'Обновить').isEnabled(), true);
    check('Reopening a queued update and stopping it targets its plan and leaves the active engine and footer intact');

    await button(dialog, 'Закрыть').click();
    await page.getByRole('heading', {name:'Ожидают продолжения', exact:true}).waitFor();
    const stoppedCard = page.locator('.engine-resume-task').filter({hasText: 'X:/Fixtures/UE_5.6'});
    assert.equal(await stoppedCard.count(), 1);
    await button(stoppedCard, 'Продолжить установку').click();
    await dialog.getByRole('heading', {name:'Обновление 5.6.1'}).waitFor();
    const resume = button(dialog, 'Продолжить установку');
    await resume.waitFor();
    assert.deepEqual(await page.evaluate(() => window.resumed), ['plan-3']);
    assert.equal(await page.evaluate(() => window.transfers.length), 3);
    await resume.click();
    await waitForCount(4);
    await progress(3, 'В очереди', 0);
    await dialog.getByText('В очереди', {exact:false}).first().waitFor();
    assert.deepEqual(await page.evaluate(() => window.waiting.map(job => job.taskId)), ['plan-3']);
    assert.equal(await page.evaluate(() => window.plans.length), 3);
    assert.equal(await stoppedCard.count(), 0);
    assert.deepEqual(errors, []);
    check('Stopped job immediately appears once under Awaiting resume and reuses the saved plan after explicit confirmation');
    fs.writeFileSync(path.join(outputDirectory, 'engine-queue-report.json'), JSON.stringify({passed:true, checks, realTransfers:false}, null, 2));
  } finally { await browser.close(); }
}

run().catch(error => {console.error(error); process.exitCode = 1;});
