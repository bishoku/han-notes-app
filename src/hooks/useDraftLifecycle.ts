import { useEffect } from 'react';
import { flushDraft, hasDraft } from '@/store/editorDraft';

// Keep the unload guard active even when a failed draft outlives its route.
export function useDraftLifecycle() {
  useEffect(() => {
    const flush = () => { void flushDraft(); };
    const onHidden = () => { if (document.visibilityState === 'hidden') flush(); };
    const onLeave = (event: BeforeUnloadEvent) => {
      if (!hasDraft()) return;
      flush();
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('han-flush-note-save', flush);
    window.addEventListener('beforeunload', onLeave);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('han-flush-note-save', flush);
      window.removeEventListener('beforeunload', onLeave);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onHidden);
      flush();
    };
  }, []);
}
