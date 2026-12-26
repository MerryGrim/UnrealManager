const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { root, outputDirectory, esbuild, playwright, browserLaunchOptions } = require('./test-env.cjs');

// Resolve each native call separately so closing the window cannot accidentally
// skip either the read-only preparation or the confirmed file check.
const nativeMock = `
  export class Channel {}
  export async function invoke(name, args) {
    window.calls.push(name);
    if (name === 'engine_catalog') return [window.release];
    if (name === 'engine_resume_tasks' || name === 'engine_pending') return [];
    if (name === 'engine_discard') return;
    if (name === 'engine_prepare') {
      return new Promise(resolve => {
        window.finishPrepare = () => resolve({
          id: 'verify-existing', path: args.path, appName: args.appName, build: window.release.build,
          update: true, verify: true, components: [], bytes: 0, downloadBytes: 0, requiredBytes: 0,
          freeBytes: 100000, conflicts: [], added: 0, removed: 0, changed: 0
        });
      });
    }
    if (name === 'engine_install' && args.id === 'verify-existing') {
      return new Promise(resolve => {
        window.finishInstall = resolve;
        window.sendProgress = () => args.onProgress.onmessage({
          phase: 'Проверяем установленные файлы', done: 37, total: 100, percent: 37,
          filesDone: 37, filesTotal: 100, networkBytes: 0, processedBytes: 1048576,
          currentFile: 'Engine/Binaries/Win64/UnrealEditor.exe', canPause: false, canStop: true
        });
      });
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
      window.calls = [];
      const installed = {path: 'X:/Fixtures/UE_5.8', version: '5.8.4', build: '5.8.4-123', updateAvailable: false};
      window.release = {appName: 'UE_5.8', version: '5.8', build: installed.build, channel: 'stable', installed: [installed]};
      createRoot(document.getElementById('root')).render(
        <main className="workspace-main">
          <EnginesView engines={[{name:'Unreal Engine 5.8', version:'5.8', path:installed.path, source:'scan'}]}
            onRefresh={async()=>{}} onProgress={()=>{}}/>
        </main>
      );
    ` },
    bundle: true, write: false, loader: {'.svg': 'dataurl'},
    plugins: [{name: 'native-mock', setup(build) {
      build.onResolve({filter: /^@tauri-apps\/api\/core$/}, () => ({path: 'native', namespace: 'native'}));
      build.onLoad({filter: /.*/, namespace: 'native'}, () => ({loader: 'js', contents: nativeMock}));
    }}],
  });
  const browser = await playwright.chromium.launch(browserLaunchOptions);
  try {
    const page = await browser.newPage({locale: 'ru-RU', viewport: {width: 1100, height: 850}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const styles = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
    await page.setContent('<html lang="ru"><head><style>' + styles + '</style></head><body><div id="root"></div></body></html>');
    await page.addScriptTag({content: bundle.outputFiles[0].text});
    const card = page.locator('.card.engine');
    const dialog = page.getByRole('dialog');
    const button = (scope, name) => scope.getByRole('button', {name, exact: true});
    const close = async () => {
      await button(dialog, 'Закрыть').click();
      await dialog.waitFor({state: 'hidden'});
    };
    const reopen = async () => {
      await button(card, 'Показать ход проверки').click();
      await dialog.waitFor();
    };
    const screenshot = name => page.screenshot({path: path.join(outputDirectory, name + '.png')});
    await card.getByRole('heading', {name: '5.8.4', exact: true}).waitFor();
    await button(card, 'Проверить файлы').click();
    await page.waitForFunction(() => !!window.finishPrepare);
    await close();
    await reopen();
    await close();
    await page.evaluate(() => window.finishPrepare());
    await button(card, 'Продолжить настройку').click();
    const confirm = button(dialog, 'Проверить и доустановить');
    await confirm.waitFor();
    assert.deepEqual(await page.evaluate(() => window.calls.filter(name =>
      ['engine_prepare', 'engine_discard', 'engine_install'].includes(name))), ['engine_prepare']);

    await confirm.click();
    await page.waitForFunction(() => !!window.sendProgress);
    await page.evaluate(() => window.sendProgress());
    const meter = dialog.locator('.engine-operation > progress[value="37"]');
    await meter.waitFor();
    await close();
    await card.locator('.engine-tile-progress progress[value="37"]').waitFor();
    await screenshot('engine-verify-hidden');
    await reopen();
    await meter.waitFor();
    await screenshot('engine-verify-progress');
    await close();
    const result = 'Проверка файлов завершена.';
    await page.evaluate(message => window.finishInstall(message), result);
    await page.locator('.engine-content').getByText(result, {exact: false}).waitFor();
    await card.locator('.engine-tile-progress').waitFor({state: 'hidden'});
    assert.equal(await dialog.isVisible(), false);
    assert.deepEqual(await page.evaluate(() => window.calls.filter(name =>
      ['engine_prepare', 'engine_install', 'engine_cancel'].includes(name))), ['engine_prepare', 'engine_install']);
    assert.deepEqual(errors, []);
    console.log('PASS existing engine verification reopens during preparation, confirmation and progress, then reports completion while hidden');
  } finally {
    await browser.close();
  }
}

run().catch(error => {console.error(error); process.exitCode = 1;});
