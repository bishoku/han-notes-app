import { saved, created } from '@/home/activity';
import { draftRevision, flushDraft, hasDraft, requireSavedDraft, useEditorDraft } from './editorDraft';
import { NoteConflict } from '@/services/storage/checkedWrite';
import { create } from 'zustand';
import { storage } from '@/services/storage';
import { useGraphStore } from '@/store/graphStore';
import { useAiStore } from '@/store/aiStore';
import { useGitStore } from '@/store/gitStore';
import { useUiStore } from '@/store/uiStore';
import { indexingCoordinator } from '@/services/ai/indexingCoordinator';
import { eventBus } from '@/lib/eventBus';
import {
  normalizeNoteId,
  extractFolderFromId,
  isNoteIdMatch,
} from '@/utils/pathUtils';
import { syncStorageAdapter } from '@/services/sync/syncStorageAdapter';
import type { FileNode, NoteInfo, TagCount, BacklinkInfo } from '@/services/storage';

// Re-export types for backward compatibility with existing component imports
export type { FileNode, NoteInfo, TagCount, BacklinkInfo };

// Debounce timer registry for noteStore operations
const debounceTimers = {
  backlink: null as ReturnType<typeof setTimeout> | null,

};

let vaultRequest = 0;
let selectionRequest = 0;
let refreshRequest = 0;
// The editor text may differ from the disk snapshot by generated YAML timestamps.
let persisted: { id: string; text: string } | undefined;

export function currentPersisted(id:string) { return persisted?.id===id ? persisted.text : undefined; }

export function invalidateNoteReads() {
  vaultRequest++;
  selectionRequest++;
  refreshRequest++;
  persisted = undefined;
  clearDebounceTimers();
}

function clearDebounceTimers() {
  if (debounceTimers.backlink) {
    clearTimeout(debounceTimers.backlink);
    debounceTimers.backlink = null;
  }

}

/**
 * Derives sorted tag counts directly from an existing NoteInfo array without extra I/O.
 */
