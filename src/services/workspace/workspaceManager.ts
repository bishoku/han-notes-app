/**
 * WorkspaceManager — Central IndexedDB metadata and DirectoryHandle registry.
 * 
 * Works seamlessly across:
 * - Desktop Chrome / Edge / Arc (File System Access directory handles)
 * - Mobile Safari / Android / PWA (Scoped IndexedDB databases)
 * - Tauri Desktop (Native file paths)
 */
import type { Workspace, WorkspaceStorageType } from './types';
import { loadWorkspaceHandle } from '@/services/storage/browser/handleDb';

const DB_NAME = 'han_workspaces_meta';
const DB_VERSION = 1;
const STORE_WORKSPACES = 'workspaces';
const STORE_HANDLES = 'handles';

const ACTIVE_WS_KEY = 'han_active_workspace_id';

function openWorkspaceMetaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available in this environment.'));
      return;
    }

    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_WORKSPACES)) {
        db.createObjectStore(STORE_WORKSPACES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_HANDLES)) {
        db.createObjectStore(STORE_HANDLES);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
}

export class WorkspaceManager {
  private cachedWorkspaces: Workspace[] | null = null;

  /**
   * Retrieves all registered workspaces sorted by last access (updatedAt desc).
   */
  async listWorkspaces(strict = false): Promise<Workspace[]> {
    try {
      const db = await openWorkspaceMetaDb();
      const tx = db.transaction(STORE_WORKSPACES, 'readonly');
      const store = tx.objectStore(STORE_WORKSPACES);
      const req = store.getAll();
      db.close();

      const items = await new Promise<Workspace[]>((resolve, reject) => {
        req.onsuccess = () => resolve((req.result as Workspace[]) || []);
        req.onerror = () => reject(req.error);
      });

      if(strict&&items.some(w=>!w||typeof w.id!=='string'||!w.id||typeof w.name!=='string'||!['indexeddb','browser','tauri'].includes(w.storageType))) throw Error('Invalid workspace registry');
      // Sort: active / recently updated first
      items.sort((a, b) => b.updatedAt - a.updatedAt);
      this.cachedWorkspaces = items;
      return items;
    } catch (err) {
      console.warn('[WorkspaceManager] Failed to list workspaces:', err);
      if (strict) throw err;
      return this.cachedWorkspaces || [];
    }
  }

  /**
   * Retrieves a single workspace by ID.
   */
  async getWorkspace(id: string): Promise<Workspace | null> {
    const list = await this.listWorkspaces();
    return list.find((w) => w.id === id) || null;
  }

  /**
   * Saves or updates a workspace.
   */
  async saveWorkspace(ws: Workspace): Promise<void> {
    const db = await openWorkspaceMetaDb();
    const tx = db.transaction(STORE_WORKSPACES, 'readwrite');
    tx.objectStore(STORE_WORKSPACES).put(ws);

    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    this.cachedWorkspaces = null;
  }

  /**
   * Deletes a workspace and its associated DirectoryHandle (if browser FSA).
   */
  async deleteWorkspace(id: string): Promise<void> {
    const db = await openWorkspaceMetaDb();
    const tx = db.transaction([STORE_WORKSPACES, STORE_HANDLES], 'readwrite');
    tx.objectStore(STORE_WORKSPACES).delete(id);
    tx.objectStore(STORE_HANDLES).delete(id);

    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    this.cachedWorkspaces = null;

    // If active workspace was deleted, clear active key
    if (this.getActiveWorkspaceId() === id) {
      this.setActiveWorkspaceId(null);
    }
  }

