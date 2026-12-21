import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { setupHome } from './home-fixture.mjs';
import { preview } from 'vite';
const srv = await preview({
  configFile: false,
  base: '/han-notes-app/',
  preview: { host: '127.0.0.1', port: 4191 },
});
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ locale: 'tr-TR', serviceWorkers: 'block' });
page.setDefaultTimeout(4500);
const url = srv.resolvedUrls.local[0],
  errors = [];
page.on('pageerror', (e) => {
  errors.push(e.message);
  console.log(e);
});
page.on('console', (m) => {
  if (m.type() === 'error') console.log(m.text().slice(0, 250));
});
const snapshot = () =>
  page.evaluate(async () => {
    const read = (req) =>
      new Promise((ok, no) => {
        req.onsuccess = () => ok(req.result);
        req.onerror = () => no(req.error);
      });
    const result = {};
    for (const { name } of await indexedDB.databases()) {
      if (['han_home_v1', 'han_workspaces_meta'].includes(name)) continue;
      const db = await read(indexedDB.open(name));
      for (const key of db.objectStoreNames)
        result[name + ' ' + key] = await read(db.transaction(key).objectStore(key).getAll());
      db.close();
    }
    return result;
  });
async function contrast(button) {
  await page.waitForTimeout(160);
  return button.evaluate((el) => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    function luminance(value) {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = value;
      ctx.fillRect(0, 0, 1, 1);
      const data = ctx.getImageData(0, 0, 1, 1).data;
      if (data[3] !== 255) throw Error('Expected an opaque button background');
      const [r, g, b] = Array.from(data, (n) => n / 255).map((x) =>
        x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4,
      );
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    const style = getComputedStyle(el);
    const a = luminance(style.color),
      b = luminance(style.backgroundColor);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
}
async function verifyButtons() {
  for (const theme of ['dark', 'nord', 'retro', 'synthwave', 'dracula', 'light']) {
    await page.click('[data-home-settings]');
    await page.click('[data-theme-choice=' + theme + ']');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.han-settings', { state: 'detached' });
    const actions = page.locator('main button.primary');
    assert.equal(await actions.count(), 2);
    for (const button of await actions.all()) {
      await page.mouse.move(1, 1);
      const normal = await contrast(button);
      await button.hover();
      const hover = await contrast(button);
      console.log(theme, await button.innerText(), normal.toFixed(2), hover.toFixed(2));
      assert.ok(Math.min(normal, hover) >= 4.5);
    }
  }
  await page.mouse.move(1, 1);
}
async function themes() {
  await page.click('[data-home-settings]');
  const settings = page.locator('.han-settings');
  await settings.waitFor();
  assert.equal(await settings.locator('button[data-theme-choice]').count(), 6);
  assert.equal(await settings.locator('select option[value^="ws:"]').count(), 0);
  for (const width of [320, 390, 768, 844, 1280, 1680]) {
    await page.setViewportSize({
      width,
      height: { 320: 480, 390: 844, 844: 390, 1280: 720, 1680: 1050 }[width] ?? 850,
    });
    for (const theme of ['dark', 'nord', 'retro', 'synthwave', 'dracula', 'light']) {
      await settings.locator('[data-theme-choice=' + theme + ']').click();
      for (let i = 0; i < 2; i++) {
        await settings.getByText(i === 0 ? 'English' : 'Türkçe', { exact: true }).click();
        assert.ok(await settings.evaluate((el) => el.scrollWidth <= el.clientWidth));
        assert.ok(await page.locator('.han-home').evaluate((el) => el.scrollWidth <= el.clientWidth));
      }
    }
  }
  await settings.locator('[data-integrations]').click();
  await settings.locator('[data-review-status]').waitFor();
  await page.keyboard.press('Escape');
  await settings.waitFor({ state: 'detached' });
  assert.equal(await page.locator('[data-ai-review],[data-quick]').count(), 0);
}
async function verifyStartupLanguage() {
  for (const [locale, native, saved, expected] of [
    ['en-US', null, null, 'en'],
    ['tr-TR', null, null, 'tr'],
    ['de-DE', null, null, 'en'],
    ['en-US', 'tr', null, 'tr'],
    ['tr-TR', 'en', null, 'en'],
    ['en-US', 'en', 'tr', 'tr'],
    ['tr-TR', 'tr', 'en', 'en'],
    ['en-US', null, 'invalid', 'en'],
  ]) {
    const test = await browser.newPage({ locale, serviceWorkers: 'block' });
    const tr = expected === 'tr';
    let resume;
    const gate = new Promise((resolve) => { resume = resolve; });
    try {
      await test.addInitScript(({ native, saved }) => {
        if (native) window.__HAN_SYSTEM_LANGUAGE__ = native;
        if (saved) localStorage.setItem('han_app_language', saved);
      }, { native, saved });
      await test.route('**/assets/*.js', async (route) => {
        await gate;
        await route.continue();
      });
      await test.goto(url, { waitUntil: 'commit' });
      await test.waitForSelector('#han-loading-text');
      assert.equal(await test.locator('html').getAttribute('lang'), expected);
      assert.equal(await test.locator('#han-loading-text').innerText(), tr ? 'Başlatılıyor...' : 'Initializing...');
      assert.equal(await test.locator('#han-retry').textContent(), tr ? 'Tekrar dene' : 'Retry');
      resume();
      await test.waitForSelector('[data-home-name]');
      assert.equal(await test.locator('html').getAttribute('lang'), expected);
      assert.equal(await test.locator('.hh-first h1').innerText(), tr ? "HAN'a hoş geldin" : 'Welcome to HAN');
      assert.equal(await test.evaluate(() => localStorage.getItem('han_app_language')), saved);
      assert.doesNotMatch(await test.locator('body').innerText(), /örnek toplantı|sample meeting/i);
      if (!saved && !native) {
        await test.fill('[data-home-name]', 'Lab');
        await test.click('[data-home-create]');
        await test.waitForSelector('[data-first-note]');
        assert.doesNotMatch(await test.locator('body').innerText(), /örnek toplantı|sample meeting/i);
      }
    } finally {
      resume();
      await test.close();
    }
  }
  console.log('Startup language and empty workspace OK');
}
try {
  await verifyStartupLanguage();
  await page.goto(url);
  await page.waitForSelector('[data-home-name]');
  assert.equal(await page.locator('[data-home-create]').isDisabled(), true);
  assert.ok(
    !(await page.evaluate(() => indexedDB.databases())).some((d) => d.name.startsWith('han_notes_db')),
  );
  await themes();
  await setupHome(page);
  await page.waitForTimeout(600);
  console.log('created', page.url());
  await page.locator('button[title="Başlangıç"]').first().click();
  await page.waitForSelector('[data-card]');
  await page.waitForTimeout(500);
  const before = await snapshot();
  await verifyButtons();
  await page.getByText('Haftayı gözden geçir', { exact: true }).click();
  for (let i = 0; i < 3; i++) await page.getByText('İleri', { exact: true }).click();
  await page.fill('dialog textarea', 'NEXT_STEP');
  await page.getByText('Haftalık not hazırla', { exact: true }).click();
  assert.ok((await page.inputValue('dialog textarea')).includes('NEXT_STEP'));
  assert.deepEqual(await snapshot(), before);
  page.once('dialog', (dialog) => dialog.accept());
  await page.keyboard.press('Escape');
  await page.locator('dialog').waitFor({ state: 'detached' });
  await themes();
  await page.getByText('Alan ekle', { exact: true }).click();
  await page.fill('[data-home-name]', 'Team');
  await page.click('[data-home-create]');
  await page.locator('[data-card]').nth(1).waitFor();
  await page.reload();
  await page.waitForSelector('[data-card]');
  await page.locator('button[title="Başlıkları gizle"]').click();
  assert.equal(await page.getByText('welcome', { exact: true }).count(), 0);
  await page.locator('button[title="Başlıkları göster"]').click();
  await page.waitForTimeout(300);
  assert.deepEqual(await snapshot(), before);
  await page.screenshot({ path: 'local/artifacts/han-home-local.png', fullPage: true });
  await page.selectOption('select[aria-label="Kapsam"]', 'default');
  await page.getByText('Haftayı gözden geçir', { exact: true }).click();
  for (let i = 0; i < 3; i++) await page.getByText('İleri', { exact: true }).click();
  await page.getByText('Haftalık not hazırla', { exact: true }).click();
  await page.fill('[data-title]', 'welcome');
  await page.fill('textarea', 'SHOULD_NOT_OVERWRITE');
  await page.click('[data-save]');
  await page.waitForSelector('dialog [role=alert]');
  assert.equal(await page.inputValue('textarea'), 'SHOULD_NOT_OVERWRITE');
  assert.deepEqual((await snapshot())['han_notes_db notes'], before['han_notes_db notes']);
  assert.deepEqual(errors, []);
  console.log('home OK');
} finally {
  await browser.close();
  await srv.close();
}
