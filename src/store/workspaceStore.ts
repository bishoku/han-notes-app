import { WorkspaceIndexService } from '@/services/workspace/WorkspaceIndexService';
import { hybridSearchService } from '@/services/search/hybridSearchService';
import { requireSavedDraft } from '@/store/editorDraft';
/**
 * workspaceStore.ts — Zustand store for Workspace Management & Cross-Feature Coordination.
 * 
 * Guarantees strict isolation across:
 * - Physical Storage (Browser File Handles / Scoped IndexedDB / Tauri paths)
 * - Notes list, File Tree, and Tags
 * - Global Tasks and Decisions
 * - Mindmap and Graph Store
 * - RAG Vector Store (Local ONNX embeddings)
 * - Git Snapshots and History
 */
import { create } from 'zustand';
import type { Workspace, WorkspaceCreationOptions, WorkspaceStorageType } from '@/services/workspace';
import { workspaceManager } from '@/services/workspace';
import {
  bindWorkspaceStorage,
  getOrCreateIndexedDbStorage,
  IndexedDBStorage,
  isFileSystemAccessSupported,
  isTauriEnvironment,
  isWorkspaceStorageReady,
} from '@/services/storage';
import { vectorStore, VectorStore } from '@/services/ai/vectorStore';
import { indexingCoordinator } from '@/services/ai/indexingCoordinator';
import { syncStorageAdapter } from '@/services/sync/syncStorageAdapter';
import { useAiStore } from './aiStore';
import { invalidateNoteReads, useNoteStore } from './noteStore';
import { useTaskStore } from './taskStore';
import { useDecisionStore } from './decisionStore';
import { useGraphStore } from './graphStore';
import { deleteHistory } from '@/services/backup/history';
import { dropManifest } from '@/services/backup/backup';
import { forgetWorkspace } from '@/services/backup/credentials';
import { settingsKey, useGitStore } from './gitStore';

const COLOR_PALETTE = [
  '#6366f1', // Indigo
  '#8b5cf6', // Purple
  '#ec4899', // Pink
  '#f43f5e', // Rose
  '#f97316', // Orange
  '#eab308', // Amber
  '#10b981', // Emerald
  '#06b6d4', // Cyan
  '#3b82f6', // Blue
];

interface WorkspaceState {
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  isLoading: boolean;
  isSwitching: boolean;
  isWorkspaceModalOpen: boolean;

  // Actions
  initWorkspaces: () => Promise<'ready' | 'select'>;
  switchWorkspace: (workspaceId: string) => Promise<void>;
  createWorkspace: (options: WorkspaceCreationOptions, handle?: FileSystemDirectoryHandle) => Promise<Workspace>;
  createBrowserWorkspace: () => Promise<Workspace | null>;
  deleteWorkspace: (workspaceId: string) => Promise<void>;
  renameWorkspace: (workspaceId: string, newName: string, color?: string, icon?: string) => Promise<void>;
  setWorkspaceModalOpen: (open: boolean) => void;
  getActiveWorkspace: () => Workspace | null;
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  workspaces: [],
  activeWorkspaceId: null,
  isLoading: true,
  isSwitching: false,
  isWorkspaceModalOpen: false,

  initWorkspaces: async () => {
    try {
      set({ isLoading: true });

      const defaultStorageType: WorkspaceStorageType = isTauriEnvironment()
        ? 'tauri'
        : 'indexeddb';

      const list = await workspaceManager.migrateExistingDataIfNeeded(defaultStorageType);
      const lastActiveId = workspaceManager.getActiveWorkspaceId();
      const target = list.find((w) => w.id === lastActiveId) ?? list[0];
      if (!target) throw new Error('Workspace registry unavailable');
      set({ workspaces: list, activeWorkspaceId: target.id });

      try {
        await bindWorkspaceStorage(target, undefined, 'restore');
      } catch (error) {
        if (target.storageType === 'browser') return 'select';
        throw error;
      }

      useGitStore.getState().bindWorkspace(target.id);
      syncStorageAdapter.resetCache();
      await vectorStore.setWorkspace(target.id);
      void useAiStore.getState().bindChats(target.id);
      useAiStore.getState().refreshStats().catch(() => {});
      return 'ready';
    } finally {
      set({ isLoading: false });
    }
  },