  /**
   * Saves a FileSystemDirectoryHandle for a specific workspace.
   */
  async saveDirectoryHandle(workspaceId: string, handle: FileSystemDirectoryHandle): Promise<void> {
    const db = await openWorkspaceMetaDb();
    const tx = db.transaction(STORE_HANDLES, 'readwrite');
    tx.objectStore(STORE_HANDLES).put(handle, workspaceId);

    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  /**
   * Retrieves the FileSystemDirectoryHandle for a workspace.
   */
  async getDirectoryHandle(workspaceId: string): Promise<FileSystemDirectoryHandle | null> {
    try {
      const db = await openWorkspaceMetaDb();
      const tx = db.transaction(STORE_HANDLES, 'readonly');
      const req = tx.objectStore(STORE_HANDLES).get(workspaceId);
      db.close();

      return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => reject(req.error);
      });
    } catch (err) {
      console.warn(`[WorkspaceManager] Failed to load handle for workspace ${workspaceId}:`, err);
      return null;
    }
  }

  /**
   * Deletes a directory handle from storage.
   */
  async deleteDirectoryHandle(workspaceId: string): Promise<void> {
    const db = await openWorkspaceMetaDb();
    const tx = db.transaction(STORE_HANDLES, 'readwrite');
    tx.objectStore(STORE_HANDLES).delete(workspaceId);

    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  /**
   * Gets the last active workspace ID from localStorage.
   */
  getActiveWorkspaceId(): string | null {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(ACTIVE_WS_KEY);
  }

  /**
   * Sets the active workspace ID in localStorage.
   */
  setActiveWorkspaceId(id: string | null): void {
    if (typeof localStorage === 'undefined') return;
    if (id) {
      localStorage.setItem(ACTIVE_WS_KEY, id);
    } else {
      localStorage.removeItem(ACTIVE_WS_KEY);
    }
  }

  // Register the directory and its identity atomically. A failed clone must
  // never leave behind a workspace pointing to a different or missing folder.
  async register(ws: Workspace, handle?: FileSystemDirectoryHandle) {
    const db = await openWorkspaceMetaDb();
    try {
      const tx = db.transaction([STORE_WORKSPACES, STORE_HANDLES], 'readwrite');
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? new Error('Registration aborted'));
        if (handle) tx.objectStore(STORE_HANDLES).add(handle, ws.id);
        tx.objectStore(STORE_WORKSPACES).add(ws);
      });
      this.cachedWorkspaces = null;
    } finally { db.close(); }
  }

  // Read failures are not first use. Only migrate when a legacy source exists.
  async migrateExistingDataIfNeeded(defaultStorageType: WorkspaceStorageType): Promise<Workspace[]> {
    const existing = await this.listWorkspaces(true);
    if (existing.length > 0) return existing;

    const dbs = typeof indexedDB.databases === 'function' ? await indexedDB.databases() : null;
    const names = new Set(dbs?.map(d => d.name));
    const native = defaultStorageType === 'tauri';
    const legacy = !native && (!dbs || names.has('han-notes-browser'))
      ? await loadWorkspaceHandle('vaultDir', true) : null;
    const nativePath = native ? await (await import('@tauri-apps/api/core')).invoke<string | null>('existing_vault_path') : null;
    let hasNotes = names.has('han_notes_db');
    if (!dbs && !native && !legacy) {
      hasNotes = await new Promise<boolean>((resolve,reject) => {
        const req = indexedDB.open('han_notes_db');
        req.onupgradeneeded = () => { req.transaction!.abort(); resolve(false); };
        req.onsuccess = () => { req.result.close(); resolve(true); };
        req.onerror = () => reject(req.error);
      });
    }
    if(legacy&&hasNotes)throw new Error('Ambiguous legacy storage');
    if (!legacy && !hasNotes && !nativePath) {
      if (this.getActiveWorkspaceId() || dbs?.some(d=>d.name?.startsWith('han_notes_db_'))) {
        throw new Error('Workspace registry needs recovery');
      }
      return [];
    }
    const ws: Workspace = {
      id:'default', name:legacy?.name || 'HAN', storageType:legacy ? 'browser' : nativePath ? 'tauri' : 'indexeddb',
      color:'#6366f1', icon:legacy || nativePath ? 'Folder' : 'Book', createdAt:Date.now(),
      updatedAt:Date.now(), isDefault:true, handleName:legacy?.name, folderPath:nativePath ?? undefined,
    };
    try {await this.register(ws, legacy ?? undefined)}
    catch(error){
      const concurrent=await this.listWorkspaces(true);
      if(concurrent.length)return concurrent;
      throw error;
    }
    this.setActiveWorkspaceId(ws.id);
    return [ws];
  }
}

export const workspaceManager = new WorkspaceManager();
