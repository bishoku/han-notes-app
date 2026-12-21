import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eventBus } from '@/lib/eventBus';
import { NoteConflict } from '@/services/storage/checkedWrite';
import { discardFailedDraft, flushDraft, stageDraft, useEditorDraft } from '../editorDraft';
import { invalidateNoteReads, useNoteStore } from '../noteStore';

const io = vi.hoisted(() => ({
  readNote: vi.fn(async (id: string) => id),
  writeChecked: vi.fn(async (_id: string, text: string, _expected: string) => text + ' timestamp'),
  getBacklinks: vi.fn(async () => []),
}));
vi.mock('@/services/storage', () => ({ storage: io }));
vi.mock('@/store/graphStore', () => ({ useGraphStore: { getState: () => ({ updateNoteContent: vi.fn() }) } }));
vi.mock('@/store/aiStore', () => ({
  useAiStore: { getState: () => ({ settings: { enabled: false }, syncActiveNoteSession: vi.fn() }) },
}));
vi.mock('@/store/uiStore', () => ({ useUiStore: { getState: () => ({ closePdfSplitReader: vi.fn() }) } }));
vi.mock('@/store/gitStore', () => ({
  useGitStore: { getState: () => ({ refreshStatus: async () => {}, createSnapshot: vi.fn() }) },
}));
vi.mock('@/services/ai/indexingCoordinator', () => ({ indexingCoordinator: { flushPendingNotes: vi.fn(async () => {}) } }));
vi.mock('@/services/sync/syncStorageAdapter', () => ({ syncStorageAdapter: {} }));

const state = useNoteStore.getState;

beforeEach(async () => {
  vi.useFakeTimers();
  useNoteStore.setState({ currentNoteId: null, currentNoteContent: '' });
  await state().selectNote('a');
  vi.clearAllMocks();
});
afterEach(() => {
  invalidateNoteReads();
  discardFailedDraft();
  vi.useRealTimers();
});

describe('editor and storage boundary', () => {
  it('does not reload on reselect or accept a delayed refresh over a newer save', async () => {
    let finish!: (text: string) => void;
    io.readNote.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const reload = state().refreshCurrentNote();
    stageDraft('a', 'AA BB', state().updateNote);
    await state().selectNote('a');
    eventBus.emit('note:reloaded', { noteId: 'a', content: 'stale' });
    expect(useEditorDraft.getState().pending?.text).toBe('AA BB');
    expect(io.readNote).toHaveBeenCalledTimes(1);
    await flushDraft();
    finish('older');
    await reload;
    expect(state().currentNoteContent).toBe('AA BB');
    stageDraft('a', 'AA BB CC', state().updateNote);
    await flushDraft();
    expect(io.writeChecked).toHaveBeenLastCalledWith('a', 'AA BB CC', 'AA BB timestamp');
    await vi.advanceTimersByTimeAsync(2500);
    expect(state().currentNoteContent).toBe('AA BB CC');
  });

  it('keeps the active document if navigation would abandon a conflict', async () => {
    io.writeChecked.mockRejectedValueOnce(new NoteConflict());
    stageDraft('a', 'mine', state().updateNote);
    await state().selectNote('b');
    expect(state().currentNoteId).toBe('a');
    expect(useEditorDraft.getState().pending?.text).toBe('mine');
    expect(io.readNote).not.toHaveBeenCalled();
  });

  it('keeps the last navigation request when earlier reads finish late', async () => {
    let finish!: (text: string) => void;
    io.readNote.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const slow = state().selectNote('b');
    await Promise.resolve();
    await state().selectNote('c');
    finish('stale b');
    await slow;
    expect(state().currentNoteId).toBe('c');
    expect(state().currentNoteContent).toBe('c');
  });

  it('saves edits made during navigation before changing notes', async () => {
    let finish!: (text: string) => void;
    io.readNote.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const switching = state().selectNote('b');
    await Promise.resolve();
    stageDraft('a', 'last', state().updateNote);
    finish('b');
    await switching;
    expect(io.writeChecked).toHaveBeenCalledWith('a', 'last', 'a');
    expect(state().currentNoteId).toBe('b');
    expect(state().currentNoteContent).toBe('b');
  });
});
