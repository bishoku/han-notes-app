import { afterEach, describe, expect, it, vi } from 'vitest';
import { discardFailedDraft, flushDraft, hasDraft, stageDraft, useEditorDraft } from '../editorDraft';
import { NoteConflict, stampNote } from '@/services/storage/checkedWrite';

afterEach(() => {
  vi.useRealTimers();
  discardFailedDraft();
});

describe('editor persistence', () => {
  it('serializes writes and coalesces newer revisions without clearing them on old success', async () => {
    let resolve!: () => void;
    const first = new Promise<void>(done => { resolve = done; });
    const write = vi.fn(async (_text: string) => {}).mockReturnValueOnce(first);
    stageDraft('a', 'AA', write);
    const done = flushDraft();
    stageDraft('a', 'AA BB', write);
    stageDraft('a', 'AA BB CC', write);
    const secondFlush = flushDraft();
    expect(write).toHaveBeenCalledTimes(1);
    expect(useEditorDraft.getState().pending?.text).toBe('AA BB CC');
    resolve();
    expect(await Promise.all([done, secondFlush])).toEqual([true, true]);
    expect(write.mock.calls.map(([text]) => text)).toEqual(['AA', 'AA BB CC']);
    expect(hasDraft()).toBe(false);
  });

  it('checkpoints continuous typing and flushes after a pause', async () => {
    vi.useFakeTimers();
    const write = vi.fn(async () => {});
    for (let i = 0; i < 10; i++) {
      stageDraft('a', String(i), write);
      await vi.advanceTimersByTimeAsync(200);
    }
    expect(write).toHaveBeenCalledExactlyOnceWith('9', 'a');
    stageDraft('a', 'last', write);
    await vi.advanceTimersByTimeAsync(400);
    expect(write).toHaveBeenLastCalledWith('last', 'a');
    expect(hasDraft()).toBe(false);
  });

  it('does not write every keystroke after a slow checkpoint', async () => {
    vi.useFakeTimers();
    let resolve!: () => void;
    const write = vi.fn(async () => {}).mockReturnValueOnce(new Promise<void>(done => { resolve = done; }));
    stageDraft('a', 'a', write);
    await vi.advanceTimersByTimeAsync(400);
    stageDraft('a', 'ab', write);
    resolve();
    await vi.advanceTimersByTimeAsync(200);
    expect(write).toHaveBeenCalledTimes(1);
    stageDraft('a', 'abc', write);
    await vi.advanceTimersByTimeAsync(400);
    expect(write).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenLastCalledWith('abc', 'a');
  });

  it('preserves a conflicting draft and blocks a different document', async () => {
    const write = vi.fn(async () => { throw new NoteConflict(); });
    stageDraft('a', 'keep', write);
    expect(await flushDraft()).toBe(false);
    expect(useEditorDraft.getState().status).toBe('conflict');
    expect(() => stageDraft('b', 'other', write)).toThrow();
    expect(useEditorDraft.getState().pending?.text).toBe('keep');
  });

  it('allows recovery after an aborted write', async () => {
    const write = vi.fn(async () => {}).mockRejectedValueOnce(new Error('abort'));
    stageDraft('a', 'keep', write);
    expect(await flushDraft()).toBe(false);
    expect(useEditorDraft.getState().status).toBe('error');
    expect(await flushDraft()).toBe(true);
    expect(write).toHaveBeenLastCalledWith('keep', 'a');
  });
});

describe('preserving existing notes', () => {
  it('retains nested fields, comments, line endings and body', () => {
    const doc = '---\r\n# test\r\ncreated_at: old\r\ncustom:\r\n  a: 1\r\nupdated_at: 2022-01-01T12:00:00Z # note\r\n---\r\nbody';
    expect(stampNote(doc, 'new')).toBe(doc.replace('2022-01-01T12:00:00Z', 'new'));
  });
  it.each(['---\nunfinished', 'plain\n---\ntext', '', '---hello'])('does not stamp %j', text => {
    expect(stampNote(text)).toBe(text);
  });
});
