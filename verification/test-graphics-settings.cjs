// Exercise the production settings renderer with a simulated WebView2 launch mode.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { root, outputDirectory, esbuild, playwright, browserLaunchOptions } = require('./test-env.cjs');

const animationKey = 'unreal-manager.animations.v1';
const harness = `
  import React from 'react';
  import {createRoot} from 'react-dom/client';
  import {SettingsView} from './src/SettingsView';
  import {initializePreferences} from './src/preferences';
  initializePreferences().then(() => {
    window.bootMotion = getComputedStyle(document.querySelector('.loading-spinner')).animationName;
    createRoot(document.querySelector('#root')).render(
      <React.StrictMode><SettingsView category="interface" /></React.StrictMode>
    );
  });
`;

async function main() {
  const bundle = await esbuild.build({
    stdin: { contents: harness, resolveDir: root, loader: 'tsx' },
    bundle: true,
    write: false,
    plugins: [{ name: 'graphics-mock', setup(build) {
      build.onResolve({ filter: /^@tauri-apps\/api\/(core|event)$/ }, args => ({ path: args.path, namespace: 'graphics' }));
      build.onLoad({ filter: /.*/, namespace: 'graphics' }, () => ({
        contents: 'export const invoke = window.invokeMock; export class Channel {} export async function listen(){return ()=>{};}',
      }));
    } }],
  });
  const browser = await playwright.chromium.launch(browserLaunchOptions);
  const preferences = {};
  const graphics = { hardwareAcceleration: false, activeHardwareAcceleration: false };
  const errors = [];
  let failRead = true;
  let failSave = false;
  let failAnimationSave = false;
  try {
    const page = await browser.newPage({ locale: 'ru-RU', reducedMotion: 'no-preference', viewport: {width: 1080, height: 800} });
    page.setDefaultTimeout(5000);
    page.on('pageerror', error => errors.push(error.message));
    await page.exposeFunction('invokeMock', (command, args) => {
      switch (command) {
        case 'set_ui_language': return;
        case 'close_behavior_get': return 'ask';
        case 'settings_read': return preferences;
        case 'settings_write':
          if (args.key === animationKey && failAnimationSave) throw Error('Synthetic animation save failure');
          preferences[args.key] = args.value;
          return;
        case 'graphics_settings_get':
          if (failRead) throw Error('Synthetic settings read failure');
          return graphics;
        case 'graphics_settings_set':
          if (failSave) throw Error('Synthetic graphics save failure');
          assert.equal(typeof args.hardwareAcceleration, 'boolean');
          graphics.hardwareAcceleration = args.hardwareAcceleration;
          return graphics;
        default: errors.push(command); throw Error(command);
      }
    });
    const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
    await page.route('**/*', route => route.request().url() === 'http://graphics.invalid/'
      ? route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><style>${css}</style></head>
        <body><div class="workspace-page" id="root"></div><span class="loading-spinner"></span></body></html>` })
      : route.abort());
    const hardware = 'Аппаратное ускорение WebView2';
    const animations = 'Анимации интерфейса';
    const toggle = (name, checked) => page.getByRole('switch', { name, exact: true, checked });
    const pending = page.getByText(/после перезапуска/i);
    const motion = () => page.locator('.loading-spinner').evaluate(element => getComputedStyle(element).animationName);
    async function launch() {
      graphics.activeHardwareAcceleration = graphics.hardwareAcceleration;
      await page.goto('http://graphics.invalid/');
      await page.evaluate(() => {
        localStorage.clear();
        window.__TAURI_INTERNALS__ = {};
        window.addEventListener('preferences-error', event => window.preferenceError = event.detail);
      });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      await toggle(hardware, graphics.hardwareAcceleration).waitFor();
    }

    await launch();
    await toggle(animations, true).waitFor();
    assert.equal(await motion(), 'library-spin');
    await page.getByRole('alert').waitFor();
    assert.equal(await toggle(hardware, false).isDisabled(), true);
    failRead = false;
    await page.getByRole('button', {name: 'Повторить', exact: true}).click();
    failSave = true;
    await toggle(hardware, false).click();
    await page.getByRole('alert').waitFor();
    assert.equal(graphics.hardwareAcceleration, false);
    failSave = false;
    await toggle(hardware, false).click();
    await toggle(hardware, true).waitFor();
    await pending.waitFor();
    assert.equal(graphics.activeHardwareAcceleration, false);
    assert.match(await pending.textContent(), /Сейчас ускорение отключено/);
    await toggle(hardware, true).click();
    await pending.waitFor({state: 'hidden'});
    await toggle(hardware, false).click();
    await pending.waitFor();
    failAnimationSave = true;
    await toggle(animations, true).click();
    await page.waitForFunction(() => window.preferenceError?.includes('Synthetic animation save failure'));
    await toggle(animations, true).waitFor();
    assert.equal(await motion(), 'library-spin');
    failAnimationSave = false;
    await toggle(animations, true).press('Space');
    await toggle(animations, false).waitFor();
    assert.equal(await motion(), 'none');
    await page.waitForFunction(key => localStorage.getItem(key) === 'false', animationKey);
    assert.equal(preferences[animationKey], 'false');
    await page.screenshot({ path: path.join(outputDirectory, 'graphics-settings-pending.png') });

    await launch();
    assert.equal(await page.evaluate(() => window.bootMotion), 'none');
    await toggle(animations, false).waitFor();
    await toggle(hardware, true).waitFor();
    assert.equal(await pending.count(), 0);
    assert.equal(graphics.activeHardwareAcceleration, true);
    await page.getByText('Сейчас ускорение включено.').waitFor();
    await toggle(animations, false).click();
    await toggle(animations, true).waitFor();
    assert.equal(await motion(), 'library-spin');
    assert.equal(preferences[animationKey], 'true');
    await page.emulateMedia({reducedMotion: 'reduce'});
    assert.equal(await motion(), 'none');
    await page.emulateMedia({reducedMotion: 'no-preference'});
    assert.equal(await motion(), 'library-spin');
    assert.deepEqual(errors, []);
    console.log('PASS graphics preferences, failed save recovery, restart and cancellation, restored animations and system reduced motion (mock native settings)');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
