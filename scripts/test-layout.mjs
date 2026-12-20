import {setupHome} from './home-fixture.mjs';
// Run after a production build with npm run test:layout (Chrome required).
// Only synthetic notes and a fake chat service in a temporary browser context.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const live = process.argv.includes('--live');
const chunk = content => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n';
const start = chunk('HAN_TEST\n\n' + 'A long sample paragraph for layout testing.\n\n'.repeat(90));
const finish = chunk('HAN_END') + 'data: [DONE]\n\n';
let release;
const gate = new Promise(resolve => { release = resolve; });
const server = live ? null : await preview({
  configFile: false,
  base: '/han-notes-app/',
  preview: { host: '127.0.0.1', port: 4173 },
  plugins: [{
    name: 'test-chat',
    configurePreviewServer(s) {
      s.middlewares.use('/mock', async (_, res) => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(start);
        await gate;
        res.end(finish);
      });
    },
  }],
});
const url = live ? 'https://bishoku.github.io/han-notes-app/' : server.resolvedUrls.local[0];
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ locale: 'tr-TR', serviceWorkers: 'block' });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const req = new URL(route.request().url());
    if (req.origin !== new URL(url).origin) return route.abort();
    if (live && req.pathname.startsWith('/mock/')) {
      return route.fulfill({ contentType: 'text/event-stream', body: start + finish });
    }
    return route.continue();
  });
  await page.addInitScript(() => localStorage.setItem('han_ai_settings_v1', JSON.stringify({
    provider: 'custom', model: 'demo', enabled: true, baseUrl: location.origin + '/mock',
  })));
  await page.goto(url);
  await setupHome(page);
  const editor = page.locator('.cm-content').first();
  await editor.waitFor();
  await editor.click();
  await page.keyboard.insertText('HAN_LAYOUT_MARKER\n' + 'Example line\n'.repeat(140));
  await page.waitForTimeout(800);
  const readNote = () => page.evaluate(async () => {
    const read = req => new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const db = await read(indexedDB.open('han_notes_db'));
    try {
      const rows = await read(db.transaction('notes').objectStore('notes').getAll());
      return rows.find(row => row.content.includes('HAN_LAYOUT_MARKER'))?.content;
    } finally {
      db.close();
    }
  });
  const before = await readNote();
  assert.ok(before?.includes('Example line'));
  const chat = page.locator('[data-chat]');
  const list = chat.locator('[data-chat-messages]');
  const box = chat.locator('textarea');
  const open = () => page.getByText('HAN Asistanı', { exact: true }).first().click();
  async function send() {
    await box.fill('Test');
    await box.press('Enter');
  }
  async function check(width, height) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(350);
    const state = await chat.evaluate(panel => {
      const row = panel.closest('[data-workspace]');
      const pane = row.querySelector('[data-editor-pane]');
      const messages = panel.querySelector('[data-chat-messages]');
      const rect = panel.getBoundingClientRect();
      const box = panel.querySelector('textarea').getBoundingClientRect();
      const footer = document.querySelector('footer');
      return {
        mode: panel.dataset.chat, editor: pane.clientWidth, messages: messages.clientHeight,
        offset: [scrollY, scrollX, row.scrollTop, row.scrollLeft, rect.top, pane.getBoundingClientRect().top],
        overflow: [row.scrollHeight - row.clientHeight, row.scrollWidth - row.clientWidth],
        right: rect.right, input: box.bottom, footer: footer?.getBoundingClientRect().bottom,
      };
    });
    console.log(width, height, state.mode, 'editor', state.editor, 'messages', state.messages);
    assert.deepEqual(state.offset, [0, 0, 0, 0, 0, 0]);
    assert.deepEqual(state.overflow, [0, 0]);
    assert.ok(state.editor >= Math.min(360, width) && state.messages >= 40);
    assert.ok(state.input <= height && Math.abs(state.right - width) < 1);
    if (width >= 768) assert.equal(state.footer, height);
    return state.mode;
  }

  await open();
  await page.getByLabel('Not paylaşımı').selectOption('none');
  await chat.locator('button:has(.lucide-chevron-down)').first().click();
  const menu = chat.locator('.max-h-56');
  await menu.waitFor();
  assert.ok(await menu.evaluate(el => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + 15, r.bottom - 5));
  }));
  await box.click();
  const scroller = page.locator('.overflow-y-auto:has(.cm-content)').first();
  await scroller.evaluate(el => { el.scrollTop = 480; });
  await page.waitForTimeout(300);
  const position = await scroller.evaluate(el => el.scrollTop);
  assert.ok(position > 0);
  await send();
  await list.getByText(/HAN_TEST/).first().waitFor();
  await check(1280, 720);
  const gap = () => list.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
  assert.ok(await gap() < 3);
  await list.evaluate(el => { el.scrollTop = 100; });
  const jump = chat.getByRole('button', { name: /Son mesaja git/ });
  await jump.waitFor();
  release();
  await chat.getByRole('button', { name: 'Nota Ekle' }).waitFor();
  await delay(250);
  assert.equal(await list.evaluate(el => el.scrollTop), 100);
  assert.equal(await scroller.evaluate(el => el.scrollTop), position);
  await jump.click();
  assert.ok(await gap() < 3);
  await open();
  await chat.waitFor({ state: 'hidden' });
  await open();
  await chat.waitFor();
  assert.ok(await gap() < 3);
  for (const [w, h] of [[1920,1080],[1366,768],[375,667],[1680,1050],[1440,900],[1100,700],[1024,768],[820,580],[780,400],[768,360],[390,844],[320,480],[844,390],[1280,720]]) {
    await check(w, h);
  }
  await box.fill('line\n'.repeat(9));
  await check(390, 360);
  await check(360, 320);
  await check(820, 400);
  await box.fill('');
  await check(1280, 720);
  await chat.locator('button:has(.lucide-maximize-2)').click();
  assert.equal(await check(820, 580), 'overlay');
  assert.equal(await check(1680, 1050), 'docked');
  await page.getByTitle('Daha Fazla').first().click();
  await page.getByText('İçindekiler & Bağlantılar', {exact: true}).click();
  await page.locator('[data-details]').waitFor();
  await check(1680, 1050);
  await check(1024, 768);
  await check(780, 400);
  await check(1440, 900);
  await send();
  await list.getByText(/HAN_END/).nth(1).waitFor();
  await check(1440, 900);
  assert.ok(await gap() < 3);
  assert.equal(await readNote(), before);
  await chat.getByRole('button', {name:'Nota Ekle'}).last().click();
  await chat.getByRole('button', {name:'Nota eklendi'}).waitFor();
  await check(1440, 900);
  await page.reload();
  await editor.waitFor();
  if (!(await chat.isVisible())) await open();
  await list.getByText(/HAN_END/).nth(1).waitFor();
  await chat.getByRole('button', {name:'Nota Ekle'}).last().waitFor();
  await check(1280, 720);
  const after = await readNote();
  assert.ok(after?.includes('HAN_LAYOUT_MARKER'));
  assert.equal(after.split('HAN_END').length, 2);
  assert.equal(after.split('Example line').length, before.split('Example line').length);
  assert.deepEqual(errors, []);
  console.log('Layout PASS');
} finally {
  release();
  await browser.close();
  await server?.close();
}
