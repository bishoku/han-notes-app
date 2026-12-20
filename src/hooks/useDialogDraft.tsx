import { LeavePrompt } from '@/components/ui/LeavePrompt';
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { showToast } from '@/store/toastStore';

export class DialogFailure extends Error {}

type Save = () => Promise<void | boolean> | void | boolean;
type Options = {
  open: boolean;
  dirty: boolean;
  close: () => void;
  save?: Save;
  busy?: boolean;
  escape?: () => void;
  saveLabel?: string;
};
const stack: symbol[] = [];
export function hasEditorDialog() { return stack.length > 0; }

export function useChanged(value: unknown) {
  const valueKey = JSON.stringify(value);
  return useRef(valueKey).current !== valueKey;
}

// Only holds UI state for the mounted dialog. Never serialize the form values.
export function useDialogDraft(options: Options) {
  const { t } = useTranslation();
  const { open, dirty, close, save, busy, escape, saveLabel } = options;
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState('');
  const lock = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const blocked = busy || saving;
  function requestClose() {
    if (lock.current || busy) return;
    if (dirty || failed) setConfirm(true);
    else close();
  }
  async function commit(action = save) {
    if (!action || lock.current || busy) return;
    lock.current = true;
    setConfirm(false);
    setSaving(true);
    setFailed('');
    try {
      if (await action() !== false) close();
    } catch (error) {
      setFailed(error instanceof DialogFailure ? error.message : t('draftSaveError'));
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  const latest = useRef({ requestClose, commit, escape, confirm, dirty:dirty || !!failed, blocked, save });
  useLayoutEffect(() => {
    latest.current = { requestClose, commit, escape, confirm, dirty:dirty || !!failed, blocked, save };
  });
  useLayoutEffect(() => {
    if (!open) {
      setConfirm(false);
      setFailed('');
      return;
    }
    const id = Symbol();
    stack.push(id);
    const previous = document.activeElement;
    const url = location.href;
    const state = history.state;
    const top = () => stack.at(-1) === id;
    const keys = (event: KeyboardEvent) => {
      if (!top() || event.isComposing || event.defaultPrevented) return;
      const current = latest.current;
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (event.key === 'Tab' && !current.confirm && root.current) {
        const controls = Array.from(root.current.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select, [contenteditable=true], [tabindex="0"], a[href]'
        )).filter(el => el.tabIndex >= 0 && el.getClientRects().length);
        const edge = event.shiftKey ? controls[0] : controls.at(-1);
        if (controls.length && (document.activeElement === edge || !root.current.contains(document.activeElement))) {
          event.preventDefault();
          (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
        }
        return;
      }
      if (event.key !== 'Escape' && !(mod && ['s','enter','n','k',',','\\','e'].includes(key))) return;
      if (event.key === 'Escape' && !current.confirm &&
          root.current?.querySelector('.cm-tooltip-autocomplete, .excalidraw .excalidraw-wysiwyg')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      if (event.key === 'Escape') {
        if (current.confirm) setConfirm(false);
        else (current.escape ?? current.requestClose)();
      } else if ((key === 's' || key === 'enter') && current.save) {
        void current.commit();
      }
    };
    const leave = (event: BeforeUnloadEvent) => {
      if (latest.current.dirty || latest.current.blocked) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    const navigate = (event: Event) => {
      if (!top() || location.href === url) return;
      event.stopImmediatePropagation();
      history.replaceState(state, '', url);
      latest.current.requestClose();
    };
    window.addEventListener('keydown', keys, true);
    window.addEventListener('beforeunload', leave);
    window.addEventListener('popstate', navigate, true);
    return () => {
      stack.splice(stack.indexOf(id), 1);
      window.removeEventListener('keydown', keys, true);
      window.removeEventListener('beforeunload', leave);
      window.removeEventListener('popstate', navigate, true);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open]);

  const feedback = open && <>
    {confirm && <LeavePrompt back={() => setConfirm(false)} discard={() => { setConfirm(false); close(); }}
      save={save ? () => void commit() : undefined} label={saveLabel} />}
    {(failed || saving) && createPortal(
      <div role={failed ? 'alert' : 'status'} className="fixed z-[9999] top-3 inset-x-3 mx-auto w-fit max-w-[90vw] rounded-xl bg-zinc-900 text-white text-sm shadow-xl p-3">
        {failed || t('draftSaving')}
        {failed && <button type="button" className="ml-3 underline" onClick={() => setFailed('')}>{t('close')}</button>}
      </div>, document.body)}
  </>;
  return { root, requestClose, commit, feedback, blocked, save: () => void commit(),
    copyFailed: () => showToast(t('aiCopyFailed'), { type: 'error' }) };
}
