import { useEffect, useRef, useState } from 'react';
import { Check, Copy, LoaderCircle, Plus, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { useNoteStore } from '@/store/noteStore';
import { appendResponse } from './appendResponse';

type ActionProps = {
  icon: LucideIcon;
  label: string;
  busy: string;
  success: string;
  failure: string;
  run: () => Promise<string | void>;
};

function Action({ icon, label, busy, success, failure, run }: ActionProps) {
  const [state, setState] = useState<'idle' | 'busy' | 'success' | 'error'>('idle');
  const [result, setResult] = useState('');
  const locked = useRef(false);

  useEffect(() => {
    if (state !== 'success' && state !== 'error') return;
    const timer = setTimeout(() => {
      locked.current = false;
      setState('idle');
    }, state === 'success' ? 2500 : 6500);
    return () => clearTimeout(timer);
  }, [state]);

  async function handleClick() {
    if (locked.current) return;
    locked.current = true;
    setState('busy');
    try {
      const message = await run();
      setResult(message || success);
      setState('success');
    } catch {
      locked.current = false;
      setState('error');
    }
  }

  const Icon = { idle: icon, busy: LoaderCircle, success: Check, error: TriangleAlert }[state];
  const text = { idle: label, busy, success: result, error: failure }[state];
  return (
    <>
      <button
        type="button"
        disabled={state === 'busy' || state === 'success'}
        onClick={handleClick}
        className={cn(
          'inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors enabled:cursor-pointer',
          state === 'success' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200'
            : state === 'error' ? 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200'
            : 'bg-black/5 text-gray-700 enabled:hover:bg-black/10 dark:bg-white/5 dark:text-gray-200 dark:enabled:hover:bg-white/10',
        )}
      >
        <Icon aria-hidden="true" size={13} className={cn('shrink-0', state === 'busy' && 'motion-safe:animate-spin')} />
        {text}
      </button>
      <span role="status" className="sr-only">{state === 'idle' ? '' : text}</span>
    </>
  );
}

export function ResponseActions({ noteId, content }: { noteId: string | null; content: string }) {
  const { t } = useTranslation();
  return (
    <div className="relative mt-2 flex flex-wrap items-center gap-1.5 border-t border-gray-200/50 pt-2 dark:border-zinc-700/50">
      {noteId && (
        <Action
          icon={Plus}
          label={t('aiInsertIntoNote')}
          busy={t('aiAdding')}
          success={t('aiAdded')}
          failure={t('aiAddFailed')}
          run={async () => {
            const result = await appendResponse(useNoteStore.getState(), noteId, content);
            if (result === 'present') return t('aiAlreadyAdded');
          }}
        />
      )}
      <Action
        icon={Copy}
        label={t('aiCopyResponse')}
        busy={t('aiCopying')}
        success={t('aiThoughtCopied')}
        failure={t('aiCopyFailed')}
        run={() => navigator.clipboard.writeText(content)}
      />
    </div>
  );
}
