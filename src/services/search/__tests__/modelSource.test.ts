import { expect, it, vi } from 'vitest';
import lock from '../../../../scripts/models.lock.json';
import { searchModels } from '../../ai/searchModels';

vi.mock('@xenova/transformers', () => ({
  env: { backends: { onnx: { wasm: {} } } },
  pipeline: vi.fn(async () => ({})),
}));

it('ships a verified quantized model for each picker option', () => {
  expect(lock.models.map(m => m.id).sort()).toEqual(searchModels.map(m => m.id).sort());
  for (const model of lock.models) {
    expect(model.files['onnx/model_quantized.onnx']).toMatch(/^[a-f0-9]{64}$/);
  }
});

it('keeps the browser cache and never enables a remote model fallback', async () => {
  vi.stubGlobal('self', { location: { href: 'https://example.org/assets/worker.js' }, postMessage: vi.fn() });
  try {
    await import('../../ai/embedding.worker');
    const { env, pipeline } = await import('@xenova/transformers');
    expect(env).toMatchObject({ allowLocalModels: true, allowRemoteModels: false, useBrowserCache: true });
    const init = (modelName: string) => self.onmessage!(new MessageEvent('message', { data: { type: 'INIT', modelName } }));
    await init('unknown/model');
    expect(pipeline).not.toHaveBeenCalled();
    await init(searchModels[1].id);
    expect(pipeline).toHaveBeenCalledWith('feature-extraction', searchModels[1].id,
      expect.objectContaining({ local_files_only: true, quantized: true }));
  } finally {
    vi.unstubAllGlobals();
  }
});
