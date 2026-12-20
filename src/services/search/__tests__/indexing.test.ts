import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { indexingCoordinator as index } from '../../ai/indexingCoordinator';
import { embeddingService } from '../../ai/embeddingService';
import { vectorStore } from '../../ai/vectorStore';

vi.mock('@/services/storage', () => ({ storage: { readNote: vi.fn() } }));
vi.mock('../../ai/embeddingService', () => ({
  embeddingService: { configure: vi.fn(), unload: vi.fn(), embedTexts: vi.fn() },
}));
vi.mock('../../ai/vectorStore', () => ({
  vectorStore: {
    getActiveWorkspaceId: () => 'test',
    getNoteChunks: vi.fn(async () => []),
    replaceNoteChunks: vi.fn(),
    deleteNoteChunks: vi.fn(async () => {}),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  index.configure('test');
});
afterEach(() => index.configure(''));

function pauseEmbedding() {
  let release!: (value: number[][]) => void;
  const delayed = new Promise<number[][]>(resolve => { release = resolve; });
  const vector = Array(384).fill(0);
  vi.mocked(embeddingService.embedTexts).mockResolvedValue([vector]).mockReturnValueOnce(delayed);
  return () => release([vector]);
}

it('drains newer edits and never commits an outdated embedding', async () => {
  const release = pauseEmbedding();
  const done = index.flushImmediate('a', 'a', 'old');
  await vi.waitFor(() => expect(embeddingService.embedTexts).toHaveBeenCalledOnce());
  index.queueNoteUpdate('a', 'a', 'new');
  release();
  await done;
  expect(vectorStore.replaceNoteChunks).toHaveBeenCalledOnce();
  expect(vi.mocked(vectorStore.replaceNoteChunks).mock.calls[0][1][0].content).toBe('new');
});

it.each(['workspace', 'delete', 'model'])('discards late results after %s change', async change => {
  const release = pauseEmbedding();
  const done = index.flushImmediate('a', 'a', 'old');
  await vi.waitFor(() => expect(embeddingService.embedTexts).toHaveBeenCalledOnce());
  if (change === 'workspace') index.cancelPendingUpdates();
  if (change === 'model') index.configure('different');
  if (change === 'delete') await index.deleteNote('a');
  release();
  await done;
  expect(vectorStore.replaceNoteChunks).not.toHaveBeenCalled();
});

it('embeds identical sections once while retaining both source locations', async () => {
  vi.mocked(embeddingService.embedTexts).mockResolvedValue([Array(384).fill(1)]);
  await index.flushImmediate('a', 'a', '# Test\nbody\n# Test\nbody');
  expect(embeddingService.embedTexts).toHaveBeenCalledExactlyOnceWith(['# Test\nbody']);
  const chunks = vi.mocked(vectorStore.replaceNoteChunks).mock.calls[0][1];
  expect(chunks.map(c => c.lineNumber)).toEqual([0, 2]);
  vi.mocked(vectorStore.getNoteChunks).mockResolvedValueOnce(chunks);
  await index.flushImmediate('a', 'a', '# Test\nbody\n# Test\nbody');
  expect(vectorStore.replaceNoteChunks).toHaveBeenCalledOnce();
  expect(embeddingService.embedTexts).toHaveBeenCalledOnce();
});

it('reconciles added, changed, removed and unreadable notes without touching unchanged ones', async () => {
  const before = new Map([['a', 'same'], ['b', 'old'], ['c', 'removed'], ['d', 'unreadable']]);
  const after = new Map([['a', 'same'], ['b', 'edited'], ['folder/e', 'added']]);
  const notes = ['a', 'b', 'd', 'folder/e'].map(id => ({ id, title: id }));
  vi.mocked(embeddingService.embedTexts).mockImplementation(async texts => texts.map(() => Array(384).fill(1)));
  index.reconcile(notes, after, before);
  await index.flushPendingNotes();
  expect(vectorStore.deleteNoteChunks).toHaveBeenCalledExactlyOnceWith('c');
  expect(vi.mocked(vectorStore.getNoteChunks).mock.calls.flat()).toEqual(['b', 'folder/e']);
  expect(vi.mocked(embeddingService.embedTexts).mock.calls.flat(2)).toEqual(['edited', 'added']);
});

it('reuses a shifted section vector and updates its location without embedding it again', async () => {
  vi.mocked(embeddingService.embedTexts).mockImplementation(async texts => texts.map(() => Array(384).fill(1)));
  await index.flushImmediate('a', 'a', '# A\none\n# B\ntwo');
  const original = vi.mocked(vectorStore.replaceNoteChunks).mock.calls[0][1];
  vi.mocked(vectorStore.getNoteChunks).mockResolvedValueOnce(original);
  vi.mocked(embeddingService.embedTexts).mockClear();
  await index.flushImmediate('a', 'a', '# A\none\nextra\n# B\ntwo');
  expect(embeddingService.embedTexts).toHaveBeenCalledExactlyOnceWith(['# A\none\nextra']);
  const updated = vi.mocked(vectorStore.replaceNoteChunks).mock.calls[1][1];
  expect(updated[1].lineNumber).toBe(3);
  expect(updated[1].vector).toBe(original[1].vector);
});

it('keeps the previous index intact when an embedding fails', async () => {
  vi.mocked(embeddingService.embedTexts).mockRejectedValueOnce(new Error('offline'));
  await index.flushImmediate('a', 'a', 'edited');
  expect(vectorStore.replaceNoteChunks).not.toHaveBeenCalled();
  expect(vectorStore.deleteNoteChunks).not.toHaveBeenCalled();
});

it('waits for a typing pause before starting another batch', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('document', new EventTarget());
  try {
    index.configure('typing-test');
    vi.mocked(embeddingService.embedTexts).mockResolvedValue([Array(384).fill(1)]);
    document.dispatchEvent(new Event('input'));
    const done = index.flushImmediate('a', 'a', 'edit');
    await vi.advanceTimersByTimeAsync(500);
    document.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(500);
    expect(embeddingService.embedTexts).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(600);
    await done;
    expect(vectorStore.replaceNoteChunks).toHaveBeenCalledOnce();
  } finally {
    index.configure('');
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
