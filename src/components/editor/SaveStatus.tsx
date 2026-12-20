import { useUiStore } from '@/store/uiStore';
import { useNoteStore } from '@/store/noteStore';
import { discardFailedDraft, flushDraft, useEditorDraft } from '@/store/editorDraft';

export function SaveStatus({ compact = false }: { compact?: boolean }) {
  const tr = useUiStore(s => s.language === 'tr');
  const status = useEditorDraft(s => s.status);
  if (status === 'idle') return null;
  if (status === 'saved' || status === 'saving') {
    if (!compact) return null;
    const label = status === 'saved'
      ? (tr ? 'Cihaza kaydedildi' : 'Saved on device')
      : (tr ? 'Kaydediliyor…' : 'Saving…');
    return <span title={label} aria-label={label} className="shrink-0 text-[11px] text-gray-500 dark:text-gray-400"><span className="hidden xl:inline">{label}</span><span className="xl:hidden">{status === 'saved' ? '✓' : '…'}</span></span>;
  }
  if (compact) return null;
  function download() {
    const draft = useEditorDraft.getState().pending;
    if (!draft) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([draft.text], { type: 'text/markdown' }));
    link.download = draft.id.split('/').pop() + '-draft.md';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }
  return (
    <div role="alert" className="flex flex-wrap gap-3 px-4 py-2 text-sm bg-amber-100 text-amber-950">
      {status === 'conflict'
        ? (tr ? 'Not başka yerde değişti. Taslağın bu sekmede.' : 'Note changed elsewhere. Draft kept in this tab.')
        : (tr ? 'Kaydedilemedi. Taslağın bu sekmede.' : 'Save failed. Draft kept in this tab.')}
      <button className="underline" onClick={download}>{tr ? 'Taslağı indir' : 'Download draft'}</button>
      <button className="underline" onClick={() => void flushDraft()}>{tr ? 'Tekrar dene' : 'Retry'}</button>
      <button className="underline" onClick={() => {
        if (!window.confirm(tr ? 'Kaydedilmemiş taslak silinsin mi?' : 'Discard unsaved draft?')) return;
        discardFailedDraft();
        void useNoteStore.getState().refreshCurrentNote();
      }}>{tr ? 'Taslağı bırak ve yeniden yükle' : 'Discard draft and reload'}</button>
    </div>
  );
}
