/**
 * EditModal.tsx — Shared modal shell used by TaskEditModal and DecisionEditModal.
 * Provides consistent backdrop, container, header, form wrapper, and footer actions.
 */
import React from 'react';
import { useDialogDraft } from '@/hooks/useDialogDraft';
import { requireSavedDraft, useEditorDraft } from '@/store/editorDraft';
import { useWorkspaceStore } from '@/store/workspaceStore';
import { useNoteStore } from '@/store/noteStore';
import { storage } from '@/services/storage';
import { useTranslation } from 'react-i18next';
import { X, Save } from 'lucide-react';
import { ModalShell } from '@/components/ui/ModalShell';

interface EditModalProps {
  dirty: boolean;
  kind: 'task' | 'decision';
  source: { noteId: string; lineNumber: number; content: string };
  /** Icon element for the header */
  icon: React.ReactNode;
  /** Title text for the header */
  title: string;
  /** Primary action button color class (e.g., "bg-mac-accent hover:bg-blue-600" or "bg-purple-600 hover:bg-purple-700") */
  accentClass: string;
  /** Optional left-side footer content (e.g., a checkbox) */
  footerLeft?: React.ReactNode;
  /** Container overflow class — use "overflow-visible" for date pickers that need to overflow */
  overflowClass?: string;
  /** Called with form submit data. Return a promise; modal will show saving state. */
  onSubmit: () => Promise<void>;
  onClose: () => void;
  children: React.ReactNode;
}

export const EditModal: React.FC<EditModalProps> = ({
  dirty, source, kind, icon,
  title,
  accentClass,
  footerLeft,
  overflowClass = 'max-h-[90vh] overflow-y-auto',
  onSubmit,
  onClose,
  children,
}) => {
  const { t } = useTranslation();
  const form = React.useRef<HTMLFormElement>(null);
  const workspace = React.useRef(useWorkspaceStore.getState().activeWorkspaceId);
  const line = React.useRef<Promise<string | undefined> | null>(null);
  React.useLayoutEffect(() => {
    const draft = useEditorDraft.getState().pending;
    const note = useNoteStore.getState();
    const content = draft?.id === source.noteId ? draft.text :
      note.currentNoteId === source.noteId ? note.currentNoteContent : storage.readNote(source.noteId);
    line.current = Promise.resolve(content).then(text => text.split(/\r?\n/)[source.lineNumber]).catch(() => undefined);
  }, [source.noteId, source.lineNumber]);
  const guard = useDialogDraft({
    open: true, dirty, close: onClose,
    save: async () => {
      const input = form.current!.querySelector<HTMLInputElement>('input[type=text]')!;
      input.setCustomValidity(input.value.trim() ? '' : t('draftRequired'));
      if (!form.current!.reportValidity()) return false;
      await requireSavedDraft();
      const original = await line.current;
      if (!original || workspace.current !== useWorkspaceStore.getState().activeWorkspaceId) throw new Error('Missing source');
      const text = await storage.readNote(source.noteId);
      const marker = kind === 'task' ? /^\s*[-*+]\s*\[[ xX]\]/ : /^\s*[-*+]\s*\[[dD]\]/;
      if (!marker.test(original) || text.split(/\r?\n/)[source.lineNumber] !== original ||
          !original.includes(source.content.trim())) throw new Error('Changed source');
      await onSubmit();
    },
  });

  return (
    <ModalShell
      isOpen={true}
      ariaLabel={title}
      surfaceRef={guard.root}
      busy={guard.blocked}
      closeOnBackdropClick={false}
      closeOnEscape={false}
      onClose={guard.requestClose}
      maxWidthClass="max-w-md"
      className={`p-4 sm:p-5 flex flex-col gap-4 select-none ${overflowClass}`}
    >
      {guard.feedback}
      {/* Header */}
      <div className="flex items-center justify-between border-b border-gray-100 dark:border-zinc-800 pb-3 shrink-0">
        <div className="flex items-center gap-2 text-sm font-bold text-gray-900 dark:text-gray-100">
          {icon}
          {title}
        </div>
        <button 
          type="button"
          onClick={guard.requestClose}
          className="min-w-[36px] min-h-[36px] w-9 h-9 flex items-center justify-center rounded-xl hover:bg-black/5 dark:hover:bg-white/5 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 active:scale-95 transition-all cursor-pointer"
          aria-label={t('close')}
        >
          <X size={18} />
        </button>
      </div>

      {/* Form */}
      <form noValidate ref={form} onSubmit={e => { e.preventDefault(); guard.save(); }} className="flex flex-col gap-4 text-xs">
        {children}

        {/* Footer */}
        <div className={`flex items-center ${footerLeft ? 'justify-between' : 'justify-end'} gap-2 pt-2 border-t border-gray-100 dark:border-zinc-800 mt-1`}>
          {footerLeft}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={guard.requestClose}
              className="min-h-[38px] px-3.5 py-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 text-gray-600 dark:text-gray-400 active:scale-95 transition-all cursor-pointer"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={guard.blocked}
              className={`min-h-[38px] flex items-center gap-1.5 px-4.5 py-2 ${accentClass} text-white rounded-xl font-medium transition-all shadow-xs disabled:opacity-50 active:scale-95 cursor-pointer`}
            >
              <Save size={14} /> {t('save')}
            </button>
          </div>
        </div>
      </form>
    </ModalShell>
  );
};

