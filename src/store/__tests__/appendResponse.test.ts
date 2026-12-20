import { afterEach, expect, it, vi } from 'vitest';
import { appendResponse } from '@/components/ai/appendResponse';
import { discardFailedDraft, flushDraft, stageDraft, useEditorDraft } from '../editorDraft';

afterEach(() => {
  discardFailedDraft();
});

it('appends once to the latest draft even when clicked again during a save', async () => {
  const updateNote = vi.fn(async () => {});
  const note = { currentNoteId: 'a', currentNoteContent: 'old', updateNote };
  stageDraft('a', 'latest', updateNote);
  const results = await Promise.all([appendResponse(note, 'a', 'answer'), appendResponse(note, 'a', 'answer')]);
  expect(results).toEqual(['added', 'present']);
  expect(updateNote).toHaveBeenCalledExactlyOnceWith('latest\n\nanswer', 'a');
  note.currentNoteContent = 'latest\n\nanswer';
  expect(await appendResponse(note, 'a', 'answer')).toBe('present');
  expect(updateNote).toHaveBeenCalledTimes(1);
});

it('keeps a failed save recoverable without appending another copy', async () => {
  const updateNote = vi.fn(async () => {}).mockRejectedValueOnce(new Error('disk full'));
  const note = { currentNoteId: 'a', currentNoteContent: '', updateNote };
  await expect(appendResponse(note, 'a', 'answer')).rejects.toThrow();
  await expect(appendResponse(note, 'a', 'answer')).rejects.toThrow();
  expect(useEditorDraft.getState().pending?.text).toBe('answer');
  expect(await flushDraft()).toBe(true);
  expect(updateNote).toHaveBeenLastCalledWith('answer', 'a');
});

it('never writes into another note', async () => {
  const updateNote = vi.fn(async () => {});
  const note = { currentNoteId: 'b', currentNoteContent: '', updateNote };
  await expect(appendResponse(note, 'a', 'answer')).rejects.toThrow();
  expect(updateNote).not.toHaveBeenCalled();
});
