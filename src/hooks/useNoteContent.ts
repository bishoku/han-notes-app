import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useNoteStore, type NoteInfo } from '@/store/noteStore';
import { extractTagsFromFrontmatter } from '@/utils/lineParser';
import { clearLivePreviewCaches } from '@/editor/LivePreviewPlugin';
import { useEditorDraft, stageDraft, flushDraft } from '@/store/editorDraft';
import { eventBus } from '@/lib/eventBus';
import { normalizeNoteId, isNoteIdMatch } from '@/utils/pathUtils';

/**
 * Custom hook to manage active note content, debounced saving to storage,
 * and debounced frontmatter tag parsing.
 */
export function useNoteContent() {
  // Individual Zustand selectors — subscribe only to fields we use, preventing
  // re-renders from unrelated store changes (fileTree, backlinks, etc.)
  const currentNoteId = useNoteStore((s) => s.currentNoteId);
  const currentNoteContent = useNoteStore((s) => s.currentNoteContent);
  const updateNote = useNoteStore((s) => s.updateNote);
  const notes = useNoteStore((s) => s.notes);
  const vaultTags = useNoteStore((s) => s.vaultTags);
  const updateNoteTags = useNoteStore((s) => s.updateNoteTags);
  const localContent = currentNoteContent;
  const getLatestContent = useCallback(() => {
    const pending = useEditorDraft.getState().pending;
    return pending?.id === currentNoteId ? pending.text : useNoteStore.getState().currentNoteContent;
  }, [currentNoteId]);
  const [showTagPopover, setShowTagPopover] = useState(false);

  // Debounce timer refs
  const tagParseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const outlineTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cleanId = useMemo(() => (currentNoteId ? normalizeNoteId(currentNoteId) : ''), [currentNoteId]);

  const currentNote = useMemo(() => {
    if (!cleanId) return undefined;
    return notes.find((n: NoteInfo) => isNoteIdMatch(n.id, cleanId));
  }, [notes, cleanId]);

  const noteStoreTags = currentNote?.tags;

  // Debounced frontmatter tag extraction
  const [debouncedFrontmatterTags, setDebouncedFrontmatterTags] = useState<string[]>([]);

  useEffect(() => {
    if (tagParseTimerRef.current) clearTimeout(tagParseTimerRef.current);
    tagParseTimerRef.current = setTimeout(() => {
      setDebouncedFrontmatterTags(extractTagsFromFrontmatter(localContent));
    }, 400);

    return () => {
      if (tagParseTimerRef.current) clearTimeout(tagParseTimerRef.current);
    };
  }, [localContent]);

  const currentTags = useMemo(() => {
    return Array.from(new Set([...(noteStoreTags || []), ...debouncedFrontmatterTags]));
  }, [noteStoreTags, debouncedFrontmatterTags]);

  // All other notes in vault (excluding currently active note)
  const otherNotes = useMemo(() => {
    if (!cleanId) return notes;
    return notes.filter((n: NoteInfo) => !isNoteIdMatch(n.id, cleanId));
  }, [notes, cleanId]);

  useEffect(() => {
    clearLivePreviewCaches();
    return () => { if (outlineTimerRef.current) clearTimeout(outlineTimerRef.current); };
  }, [currentNoteId]);

  useEffect(() => () => { void flushDraft(); }, []);

  const handleUpdate = useCallback((val: string) => {
    if (!currentNoteId || useNoteStore.getState().currentNoteId !== currentNoteId) return;
    stageDraft(currentNoteId, val, updateNote);
    if (outlineTimerRef.current) clearTimeout(outlineTimerRef.current);
    outlineTimerRef.current = setTimeout(() => {
      eventBus.emit('editor:outline-update', val);
      window.dispatchEvent(new CustomEvent('outline-content-update', { detail: val }));
    }, 1500);
  }, [currentNoteId, updateNote]);

  return {
    currentNoteId,
    currentNote,
    notes,
    otherNotes,
    localContent,
    getLatestContent,
    handleUpdate,
    currentTags,
    vaultTags,
    showTagPopover,
    setShowTagPopover,
    updateNoteTags,
  };
}
