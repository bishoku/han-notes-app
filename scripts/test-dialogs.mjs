import {setupHome} from './home-fixture.mjs';
// Run against a production build, or --live. Temporary Chrome data only.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {preview} from 'vite';

const server = process.argv.includes('--live') ? null : await preview({
  configFile:false,base:'/han-notes-app/',preview:{host:'127.0.0.1'}
});
const url = server?.resolvedUrls.local[0] ?? 'https://bishoku.github.io/han-notes-app/';
const browser = await chromium.launch({channel:'chrome'});
const page = await browser.newPage({locale:'tr-TR',viewport:{width:1440,height:900},serviceWorkers:'block'});
page.setDefaultTimeout(6500);
const errors = [];
page.on('pageerror',e=>errors.push(e.message));
await page.route('**/*',route=>{
  const req = new URL(route.request().url());
  if(route.request().isNavigationRequest() && req.pathname.startsWith('/yada/')) {
    return route.fulfill({contentType:'text/html',body:'<body>Fixture</body>'});
  }
  if(req.origin !== new URL(url).origin) return route.abort();
  if(req.pathname.startsWith('/mock/')) return route.fulfill({status:400,body:'test'});
  return route.continue();
});
await page.addInitScript(()=>localStorage.setItem('han_ai_settings_v1',JSON.stringify({
  provider:'custom',model:'demo',enabled:true,baseUrl:location.origin+'/mock'
})));
const failWrite = ()=>page.evaluate(()=>{
  const put = IDBObjectStore.prototype.put;
  window.failed = false;
  IDBObjectStore.prototype.put = function(...args){
    const req = put.apply(this,args);
    if(this.name==='notes'){
      IDBObjectStore.prototype.put = put;
      window.failed = true;
      this.transaction.abort();
    }
    return req;
  };
});
const read = ()=>page.evaluate(async()=>{
  const get = req=>new Promise((resolve,reject)=>{
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
  const db = await get(indexedDB.open('han_notes_db'));
  const rows = await get(db.transaction('notes').objectStore('notes').getAll());
  db.close();
  return rows.find(row=>row.content.includes('HAN_TARGET'))?.content;
});
const press = key=>page.keyboard.press(key);
const show = (type,detail)=>page.evaluate(([event,data])=>window.dispatchEvent(new CustomEvent(event,{detail:data})),[type,detail]);
const discard = async()=>{
  await press('Escape');
  await page.locator('dialog button').filter({hasText:'Değişiklikleri sil'}).click();
};
const alert = page.locator('[role=alert]').first();
try{
  await page.goto(url);
  await setupHome(page);
  const main = page.locator('#root .cm-content').first();
  const code = page.locator('[role=dialog] .cm-content').first();
  await main.click();
  await page.keyboard.insertText('\nHAN_TARGET\n- [ ] Audit\n- [D] Audit\n\n');
  await page.waitForTimeout(950);
  assert.ok(await read());
  await page.keyboard.type('/code',{delay:70});
  await page.waitForTimeout(400);
  await press('Enter');
  await page.waitForTimeout(500);
  if(!await code.isVisible()) await press('Enter');
  await code.click();
  await page.keyboard.insertText('const DRAFT_MARKER = 42;');
  await page.waitForTimeout(550);
  const r = await code.locator('.cm-line').first().boundingBox();
  await page.mouse.move(r.x+8,r.y+10);
  await page.mouse.down();
  await page.mouse.move(r.x+120,r.y+10,{steps:10});
  assert.ok(await page.evaluate(()=>getSelection().toString().length));
  await page.mouse.move(9,r.y+12,{steps:12});
  await page.mouse.up();
  await page.mouse.click(5,5);
  const location = page.url();
  await press('Meta+n');
  await press('Control+k');
  await press('Escape');
  await page.locator('dialog button').first().click();
  assert.equal(page.url(),location);
  assert.match(await code.innerText(),/DRAFT_MARKER/);
  await failWrite();
  await press('Meta+s');
  await alert.waitFor();
  assert.ok(await page.evaluate(()=>window.failed));
  assert.ok(!(await read()).includes('DRAFT_MARKER'));
  assert.match(await code.innerText(),/DRAFT_MARKER/);
  await press('Control+Enter');
  await code.waitFor({state:'hidden'});
  assert.equal((await read()).split('DRAFT_MARKER').length,2);
  console.log('Code drag, outside click, shortcuts, write failure and retry OK');

  for(const type of ['task','decision']){
    const lineText = type==='task'?'- [ ] Audit':'- [D] Audit';
    const lineNumber = (await read()).split('\n').indexOf(lineText);
    assert.ok(lineNumber>=0);
    await show('open-'+type+'-edit',{lineNumber,lineText});
    const modal = page.locator('[role=dialog]').filter({has:page.locator('textarea')}).last();
    const desc = modal.locator('textarea').first();
    await desc.fill('DESCRIPTION_'+type);
    await page.mouse.click(5,5);
    const title = modal.locator('input[type=text]').first();
    await title.fill('  ');
    await modal.locator('button[type=submit]').click();
    assert.ok(await title.isVisible());
    await title.fill('Edited '+type);
    await failWrite();
    await press('Control+s');
    await alert.waitFor();
    assert.ok(await page.evaluate(()=>window.failed));
    assert.equal(await desc.inputValue(),'DESCRIPTION_'+type);
    await press('Control+s');
    await modal.waitFor({state:'hidden'});
    assert.equal((await read()).split('DESCRIPTION_'+type).length,2);
    console.log(type,'validation and retry OK');
  }
  for(const [width,height] of [[320,480],[390,844],[844,390],[1280,720],[1680,1050]]){
    await page.setViewportSize({width,height});
    await show('edit-code-block',{code:''});
    await code.click();
    await page.keyboard.insertText('DISCARD_ME');
    await discard();
    await code.waitFor({state:'hidden'});
    assert.ok(!(await read()).includes('DISCARD_ME'));
  }
  await show('edit-mermaid',{code:'graph TD\n A --> B'});
  await code.click();
  await page.keyboard.insertText('TEST');
  await page.mouse.click(5,5);
  await discard();
  await code.waitFor({state:'hidden'});
  console.log('Discard, five sizes and Mermaid OK');
  await main.click();
  await press('Enter');
  await page.keyboard.type('/sketch',{delay:90});
  await page.waitForTimeout(450);
  await press('Enter');
  const canvas = page.locator('.excalidraw canvas').last();
  await canvas.waitFor({timeout:15000});
  await page.waitForTimeout(750);
  await page.locator('.excalidraw label:has([data-testid=toolbar-rectangle])').first().click();
  await page.mouse.move(450,350);
  await page.mouse.down();
  await page.mouse.move(670,500,{steps:12});
  await page.mouse.up();
  await page.waitForTimeout(500);
  await press('Escape');
  await page.locator('dialog button').first().click();
  const saveDrawing = page.getByText('Kaydet & Kapat',{exact:true});
  await failWrite();
  await saveDrawing.click();
  await alert.waitFor();
  assert.ok(await page.evaluate(()=>window.failed));
  assert.ok(await canvas.isVisible());
  assert.ok(!(await read()).includes('sketch-'));
  await saveDrawing.click();
  await canvas.waitFor({state:'hidden'});
  const path = (await read()).match(/\(([^)]*sketch-[\w-]+\.png)\)/)[1];
  await show('edit-diagram',{id:path.split('/').at(-1).slice(0,-4),relPath:path});
  await canvas.waitFor();
  await page.waitForTimeout(650);
  await saveDrawing.click();
  await canvas.waitFor({state:'hidden'});
  assert.ok(!(await read()).includes(path));
  assert.equal((await read()).split('](\u005fassets/sketch-').length,2);
  console.log('Sketch retry and new file on edit OK');
  await main.click();
  await press('Enter');
  await page.keyboard.type('/diagram',{delay:80});
  await page.waitForTimeout(450);
  await press('Enter');
  const frame = page.locator('.yada-modal-overlay iframe');
  await frame.waitFor({timeout:12000});
  await page.locator('.yada-modal-close-btn').click();
  await page.locator('dialog button').first().click();
  const sendDiagram = ()=>page.frameLocator('.yada-modal-overlay iframe').locator('body').evaluate(()=>{
    const previewDataUri = document.createElement('canvas').toDataURL();
    parent.postMessage({type:'SAVE_DIAGRAM',payload:{
      previewDataUri, logicalJson:{nodes:[],edges:[]},visualJson:{},aiSummary:'YADA_SAMPLE'
    }},'*');
  });
  await failWrite();
  await sendDiagram();
  await alert.waitFor();
  assert.ok(await page.evaluate(()=>window.failed));
  assert.ok(await frame.isVisible());
  await sendDiagram();
  await frame.waitFor({state:'hidden'});
  assert.equal((await read()).split('YADA_SAMPLE').length,2);
  console.log('YADA iframe protocol, close and retry OK');
  await page.getByText('HAN Asistanı',{exact:true}).first().click();
  const box = page.locator('[data-chat] textarea');
  await box.fill('RESTORE_THIS');
  await box.press('Enter');
  await page.waitForFunction(()=>document.querySelector('[data-chat] textarea')?.value==='RESTORE_THIS');
  console.log('Chat failure recovery OK');
  const chat = page.locator('[data-chat]');
  const picker = chat.locator('button').filter({has:page.locator('.lucide-chevron-down')}).first();
  await chat.locator('[title="Yeni Sohbet"]').first().click();
  assert.equal(await box.inputValue(),'');
  await box.fill('SECOND');
  await picker.click();
  const old = chat.locator('div.group').filter({has:page.locator('[title="Oturumu Sil"]')}).filter({hasText:'RESTORE_THIS'}).last();
  await old.click({position:{x:15,y:10}});
  assert.equal(await box.inputValue(),'RESTORE_THIS');
  let confirmed = false;
  page.once('dialog', async prompt=>{confirmed = true; await prompt.dismiss();});
  await chat.locator('[title="Sohbeti Temizle"]').click();
  assert.ok(confirmed);
  assert.equal(await box.inputValue(),'RESTORE_THIS');
  console.log('Session isolation and cancel clear OK');
  await show('edit-code-block',{code:''});
  await code.click();
  await page.keyboard.insertText('STALE');
  await page.evaluate(async()=>{
    const get = req=>new Promise(resolve=>{req.onsuccess=()=>resolve(req.result);});
    const db = await get(indexedDB.open('han_notes_db'));
    const store = db.transaction('notes','readwrite').objectStore('notes');
    const row = (await get(store.getAll())).find(r=>r.content.includes('HAN_TARGET'));
    await get(store.put({...row,content:row.content+'\nEXTERNAL'}));
    db.close();
  });
  await press('Control+s');
  await alert.waitFor();
  assert.match(await code.innerText(),/STALE/);
  assert.ok((await read()).endsWith('EXTERNAL'));
  await discard();
  console.log('External change conflict OK');
  assert.deepEqual(errors,[]);
} catch(e) {
  console.error(errors,await page.locator('[role=alert],dialog').allTextContents(),await page.evaluate(()=>window.failed));
  throw e;
} finally {
  await browser.close();
  await server?.close();
}
