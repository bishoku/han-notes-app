import { useRef, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

export function LeavePrompt({ back, discard, save, label }: {
  back: () => void; discard: () => void; save?: () => void; label?: string;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return createPortal(
    <dialog ref={ref} aria-label={t('draftTitle')} onCancel={e => { e.preventDefault(); back(); }}
      className="m-auto max-w-[min(92vw,28rem)] rounded-2xl bg-white p-5 text-gray-900 shadow-xl backdrop:bg-black/50 dark:bg-zinc-900 dark:text-white">
      <h2 className="font-semibold">{t('draftTitle')}</h2>
      <p className="mt-2 mb-5 text-sm">{t('draftWarning')}</p>
      <div className="flex flex-wrap gap-2 text-sm">
        <button type="button" className="rounded-lg px-3 py-2 bg-gray-500/15" onClick={back}>{t('draftBack')}</button>
        <button type="button" className="rounded-lg px-3 py-2 text-red-600 dark:text-red-400" onClick={discard}>{t('draftDiscard')}</button>
        {save && <button type="button" className="rounded-lg px-3 py-2 bg-mac-accent text-white" onClick={save}>{label || t('save')}</button>}
      </div>
    </dialog>, document.body);
}
