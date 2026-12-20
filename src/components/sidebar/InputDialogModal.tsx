import { useDialogDraft } from '@/hooks/useDialogDraft';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { ModalShell } from '@/components/ui/ModalShell';

export interface InputDialogState {
  title: string;
  placeholder: string;
  defaultValue?: string;
  onConfirm: (val: string) => void | Promise<void>;
}

export const InputDialogModal: React.FC<{
  dialog: InputDialogState | null;
  onClose: () => void;
}> = ({ dialog, onClose }) => {
  const { t } = useTranslation();

  const [value, setValue] = React.useState('');
  const input = React.useRef<HTMLInputElement>(null);
  React.useLayoutEffect(() => setValue(dialog?.defaultValue || ''), [dialog]);
  const guard = useDialogDraft({
    open: !!dialog, dirty: value !== (dialog?.defaultValue || ''), close: onClose,
    save: async () => {
      if (!dialog || !value.trim()) {
        input.current?.focus();
        return false;
      }
      if (/[/\\]/.test(value) || /^\.{1,2}$/.test(value.trim())) {
        input.current?.setCustomValidity(t('invalidDraftName'));
        input.current?.reportValidity();
        return false;
      }
      await dialog.onConfirm(value.trim());
    },
  });
  return (
    <ModalShell surfaceRef={guard.root} busy={guard.blocked} closeOnBackdropClick={false} closeOnEscape={false}
      isOpen={!!dialog}
      onClose={onClose}
      maxWidthClass="max-w-xs"
      titleId="input-dialog-title"
      className="p-4 flex flex-col gap-3"
    >
      {guard.feedback}
      {dialog && (
        <>
          <h3 id="input-dialog-title" className="text-sm font-semibold text-gray-900 dark:text-gray-100">
            {dialog.title}
          </h3>
          <form
            onSubmit={e => { e.preventDefault(); guard.save(); }}
          >
            <input
              autoFocus
              name="dialogInput"
              ref={input} value={value} onChange={e => { e.target.setCustomValidity(''); setValue(e.target.value); }}
              placeholder={dialog.placeholder}
              className="w-full px-3 py-2.5 sm:py-2 text-sm sm:text-xs bg-gray-50 dark:bg-zinc-800 border border-mac-borderLight dark:border-mac-borderDark rounded-xl focus:outline-none focus:ring-2 focus:ring-mac-accent mb-4 text-gray-900 dark:text-gray-100"
            />
            <div className="flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={guard.requestClose}
                className="min-h-[38px] px-3.5 py-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 text-gray-600 dark:text-gray-400 active:scale-95 transition-all cursor-pointer"
              >
                {t('cancel')}
              </button>
              <button
                disabled={!value.trim()} type="submit"
                className="min-h-[38px] px-4 py-2 bg-mac-accent text-white rounded-xl font-medium hover:bg-blue-600 active:scale-95 transition-all shadow-xs cursor-pointer"
              >
                {t('ok')}
              </button>
            </div>
          </form>
        </>
      )}
    </ModalShell>
  );
};

