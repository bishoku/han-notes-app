import { flushDraft, stageDraft, useEditorDraft } from '@/store/editorDraft';
import type { useNoteStore } from '@/store/noteStore';

type Note = Pick<ReturnType<typeof useNoteStore.getState>, 'currentNoteId' | 'currentNoteContent' | 'updateNote'>;

export async function appendResponse(note: Note, noteId: string, content: string) {
  const { pending, status } = useEditorDraft.getState();
  if (note.currentNoteId !== noteId || (pending && pending.id !== noteId)) {
    throw new Error('The active note changed');
  }
  if (status === 'conflict' || status === 'error') {
    throw new Error('Resolve the unsaved draft first');
  }

  const text = pending?.text ?? note.currentNoteContent;
  // A second click can also arrive after the drawer has been reopened.
  const present = text === content || text.endsWith('\n\n' + content);
  if (!present) {
    stageDraft(noteId, (text ? text + '\n\n' : '') + content, note.updateNote);
  }
  if (!await flushDraft()) throw new Error('Failed to save the response');
  return present ? 'present' : 'added';
}
