import { useLayoutEffect, useRef, type ComponentProps } from 'react';
import CodeMirror, { ExternalChange, type EditorView } from '@uiw/react-codemirror';
import { useEditorDraft } from '@/store/editorDraft';
import { useNoteStore } from '@/store/noteStore';

// Only this component follows each keystroke. The header and navigation
// can use committed snapshots without re-rendering for every character.
export function DraftCodeMirror({ noteId, onCreateEditor, ...props }: ComponentProps<typeof CodeMirror> & { noteId: string }) {
  const draft = useEditorDraft(s => s.pending?.id === noteId ? s.pending.text : undefined);
  const saved = useNoteStore(s => s.currentNoteId === noteId ? s.currentNoteContent : '');
  const text = draft ?? saved;
  const initial = useRef(text);
  const viewRef = useRef<EditorView | null>(null);

  // Do not queue full-document replacements in react-codemirror's typing
  // timeout. A metadata edit or external refresh should map the selection
  // through just the changed span, without echoing it as user input.
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view || useNoteStore.getState().currentNoteId !== noteId) return;
    const before = view.state.doc.toString();
    if (before === text) return;
    const after = text.replace(/\r\n?/g, '\n');
    if (before === after) return;
    let from = 0;
    let end = before.length;
    let nextEnd = after.length;
    while (from < end && from < nextEnd && before[from] === after[from]) from++;
    while (end > from && nextEnd > from && before[end - 1] === after[nextEnd - 1]) {
      end--;
      nextEnd--;
    }
    view.dispatch({
      changes: { from, to: end, insert: after.slice(from, nextEnd) },
      annotations: ExternalChange.of(true),
    });
  }, [noteId, text]);

  return <CodeMirror {...props} value={initial.current} onCreateEditor={(view, state) => {
    viewRef.current = view;
    onCreateEditor?.(view, state);
  }} />;
}
