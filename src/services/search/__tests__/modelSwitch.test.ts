import { afterEach, expect, it, vi } from 'vitest';
import { embeddingService, prepareModel } from '../../ai/embeddingService';
import { searchModels } from '../../ai/searchModels';
import { pack, scan } from '../../ai/vectorScan';

const [mini, small, multi, base] = searchModels;
class FakeWorker {
  onmessage?: (event: { data: unknown }) => void;
  terminate = vi.fn();
  postMessage({ type, id, modelName }: { type: string; id: string; modelName: string }) {
    if (type === 'UNLOAD') return;
    const respond = (data: object) => this.onmessage?.({ data: { id, ...data } });
    if (modelName === small.id) respond({ type: 'ERROR', error: 'offline' });
    else if (type === 'INIT') respond({ type: 'INIT_DONE', loadedModel: modelName });
    else respond({ type: 'EMBED_QUERY_DONE', vector: Array(modelName === base.id ? 768 : 384).fill(1) });
  }
}

afterEach(() => {
  embeddingService.unload();
  vi.unstubAllGlobals();
});

it('keeps the live model on download or dimension failure, then switches on success', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  await prepareModel(mini.id, mini.width, vi.fn());
  const live = embeddingService;
  await expect(prepareModel(small.id, small.width, vi.fn())).rejects.toThrow('offline');
  await expect(prepareModel(multi.id, 768, vi.fn())).rejects.toThrow('Unexpected embedding');
  expect(embeddingService).toBe(live);
  expect(await live.embedQuery('test')).toHaveLength(384);
  await prepareModel(base.id, base.width, vi.fn());
  expect(embeddingService.getLoadedModel()).toBe(base.id);
  expect(live.getLoadedModel()).toBeNull();
});

it('searches mixed-width records even when the first record uses a previous model', () => {
  const rows = searchModels.map(m => ({
    id: m.id, modelKey: m.id, noteId: 'a', heading: '', title: '', hash: '', content: '',
    vector: Array(m.width).fill(1),
  }));
  for (const m of searchModels) {
    const results = scan(pack(rows, m.width), Array(m.width).fill(1), 10, 0, { modelKey: m.id });
    expect(results.map(r => r.chunk.id)).toEqual([m.id]);
  }
});