  switchWorkspace: async (workspaceId: string) => {
    const target = get().workspaces.find((w) => w.id === workspaceId);
    if (!target) return;

    if (
      workspaceId === get().activeWorkspaceId &&
      useAiStore.getState().workspaceId === workspaceId &&
      !get().isSwitching &&
      isWorkspaceStorageReady(target)
    ) {
      set({ isWorkspaceModalOpen: false });
      return;
    }

    if (get().isSwitching) throw new Error('Workspace switch in progress');
    const previous = useAiStore.getState().workspaceId;
    const oldWorkspace = get().workspaces.find(w=>w.id===previous);
    useAiStore.getState().suspendChats();
    set({ isSwitching: true });

    try {
      // 0. Flush any pending note save in the outgoing workspace before rebinding storage
      await requireSavedDraft();
      await useGitStore.getState().checkpoint();
      await requireSavedDraft();
      invalidateNoteReads();

      indexingCoordinator.cancelPendingUpdates();
      useGraphStore.getState().resetGraph();
      // 1. Bind and activate the storage provider for this workspace & reset sync metadata cache
      await bindWorkspaceStorage(target);
      useGitStore.getState().bindWorkspace(target.id);
      syncStorageAdapter.resetCache();

      // 2. Switch isolated vector database
      await vectorStore.setWorkspace(workspaceId);
      indexingCoordinator.cancelPendingUpdates();

      // Reset vector stats immediately during switch so old workspace numbers are not displayed
      useAiStore.setState({ vectorStats: { totalChunks: 0, totalNotes: 0 } });

      // 3. Update access timestamp and save
      target.updatedAt = Date.now();
      await workspaceManager.saveWorkspace(target);
      workspaceManager.setActiveWorkspaceId(workspaceId);

      hybridSearchService.reset();
      useGraphStore.getState().resetGraph();
      // 4. Clean-slate reset note selection, notes list, tree, tags and URL
      useNoteStore.setState({
        currentNoteId: null,
        currentNoteContent: '',
        notes: [],
        fileTree: [],
        vaultTags: [],
        backlinks: [],
        activeFolderPath: null,
        activeTagFilter: null,
      });

      if (typeof window !== 'undefined') {
        const hash = window.location.hash || '';
        if (hash.startsWith('#/notes/') && hash.length > '#/notes/'.length) {
          window.location.hash = '#/notes';
        }
      }

      // 5. Reload NoteStore & File Tree with the newly bound storage
      await useNoteStore.getState().loadVault();

      // 6. Reload Tasks & Decisions
      await useTaskStore.getState().loadTasks();
      await useDecisionStore.getState().loadDecisions();

      // Refresh workspaces order
      const updatedList = await workspaceManager.listWorkspaces();

      set({
        activeWorkspaceId: workspaceId,
        workspaces: updatedList,
        isSwitching: false,
        isWorkspaceModalOpen: false,
      });

      await useAiStore.getState().bindChats(workspaceId);
      // 9. Refresh Vector Store Stats for the newly active workspace
      await useAiStore.getState().refreshStats();
    } catch (err) {
      if (oldWorkspace && isWorkspaceStorageReady(oldWorkspace) &&
          oldWorkspace.id === vectorStore.getActiveWorkspaceId()) {
        await useAiStore.getState().bindChats(oldWorkspace.id);
      } else {
        useAiStore.setState({chatError:true});
      }
      console.error('[WorkspaceStore] Switch workspace error:', err);
      set({ isSwitching: false });
      throw err;
    }
  },

