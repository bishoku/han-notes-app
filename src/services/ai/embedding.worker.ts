import { searchModel, searchModels } from './searchModels';
import { pipeline, env } from '@xenova/transformers';

import simd from '@xenova/transformers/dist/ort-wasm-simd.wasm?url';
import wasm from '@xenova/transformers/dist/ort-wasm.wasm?url';

env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.wasmPaths = {
  'ort-wasm-simd.wasm': new URL(simd, self.location.href).href,
  'ort-wasm.wasm': new URL(wasm, self.location.href).href,
};
env.localModelPath = `${import.meta.env.BASE_URL}models/`;
// Transformers.js looks up the local URL, then its legacy Hub cache key.
// Keep that read-only cache lookup so existing downloads still work offline.
env.allowLocalModels = true;
env.allowRemoteModels = false;
env.useBrowserCache = true;

let embedder: Promise<any> | null = null;
let currentModelName: string | null = null;
function getEmbedder(name: string = searchModels[0].id) {
  const spec = searchModel(name);
  if (!spec) throw new Error('Unknown model');
  if (embedder && currentModelName !== name) throw new Error('Model changed');
  if (!embedder) {
    currentModelName = name;
    embedder = pipeline('feature-extraction', name, {
      quantized: true,
      local_files_only: true,
      progress_callback: (p: any) => {
        if (typeof p.progress === 'number') self.postMessage({
          type: 'MODEL_DOWNLOAD_PROGRESS', file: p.file, progress: Math.round(p.progress),
        });
      },
    }).then(model => {
      self.postMessage({ type: 'READY', loadedModel: name });
      return model;
    }).catch(error => {
      embedder = null;
      throw error;
    });
  }
  return embedder;
}

self.onmessage = async (e: MessageEvent) => {
  const { type, id, texts, text, modelName } = e.data;

  try {
    if (type === 'INIT') {
      await getEmbedder(modelName);
      self.postMessage({ type: 'INIT_DONE', id, loadedModel: currentModelName });
    } else if (type === 'EMBED_BATCH') {
      const model = await getEmbedder(modelName);
      const useE5Prefix = searchModel(currentModelName ?? '')?.e5;
      const results: number[][] = [];

      for (let i = 0; i < texts.length; i++) {
        const inputText = useE5Prefix ? `passage: ${texts[i]}` : texts[i];
        const output = await model(inputText, { pooling: 'mean', normalize: true });
        results.push(Array.from(output.data as Float32Array));
      }

      self.postMessage({ type: 'EMBED_BATCH_DONE', id, vectors: results, loadedModel: currentModelName });
    } else if (type === 'EMBED_QUERY') {
      const model = await getEmbedder(modelName);
      const useE5Prefix = searchModel(currentModelName ?? '')?.e5;
      const inputText = useE5Prefix ? `query: ${text}` : text;
      const output = await model(inputText, { pooling: 'mean', normalize: true });
      const vector = Array.from(output.data as Float32Array);

      self.postMessage({ type: 'EMBED_QUERY_DONE', id, vector, loadedModel: currentModelName });
    } else if (type === 'UNLOAD') {
      embedder = null;
      currentModelName = null;
      self.postMessage({ type: 'UNLOADED' });
    }
  } catch (err: any) {
    self.postMessage({ type: 'ERROR', id, error: err?.message || String(err) });
  }
};
