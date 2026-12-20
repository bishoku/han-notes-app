import { preview } from 'vite';
const srv = await preview({
  configFile: false,
  base: '/han-notes-app/',
  preview: { host: '127.0.0.1', port: 4198 },
});
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { setupHome } from './home-fixture.mjs';
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const ctx = await browser.newContext({ locale: 'tr-TR', serviceWorkers: 'block' });
  const base = srv.resolvedUrls.local[0];
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => console.log('ERROR', e.message));
  const read = () =>
    p.evaluate(async () => {
      const req = (r) =>
        new Promise((ok, no) => {
          r.onsuccess = () => ok(r.result);
          r.onerror = () => no(r.error);
        });
      const out = [];
      for (const [name, store] of [
        ['han_notes_db', 'notes'],
        ['han_home_v1', 'cards'],
      ]) {
        const db = await req(indexedDB.open(name));
        out.push(await req(db.transaction(store).objectStore(store).getAll()));
        db.close();
      }
      return out;
    });
  const click = (t) => p.getByText(t, { exact: true }).click();
  const edit = p.locator('.cm-content').first();
  await p.goto(base);
  await setupHome(p);
  await edit.click();
  await p.keyboard.insertText('POSITION_MARKER');
  await p.waitForTimeout(1200);
  await p.locator('[title="Favori"]').first().click();
  await p.locator('button[title="Başlangıç"]').first().click();
  await p.waitForSelector('[data-card]');
  await p.waitForTimeout(450);
  const [notes, cards] = await read();
  assert.equal(notes.length, 1);
  assert.equal(cards[0].favorites.length, 1);
  assert.ok(cards[0].positions?.[0]?.head);
  console.log('position recorded', cards[0].positions[0].head);
  await p.evaluate(() => history.replaceState(null, '', location.pathname));
  await p.reload();
  await edit.waitFor();
  assert.match(p.url(), /notes\/welcome/);
  await p.waitForTimeout(500);
  await p.locator('button[title="Başlangıç"]').first().click();
  await p.waitForTimeout(450);
  const [after, again] = await read();
  assert.deepEqual(after, notes);

  assert.deepEqual(again[0].positions[0].head, cards[0].positions[0].head);
  console.log('resume OK');
  await click('Haftayı gözden geçir');
  for (let i = 0; i < 3; i++) await click('İleri');
  await p.fill('dialog textarea', 'TEST_PRIORITY');
  await click('Haftalık not hazırla');
  await p.fill('dialog [data-title]', 'NewWeek');
  await p.locator('dialog [data-save]').dblclick();
  await edit.waitFor();
  const [saved] = await read();
  assert.equal(saved.length, 2);
  assert.deepEqual(
    saved.find((n) => n.id === 'welcome'),
    notes[0],
  );
  assert.ok(saved.find((n) => n.id === 'NewWeek').content.includes('TEST_PRIORITY'));
  console.log('weekly double click OK');
  await p.locator('button[title="Başlangıç"]').first().click();
  await p.locator('article [title="Alan ayarları"]').first().click();
  await p.locator('dialog input[type=checkbox]').click();
  await p.waitForSelector('dialog input:checked');
  await p.waitForTimeout(300);
  const [, clean] = await read();
  assert.ok(!clean[0].positions && !clean[0].favorites && !clean[0].edited && !clean[0].recent);
  console.log('opt out OK');
} finally {
  await browser.close();
  await srv.close();
}