function deriveVaultTags(notes: NoteInfo[]): TagCount[] {
  const counts = new Map<string, number>();
  for (const note of notes) {
    if (note.tags) {
      for (const tag of note.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
  }
  return Array.from(counts.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

interface NoteState {
  notes: NoteInfo[];
  fileTree: FileNode[];
  currentNoteId: string | null;
  currentNoteContent: string;
  activeFolderPath: string | null;
  backlinks: BacklinkInfo[];
  vaultTags: TagCount[];
  activeTagFilter: string | null;
  vaultPath: string | null;

  loadVault: (preferred?:string|null) => Promise<void>;
  loadVaultTree: () => Promise<void>;
  loadVaultTags: () => Promise<void>;
  setActiveTagFilter: (tag: string | null) => void;
  updateNoteTags: (id: string, tags: string[]) => Promise<void>;
  updateNoteMetadata: (id: string, metadata: { note_type?: string; description?: string }) => void;
  selectNote: (id: string, force?: boolean) => Promise<void>;
  setActiveFolder: (path: string | null) => void;
  updateNote: (content: string, targetNoteId?: string) => Promise<void>;
  createNote: (title: string, parentPath?: string) => Promise<string>;
  createFolder: (folderName: string, parentPath?: string) => Promise<void>;
  moveNode: (srcRelPath: string, destDirRelPath: string, reportFailure?: boolean) => Promise<void>;
  deleteNode: (relPath: string) => Promise<void>;
  renameNode: (relPath: string, newName: string) => Promise<void>;
  loadBacklinks: (id?: string) => Promise<void>;
  /** Re-reads the currently selected note from disk and updates state. */
  refreshCurrentNote: () => Promise<void>;
  /** Opens directory selector, switches active vault/workspace and reloads all notes. */
  switchVault: () => Promise<boolean>;
  /** Permanently deletes all notes and folders in the vault. */
  clearAllNotes: () => Promise<void>;
}

const findNodeInTree = (nodes: FileNode[], path: string): FileNode | null => {
  for (const n of nodes) {
    if (n.relative_path === path) return n;
    if (n.children && n.children.length > 0) {
      const found = findNodeInTree(n.children, path);
      if (found) return found;
    }
  }
  return null;
};


export const useNoteStore = create<NoteState>((set, get) => ({
  notes: [],
  fileTree: [],
  currentNoteId: null,
  currentNoteContent: '',
  activeFolderPath: null,
  backlinks: [],
  vaultTags: [],
  activeTagFilter: null,
  vaultPath: null,

  loadVault: async (preferred?:string|null) => {
    const request = ++vaultRequest;
    try {
      // 1. Fetch vault files and path in parallel
      const [notes, vaultPath] = await Promise.all([
        storage.getVaultFiles(),
        storage.getVaultPath().catch(() => null),
      ]);

      if (request !== vaultRequest) return;
      // 2. Derive tags directly from notes without duplicate disk scans
      const vaultTags = deriveVaultTags(notes);

      set({ notes, vaultPath, vaultTags });

      // 3. Load file tree
      const fileTree = await storage.getVaultTree(notes);
      if (request !== vaultRequest) return;
      set({ fileTree });

      // 4. Non-blocking graph store sync
      useGraphStore.getState().buildFullGraph(notes);

      if (hasDraft()) return;

      // 5. Select first note if nothing is selected, or refresh current note if still exists
      if (notes.length > 0 && !get().currentNoteId) {
        if(preferred===undefined) await get().selectNote(notes[0].id);
        else if(preferred&&notes.some(n=>n.id===preferred))await get().selectNote(preferred);
      } else if (get().currentNoteId) {
        const stillExists = notes.some((n) => isNoteIdMatch(n.id, get().currentNoteId));
        if (stillExists) {
          await get().refreshCurrentNote();
        } else if (notes.length > 0) {
          await get().selectNote(notes[0].id, true);
        } else {
          set({ currentNoteId: null, currentNoteContent: '' });
        }
      }

    } catch (e) {
      console.error('Failed to load vault:', e);
    }
  },

  switchVault: async () => {
    const assistant = useAiStore.getState();
    try {
      await requireSavedDraft();
      clearDebounceTimers();
      assistant.suspendChats();
      const selected = await storage.selectVaultFolder();
      if (selected) {
        indexingCoordinator.cancelPendingUpdates();
        useGraphStore.getState().resetGraph();
        set({
          currentNoteId: null,
          currentNoteContent: '',
          notes: [],
          fileTree: [],
          vaultTags: [],
          backlinks: [],
          activeFolderPath: null,
          activeTagFilter: null,
        });
        await get().loadVault();
        return true;
      }
      return false;
    } catch (e) {
      console.error('Failed to switch vault:', e);
      return false;
    } finally {
      if (assistant.workspaceId && useAiStore.getState().epoch === assistant.epoch + 1)
        await assistant.bindChats(assistant.workspaceId);
    }
  },

  loadVaultTree: async () => {
    try {
      const fileTree = await storage.getVaultTree();
      set({ fileTree });
    } catch (e) {
      console.error('Failed to load vault tree:', e);
    }
  },

  setActiveFolder: (path: string | null) => {
    set({ activeFolderPath: path });
  },

  selectNote: async (id: string, force = false) => {
    const cleanId = normalizeNoteId(id);
    const request = ++selectionRequest;
    const prevId = get().currentNoteId;
    if (!force && prevId === cleanId) return;
    if (prevId !== cleanId) eventBus.emit('note:flush-save');

    try {
      if (!await flushDraft() || request !== selectionRequest) return;
      const revision = draftRevision();
      const content = await storage.readNote(cleanId);
      if (prevId === cleanId && draftRevision() !== revision) return;
      // Another keystroke may arrive during the read.
      if (request !== selectionRequest || !await flushDraft() || request !== selectionRequest) return;
      refreshRequest++;
      persisted = { id: cleanId, text: content };
      useEditorDraft.setState({ status: 'idle' });
      const parentDir = extractFolderFromId(cleanId);

      set({ currentNoteId: cleanId, currentNoteContent: content, activeFolderPath: parentDir });
      eventBus.emit('note:reloaded', { noteId: cleanId, content });
      get().loadBacklinks(cleanId);

      // 2. Synchronize note-scoped AI chat session
      useAiStore.getState().syncActiveNoteSession(cleanId);

      // 3. Non-blocking snapshot of previous note in background
      if (prevId && prevId !== cleanId) {
        useUiStore.getState().closePdfSplitReader();
        void useGitStore.getState().checkpoint?.();
      }

      // Flush saved edits without queuing a stale snapshot on every navigation.
      if (prevId && prevId !== cleanId) void indexingCoordinator.flushPendingNotes();
    } catch (e) {
      console.error('Failed to read note:', e);
    }
  },

  refreshCurrentNote: async () => {
    const { currentNoteId } = get();
    if (!currentNoteId || hasDraft()) return;
    const revision = draftRevision();
    const request = ++refreshRequest;
    try {
      const content = await storage.readNote(currentNoteId);
      if (request !== refreshRequest || revision !== draftRevision() ||
          currentNoteId !== get().currentNoteId || hasDraft()) return;
      if (persisted?.id === currentNoteId && persisted.text === content) return;
      eventBus.emit('note:reloaded', { noteId: currentNoteId, content });
      get().loadBacklinks(currentNoteId);
      useGraphStore.getState().updateNoteContent(currentNoteId, content);
    } catch (e) {
      console.error('Failed to refresh current note:', e);
    }
  },

  loadBacklinks: async (id?: string) => {
    const noteId = id || get().currentNoteId;
    if (!noteId) return;

    try {
      const backlinks = await storage.getBacklinks(noteId);
      set({ backlinks });
    } catch (e) {
      console.error('Failed to load backlinks:', e);
    }
  },

  loadVaultTags: async () => {
    try {
      const vaultTags = deriveVaultTags(get().notes);
      set({ vaultTags });
    } catch (e) {
      console.error('Failed to load vault tags:', e);
    }
  },

  setActiveTagFilter: (tag: string | null) => {
    set({ activeTagFilter: tag });
  },

  updateNoteTags: async (id: string, tags: string[]) => {
    try {
      await requireSavedDraft();
      await storage.updateNoteTags(id, tags);
      await get().loadVault();
    } catch (e) {
      console.error('Failed to update note tags:', e);
    }
  },

  updateNoteMetadata: (id: string, metadata: { note_type?: string; description?: string }) => {
    const cleanId = normalizeNoteId(id);
    const notes = get().notes.map(n => {
      if (isNoteIdMatch(n.id, cleanId)) {
        return {
          ...n,
          ...(metadata.note_type !== undefined ? { note_type: metadata.note_type } : {}),
          ...(metadata.description !== undefined ? { description: metadata.description } : {}),
        };
      }
      return n;
    });
    set({ notes });
  },

  updateNote: async (content: string, targetNoteId?: string) => {
    const noteId = targetNoteId || get().currentNoteId;
    if (!noteId) return;

    if (get().currentNoteId !== noteId) throw new NoteConflict();
    const expected = persisted?.id === noteId ? persisted.text : get().currentNoteContent;
    const stored = storage.writeChecked
      ? await storage.writeChecked(noteId, content, expected)
      : await storage.writeNote(noteId, content).then(() => content);

    useGitStore.getState().edited?.(noteId,expected,stored);
    saved(noteId,stored,expected);
    if (get().currentNoteId === noteId) {
      persisted = { id: noteId, text: stored };
      refreshRequest++;
      set({ currentNoteContent: content });
    }
    try {
      if (get().currentNoteId === noteId) {
        // Debounced backlink refresh (2s)
        if (debounceTimers.backlink) clearTimeout(debounceTimers.backlink);
        debounceTimers.backlink = setTimeout(() => {
          if (get().currentNoteId === noteId) {
            get().loadBacklinks(noteId);
          }
          debounceTimers.backlink = null;
        }, 2000);
      }

      // Non-blocking graph index update
      useGraphStore.getState().updateNoteContent(noteId, content, get().notes.find(n => n.id === noteId)?.title);
    } catch (e) {
      console.error('Failed to refresh note indexes:', e);
    }
  },

  createNote: async (title: string, parentPath = ''): Promise<string> => {
    try {
      await requireSavedDraft();
      await storage.createNoteInFolder(parentPath, title);
      await get().loadVault();
      const rawId = parentPath ? `${parentPath}/${title}` : title;
      const newId = normalizeNoteId(rawId);
      await get().selectNote(newId);
      created(newId);
      return newId;
    } catch (e) {
      console.error('Failed to create note:', e);
      return '';
    }
  },

  createFolder: async (folderName: string, parentPath = '') => {
    await storage.createFolder(parentPath, folderName);
    await get().loadVaultTree();
    set({ activeFolderPath: parentPath ? `${parentPath}/${folderName}` : folderName });

  },

  moveNode: async (srcRelPath: string, destDirRelPath: string, reportFailure = false) => {
    const fileName = srcRelPath.split('/').pop() ?? srcRelPath;
    const destPath = destDirRelPath ? `${destDirRelPath}/${fileName}` : fileName;
    if (srcRelPath === destPath) return;

    try {
      await requireSavedDraft();
      if (findNodeInTree(get().fileTree, destPath)) throw new Error('Destination exists');
      await storage.moveNode(srcRelPath, destDirRelPath);
      await useGitStore.getState().renamed?.(srcRelPath,destPath);

      const { currentNoteId } = get();
      const cleanSrc = normalizeNoteId(srcRelPath);
      const cleanDest = normalizeNoteId(destPath);

      if (currentNoteId === srcRelPath || currentNoteId === cleanSrc) {
        set({ currentNoteId: cleanDest });
        if (typeof window !== 'undefined') {
          window.location.hash = `#/notes/${encodeURIComponent(cleanDest)}`;
        }
      } else if (currentNoteId && (currentNoteId.startsWith(`${cleanSrc}/`) || currentNoteId.startsWith(`${srcRelPath}/`))) {
        const sub = currentNoteId.startsWith(`${cleanSrc}/`)
          ? currentNoteId.slice(cleanSrc.length + 1)
          : currentNoteId.slice(srcRelPath.length + 1);
        const newNoteId = `${cleanDest}/${sub}`;
        set({ currentNoteId: newNoteId });
        if (typeof window !== 'undefined') {
          window.location.hash = `#/notes/${encodeURIComponent(newNoteId)}`;
        }
      }

      await get().loadVault();

    } catch (e) {
      if (reportFailure) throw e;
      console.error('Failed to move item:', e);
    }
  },

  deleteNode: async (relPath: string) => {
    try {
      await requireSavedDraft();
      await useGitStore.getState().protect?.(relPath);
      await syncStorageAdapter.recordTombstone(relPath);
      await storage.deleteNode(relPath);
      useGraphStore.getState().removeNoteFromGraph(relPath);
      if (get().currentNoteId === relPath || get().currentNoteId?.startsWith(relPath + '/')) {
        set({ currentNoteId: null, currentNoteContent: '' });
      }
      if (get().activeFolderPath === relPath) {
        set({ activeFolderPath: null });
      }
      // Clean up vector database chunks for the note or folder
      await indexingCoordinator.deleteFolder(relPath);
      await get().loadVault();

    } catch (e) {
      console.error('Failed to delete item:', e);
    }
  },

  renameNode: async (relPath: string, newName: string) => {
    await requireSavedDraft();
    const foundNode = findNodeInTree(get().fileTree, relPath);
    const isFile = foundNode
      ? !foundNode.is_dir
      : (relPath.endsWith('.md') || get().notes.some((n) => n.id === relPath || n.id === normalizeNoteId(relPath)));

    const parts = relPath.split('/').filter(Boolean);
    parts.pop();

    const finalName = isFile
      ? (newName.endsWith('.md') ? newName : `${newName}.md`)
      : newName.replace(/\.md$/, '').trim();
    const newPath = parts.length > 0 ? `${parts.join('/')}/${finalName}` : finalName;

    if (newPath === relPath) return;
    if (findNodeInTree(get().fileTree, newPath)) throw new Error('Duplicate name');
    await storage.renameNode(relPath, newName);
    await useGitStore.getState().renamed?.(relPath,newPath);

    // Update current active note ID if it was affected
    const currentId = get().currentNoteId;
    if (isFile) {
      const oldNoteId = normalizeNoteId(relPath);
      const newNoteId = normalizeNoteId(newPath);
      if (currentId === oldNoteId || currentId === relPath) {
        set({ currentNoteId: newNoteId });
        if (typeof window !== 'undefined') {
          window.location.hash = `#/notes/${encodeURIComponent(newNoteId)}`;
        }
      }
      useGraphStore.getState().removeNoteFromGraph(oldNoteId);
      void indexingCoordinator.deleteNote(oldNoteId).catch(error => console.warn('Index cleanup failed', error));
      await get().loadVault();

    } else {
      // Folder rename
      const oldFolderId = normalizeNoteId(relPath);
      const newFolderId = normalizeNoteId(newPath);
      if (currentId && (currentId === oldFolderId || currentId.startsWith(oldFolderId + '/'))) {
        const updatedCurrentId = newFolderId + currentId.slice(oldFolderId.length);
        set({ currentNoteId: updatedCurrentId });
      }
      if (get().activeFolderPath === oldFolderId || get().activeFolderPath === relPath) {
        set({ activeFolderPath: newFolderId });
      }

      // Clean up old folder in vector index and load reloaded vault
      await indexingCoordinator.deleteFolder(oldFolderId);
      await get().loadVault();
    }



  },

  clearAllNotes: async () => {
    try {
      await requireSavedDraft();
      await useGitStore.getState().protect?.();
      // 1. Delete all top-level files and folders in fileTree
      const topNodes = [...get().fileTree];
      for (const node of topNodes) {
        try {
          await syncStorageAdapter.recordTombstone(node.relative_path);
          await storage.deleteNode(node.relative_path);
          await indexingCoordinator.deleteFolder(node.relative_path);
        } catch (err) {
          console.warn(`Failed to delete node ${node.relative_path}:`, err);
        }
      }

      // 2. Clear any lingering notes not in fileTree
      const remainingNotes = [...get().notes];
      for (const note of remainingNotes) {
        try {
          await syncStorageAdapter.recordTombstone(note.id);
          await storage.deleteNode(note.path || `${note.id}.md`);
          await indexingCoordinator.deleteNote(note.id);
        } catch {}
      }

      // 3. Clear graph and memory states
      useGraphStore.getState().resetGraph();
      set({
        notes: [],
        fileTree: [],
        currentNoteId: null,
        currentNoteContent: '',
        activeFolderPath: null,
        backlinks: [],
        vaultTags: [],
        activeTagFilter: null,
      });

      // 4. Reload vault and snapshot
      await get().loadVault();

    } catch (e) {
      console.error('Failed to clear all notes:', e);
      throw e;
    }
  },
}));

// Synchronize noteStore's active note content whenever note:reloaded is fired externally (e.g. sync)
eventBus.on('note:reloaded', ({ noteId, content }) => {
  const currentId = useNoteStore.getState().currentNoteId;
  if (currentId && isNoteIdMatch(currentId, noteId) && !hasDraft()) {
    persisted = { id: currentId, text: content };
    refreshRequest++;
    if (useNoteStore.getState().currentNoteContent !== content) {
      useNoteStore.setState({ currentNoteContent: content });
    }
  }
});
