// Run before Vite. Release archives and the extracted files must match the committed lock.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { cp, copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';

const lock = JSON.parse(await readFile(new URL('./models.lock.json', import.meta.url), 'utf8'));
const base = 'https://github.com/bishoku/han-notes-app/releases/download/' + lock.release;
const assets = 'public';

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}

async function matches(folder, files) {
  for (const [name, hash] of Object.entries(files)) {
    try {
      if (await sha256(join(folder, name)) !== hash) return false;
    } catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
  }
  return true;
}

async function install(model) {
  const folder = join(assets, 'models', model.id);
  if (await matches(folder, model.files)) return;
  const stage = await mkdtemp(join(tmpdir(), 'han-model-'));
  try {
    const archive = join(stage, model.archive);
    console.log('Downloading', model.id, lock.release);
    for (let i = 0; i < 3; i++) {
      try {
        const response = await fetch(base + '/' + model.archive, {signal: AbortSignal.timeout(600000)});
        if (!response.ok) throw new Error('Release asset HTTP ' + response.status);
        await pipeline(response.body, createWriteStream(archive));
        if (await sha256(archive) !== model.sha256) throw new Error('Invalid archive digest for ' + model.id);
        break;
      } catch (error) {
        if (i === 2) throw error;
        await new Promise(resolve => setTimeout(resolve, 2000 * (i + 1)));
      }
    }
    // A Windows drive prefix looks like a remote host to GNU tar.
    execFileSync('tar', ['-xzf', basename(archive)], { cwd: stage });
    if (!await matches(stage, model.files)) throw new Error('Invalid model files for ' + model.id);
    for (const file of Object.keys(model.files)) {
      const dest = join(folder, file);
      await mkdir(dirname(dest), {recursive:true});
      await copyFile(join(stage, file), dest);
    }
  } finally {
    await rm(stage, {recursive:true, force:true});
  }
}

for (const model of lock.models) await install(model);

// Tesseract selects the matching SIMD implementation at runtime. Avoid its CDN defaults.
const ocr = join(assets, 'ocr', 'v7');
await mkdir(ocr, {recursive:true});
for (const file of [
  'tesseract.js/dist/worker.min.js',
  'tesseract.js/dist/worker.min.js.LICENSE.txt',
  'tesseract.js/LICENSE.md',
  'tesseract.js-core/LICENSE',
  ...['', 'simd-', 'relaxedsimd-'].map(type => 'tesseract.js-core/tesseract-core-' + type + 'lstm.wasm.js'),
  ...['tur','eng'].map(lang => '@tesseract.js-data/' + lang + '/4.0.0_best_int/' + lang + '.traineddata.gz')
]) {
  await copyFile(join('node_modules',file),join(ocr,basename(file)));
}

await cp('node_modules/@excalidraw/excalidraw/dist/prod/fonts',
  join(assets, 'excalidraw', 'fonts'), { recursive: true });
