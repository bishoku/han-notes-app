import { create } from 'zustand';
import { NoteConflict } from '@/services/storage/checkedWrite';
import { eventBus } from '@/lib/eventBus';

interface Draft {
  id: string;
  text: string;
  write: (text: string, id: string) => Promise<void>;
}

interface DraftState {
  pending: Draft | null;
  status: 'idle' | 'saving' | 'saved' | 'conflict' | 'error';
}

// There is one editing surface. Keep its revision alive across route unmounts.
// A draft object is an immutable revision, even for an undo to identical text.
export const useEditorDraft = create<DraftState>(() => ({ pending: null, status: 'idle' }));
let delay: ReturnType<typeof setTimeout> | undefined;
let deadline: ReturnType<typeof setTimeout> | undefined;
let writing: Promise<boolean> | undefined;
let revision = 0;

export function draftRevision() { return revision; }
export function hasDraft() { return !!useEditorDraft.getState().pending; }

function cancelTimers() {
  clearTimeout(delay);
  clearTimeout(deadline);
  delay = deadline = undefined;
}

export function stageDraft(id: string, text: string, write: Draft['write']) {
  const { pending, status } = useEditorDraft.getState();
  if (pending && pending.id !== id) throw new Error('Flush the previous note before editing');
  revision++;
  const blocked = status === 'conflict' || status === 'error';
  useEditorDraft.setState({ pending: { id, text, write }, status: blocked ? status : 'saving' });
  if (blocked) return;
  clearTimeout(delay);
  delay = setTimeout(saveCheckpoint, 400);
  deadline ??= setTimeout(saveCheckpoint, 2000);
}

async function writeRevision(draft: Draft): Promise<boolean> {
  try {
    await draft.write(draft.text, draft.id);
  } catch (error) {
    cancelTimers();
    useEditorDraft.setState({ status: error instanceof NoteConflict ? 'conflict' : 'error' });
    return false;
  }
  if (useEditorDraft.getState().pending === draft) {
    useEditorDraft.setState({ pending: null, status: 'saved' });
  }
  return true;
}

// A checkpoint writes one revision. Keystrokes during slow I/O keep their
// own debounce window instead of creating a chain of writes per character.
async function saveCheckpoint(): Promise<boolean> {
  if (writing && !await writing) return false;
  const draft = useEditorDraft.getState().pending;
  if (!draft) return true;
  if (!writing) {
    cancelTimers();
    writing = writeRevision(draft).finally(() => { writing = undefined; });
  }
  return writing;
}

export async function flushDraft(): Promise<boolean> {
  while (hasDraft()) {
    if (!await saveCheckpoint()) return false;
  }
  return true;
}

export function discardFailedDraft() {
  if (writing || !['conflict', 'error'].includes(useEditorDraft.getState().status)) return;
  revision++;
  cancelTimers();
  useEditorDraft.setState({ pending: null, status: 'idle' });
}

export async function requireSavedDraft() {
  eventBus.emit('note:flush-save');
  if (!await flushDraft()) throw new Error('Unsaved editor changes');
}
