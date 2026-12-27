import { chromium } from 'playwright';
import fs from 'node:fs/promises';

const failures = [];
const browser = await chromium.launch({
  headless: true,
  args: [
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--enable-webgl',
    '--use-gl=angle',
    '--use-angle=swiftshader-webgl',
    '--enable-unsafe-swiftshader'
  ]
});

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', error => failures.push('pageerror: ' + (error.stack || error.message)));
  page.on('requestfailed', request => {
    const url = request.url();
    if (url.includes('/vendor/') || /\/(index\.html|game\.js|game\.css)$/.test(new URL(url).pathname)) {
      failures.push('request failed: ' + url + ' :: ' + request.failure()?.errorText);
    }
  });

  await page.goto('http://127.0.0.1:4173/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#menuScreen:not(.hidden)', { timeout: 90000 });
  await page.waitForFunction(
    () => document.documentElement.dataset.ridgelineReady === 'true',
    null,
    { timeout: 90000 }
  );
  await page.waitForTimeout(500);

  const ready = await page.evaluate(() => ({
    canvas: !!document.querySelector('#gameCanvas') &&
      document.querySelector('#gameCanvas').width > 0 &&
      document.querySelector('#gameCanvas').height > 0,
    character: document.documentElement.dataset.ridgelineCharacter || 'missing',
    physics: document.documentElement.dataset.ridgelinePhysics || 'missing',
    menuVisible: !document.querySelector('#menuScreen').classList.contains('hidden')
  }));

  console.log('Runtime readiness:', JSON.stringify(ready));
  if (!ready.canvas) failures.push('WebGL canvas did not initialize.');
  if (!ready.menuVisible) failures.push('Main menu did not become visible.');
  if (ready.character !== 'cc0-glb') failures.push('Licensed mountain biker GLB did not load; got ' + ready.character);
  if (ready.physics !== 'havok') failures.push('Havok did not initialize; got ' + ready.physics);

  await fs.mkdir('test-artifacts', { recursive: true });
  await page.screenshot({ path: 'test-artifacts/ridgeline-menu.png', fullPage: true });

  await page.locator('#startButton').click();
  await page.waitForSelector('#hud:not(.hidden)', { timeout: 10000 });

  const expectedNames = {
    snow: '单板滑雪',
    tour: '双板滑雪',
    bike: '山地自行车'
  };
  for (const [mode, name] of Object.entries(expectedNames)) {
    await page.locator('[data-mode="' + mode + '"]').click();
    const actual = await page.locator('#modeName').textContent();
    if (actual?.trim() !== name) failures.push('Mode selector mismatch: ' + mode + ' -> ' + actual);
  }

  await page.keyboard.down('w');
  await page.waitForTimeout(650);
  await page.keyboard.up('w');
  const speedText = await page.locator('#speedValue').textContent();
  const speed = Number.parseFloat(speedText || '0');
  if (!(speed > 0)) failures.push('Forward input did not produce movement; speed=' + speedText);

  await page.locator('#soundButton').click();
  if ((await page.locator('#soundButton').textContent())?.trim() !== '声音：关') {
    failures.push('Sound toggle did not change to off.');
  }

  await page.locator('#pauseButton').click();
  await page.waitForSelector('#pauseScreen:not(.hidden)');
  await page.locator('#resumeButton').click();
  await page.locator('#pauseScreen').waitFor({ state: 'hidden' });
  await page.locator('#journalButton').click();
  await page.waitForSelector('#journalScreen:not(.hidden)');
  await page.locator('#journalCloseButton').click();
  await page.locator('#journalScreen').waitFor({ state: 'hidden' });

  await page.screenshot({ path: 'test-artifacts/ridgeline-gameplay.png', fullPage: true });
  if (failures.length) throw new Error(failures.join('\n'));
  console.log('RIDGELINE browser smoke test passed: boot, assets, Havok, modes, movement, audio toggle, pause and journal.');
} catch (error) {
  try {
    await fs.mkdir('test-artifacts', { recursive: true });
    const pages = browser.contexts().flatMap(context => context.pages());
    if (pages[0]) await pages[0].screenshot({ path: 'test-artifacts/ridgeline-failure.png', fullPage: true });
  } catch {}
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