  createWorkspace: async (options: WorkspaceCreationOptions, handle?: FileSystemDirectoryHandle) => {
    const id = `ws_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const randomColor = COLOR_PALETTE[Math.floor(Math.random() * COLOR_PALETTE.length)];

    const defaultStorageType: WorkspaceStorageType = isTauriEnvironment()
      ? 'tauri'
      : 'indexeddb';

    const newWs: Workspace = {
      id,
      name: options.name.trim() || 'Yeni Çalışma Alanı',
      storageType: options.storageType || defaultStorageType,
      color: options.color || randomColor,
      icon: options.icon || (options.storageType === 'browser' ? 'Folder' : 'Book'),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      handleName: options.handleName,
      folderPath: options.folderPath,
      isDefault: false,
    };

    await workspaceManager.saveWorkspace(newWs);

    if (handle) {
      await workspaceManager.saveDirectoryHandle(id, handle);
    }

    const updatedList = await workspaceManager.listWorkspaces();
    set({ workspaces: updatedList });

    // Switch to newly created workspace
    await get().switchWorkspace(id);

    return newWs;
  },

  createBrowserWorkspace: async () => {
    if (!isFileSystemAccessSupported()) {
      throw new Error('File System Access API is not supported in this browser.');
    }

    const handle: FileSystemDirectoryHandle = await (window as any).showDirectoryPicker({
      mode: 'readwrite',
    });

    if (!handle) return null;

    return await get().createWorkspace(
      {
        name: handle.name,
        storageType: 'browser',
        handleName: handle.name,
        icon: 'Folder',
      },
      handle
    );
  },

  deleteWorkspace: async (workspaceId: string) => {
    const list = get().workspaces;
    if (list.length <= 1) {
      throw new Error('En az bir çalışma alanı kalmalıdır.');
    }

    const target = list.find((w) => w.id === workspaceId);
    if (!target) return;

    const wasActive = get().activeWorkspaceId === workspaceId;
    const wasModalOpen = get().isWorkspaceModalOpen;

    // Stop readers before removing the active workspace's derived data.
    if (wasActive) {
      await requireSavedDraft();
      await useGitStore.getState().checkpoint();
      useAiStore.getState().suspendChats();
      useGitStore.getState().bindWorkspace('');
      hybridSearchService.reset();
      indexingCoordinator.cancelPendingUpdates();
    }
    getOrCreateIndexedDbStorage().closeConnection(workspaceId);
    vectorStore.closeConnection(workspaceId);

    // 2. Remove workspace record & directory handle from metadata DB first
    await workspaceManager.deleteWorkspace(workspaceId);

    const remaining = await workspaceManager.listWorkspaces();
    set({ workspaces: remaining });

    // 3. Drop underlying IndexedDB databases (connections are closed and onblocked has a fallback)
    if (target.storageType === 'indexeddb') {
      await IndexedDBStorage.deleteWorkspaceDatabase(workspaceId);
    }
    await VectorStore.deleteWorkspaceDatabase(workspaceId);
    localStorage.removeItem(settingsKey(workspaceId));
    await Promise.all([deleteHistory(workspaceId),dropManifest(workspaceId),forgetWorkspace(workspaceId)]);
    await WorkspaceIndexService.remove(workspaceId).catch(() => {});

    // 4. If the deleted workspace was active, switch to the next remaining workspace
    if (wasActive && remaining.length > 0) {
      const nextWs = remaining[0];
      try {
        await get().switchWorkspace(nextWs.id);
        if (wasModalOpen) {
          set({ isWorkspaceModalOpen: true });
        }
      } catch (err) {
        console.warn('[WorkspaceStore] Could not auto-activate next workspace after delete:', err);
        set({
          activeWorkspaceId: nextWs.id,
          isSwitching: false,
          isWorkspaceModalOpen: wasModalOpen,
        });
      }
    }
  },

  renameWorkspace: async (workspaceId: string, newName: string, color?: string, icon?: string) => {
    const ws = await workspaceManager.getWorkspace(workspaceId);
    if (!ws) return;

    ws.name = newName.trim();
    if (color) ws.color = color;
    if (icon) ws.icon = icon;
    ws.updatedAt = Date.now();

    await workspaceManager.saveWorkspace(ws);
    const updatedList = await workspaceManager.listWorkspaces();
    set({ workspaces: updatedList });
  },

  setWorkspaceModalOpen: (open: boolean) => {
    set({ isWorkspaceModalOpen: open });
  },

  getActiveWorkspace: () => {
    const { workspaces, activeWorkspaceId } = get();
    return workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0] || null;
  },
}));
