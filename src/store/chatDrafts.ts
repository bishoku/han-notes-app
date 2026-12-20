import { create } from 'zustand';

// Intentionally separate from persisted chat history and search.
export const draftKey = (...ids: (string | null | undefined)[]) => JSON.stringify(ids);
export const useChatDrafts = create<Record<string, string>>(() => ({}));
export function writeDraft(key: string, text: string, restore = false) {
  useChatDrafts.setState(current => {
    if (restore && current[key]) return current;
    const next = { ...current };
    if (text) next[key] = text;
    else delete next[key];
    return next;
  }, true);
}
