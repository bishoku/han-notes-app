/**
 * Storage Provider — Environment-aware and Workspace-aware entry point.
 * 
 * Manages dynamic binding to the active workspace's storage engine:
 * - Tauri Desktop -> TauriStorage (native Rust file I/O)
 * - Desktop Browsers with File System Access -> BrowserStorage (local disk .md)
 * - Mobile / Safari / Browser-Memory Workspaces -> IndexedDBStorage (scoped IDB)
 * 
 * Transparently forwards all calls from `storage` to whichever provider is
 * active for the current workspace.
 * 
 * Usage:
 *   import { storage } from '@/services/storage';
 *   const notes = await storage.getVaultFiles();
 */
import type { IStorageService } from './types';
import { TauriStorage } from './TauriStorage';
import { BrowserStorage } from './BrowserStorage';
import { IndexedDBStorage } from './IndexedDBStorage';
import { workspaceManager } from '@/services/workspace/workspaceManager';

// Re-export all types for convenience
export type {
  IStorageService,
  FileNode,
  NoteInfo,
  TagCount,
  BacklinkInfo,
  TaskInfo,
  TaskRegistry,
  DecisionInfo,
  DecisionRegistry,
} from './types';

export { IndexedDBStorage, BrowserStorage, TauriStorage };

/**
 * Detect if we're running inside a Tauri desktop app.
 * Tauri injects `__TAURI_INTERNALS__` into the window object.
 */
export function isTauriEnvironment(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** Check if File System Access API is available in the browser */
export function isFileSystemAccessSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

/**
 * Create the initial fallback storage provider based on runtime environment:
 * Tauri desktop uses native TauriStorage; all Web/PWA environments default to IndexedDBStorage
 * out of the box unless the user explicitly switches to a local folder ('browser') workspace.
 */
function createDefaultStorage(): IStorageService {
  if (isTauriEnvironment()) {
    return new TauriStorage();
  }
  return new IndexedDBStorage();
}

// ── Storage Provider Registry & Cache ──
let activeStorageProvider: IStorageService = createDefaultStorage();

let cachedBrowserStorage: BrowserStorage | null =
  activeStorageProvider instanceof BrowserStorage ? activeStorageProvider : null;

let cachedIndexedDbStorage: IndexedDBStorage | null =
  activeStorageProvider instanceof IndexedDBStorage ? activeStorageProvider : null;

let cachedTauriStorage: TauriStorage | null =
  activeStorageProvider instanceof TauriStorage ? activeStorageProvider : null;

export function getOrCreateBrowserStorage(): BrowserStorage {
  if (!cachedBrowserStorage) {
    cachedBrowserStorage = new BrowserStorage();
  }
  return cachedBrowserStorage;
}

export function getOrCreateIndexedDbStorage(): IndexedDBStorage {
  if (!cachedIndexedDbStorage) {
    cachedIndexedDbStorage = new IndexedDBStorage();
  }
  return cachedIndexedDbStorage;
}

export function getOrCreateTauriStorage(): TauriStorage {
  if (!cachedTauriStorage) {
    cachedTauriStorage = new TauriStorage();
  }
  return cachedTauriStorage;
}

export function setStorageProvider(provider: IStorageService): void {
  activeStorageProvider = provider;
}

export function getActiveStorageProvider(): IStorageService {
  return activeStorageProvider;
}

/**
 * Checks whether the active storage provider is actually bound and initialized for the given workspace.
 */
export function isWorkspaceStorageReady(workspace: { id: string; storageType: string }): boolean {
  if (workspace.storageType === 'browser') {
    return (
      activeStorageProvider instanceof BrowserStorage &&
      activeStorageProvider.getDirectoryHandle() !== null &&
      activeStorageProvider.getActiveWorkspaceId() === workspace.id
    );
  }
  if (workspace.storageType === 'indexeddb') {
    return (
      activeStorageProvider instanceof IndexedDBStorage &&
      activeStorageProvider.getWorkspaceId() === workspace.id
    );
  }
  if (workspace.storageType === 'tauri') {
    return activeStorageProvider instanceof TauriStorage;
  }
  return false;
}

/**
 * Dynamically switches and binds the appropriate storage provider for the given workspace.
 * 
 * - 'browser': Switches to BrowserStorage, retrieves and verifies the FileSystemDirectoryHandle.
 * - 'indexeddb': Switches to IndexedDBStorage, sets the isolated database name (han_notes_db_${ws.id}).
 * - 'tauri': Switches to TauriStorage.
 */
export async function bindWorkspaceStorage(
  workspace: { id: string; name: string; storageType: string },
  handle?: FileSystemDirectoryHandle | null,
  access: 'restore' | 'interactive' = 'interactive',
): Promise<IStorageService> {
  if (workspace.storageType === 'browser') {
    const bs = getOrCreateBrowserStorage();
    const dirHandle = handle || (await workspaceManager.getDirectoryHandle(workspace.id));
    if (!dirHandle) {
      throw new Error(`Directory handle for workspace "${workspace.name}" not found.`);
    }

    const perm = await (dirHandle as any).queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted') {
      // A standalone PWA may never complete a permission prompt without a user gesture.
      if (access === 'restore') throw new DOMException('Folder access required', 'NotAllowedError');
      const req = await (dirHandle as any).requestPermission({ mode: 'readwrite' });
      if (req !== 'granted') {
        throw new Error(`Permission denied for workspace "${workspace.name}".`);
      }
    }

    await bs.setWorkspace(workspace.id, dirHandle);
    setStorageProvider(bs);
    return bs;
  } else if (workspace.storageType === 'indexeddb') {
    const idb = getOrCreateIndexedDbStorage();
    idb.setWorkspace(workspace.id);
    if (typeof indexedDB !== 'undefined') {
      await idb.getDb();
    }
    setStorageProvider(idb);
    return idb;
  } else if (workspace.storageType === 'tauri') {
    const ts = getOrCreateTauriStorage();
    setStorageProvider(ts);
    return ts;
  }

  throw new Error(`Unsupported storage type: ${workspace.storageType}`);
}

/**
 * Dynamic singleton storage proxy.
 * Every consumer importing `import { storage } from '@/services/storage'`
 * transparently communicates with whichever storage provider is active for the current workspace.
 */
export const storage: IStorageService = new Proxy({} as IStorageService, {
  get(_target, prop: string | symbol) {
    const val = (activeStorageProvider as any)[prop];
    if (typeof val === 'function') {
      return val.bind(activeStorageProvider);
    }
    return val;
  },
  set(_target, prop: string | symbol, value: any) {
    (activeStorageProvider as any)[prop] = value;
    return true;
  },
});

/**
 * Try to silently reuse a previously saved directory handle.
 * No-op when running in Tauri.
 * Throws if no saved handle — caller should then show UI with pickBrowserDirectory.
 */
export async function initBrowserStorage(): Promise<void> {
  const provider = getActiveStorageProvider();
  if (provider instanceof BrowserStorage) {
    await provider.init();
  }
}

/**
 * Show the directory picker dialog. MUST be called from a user gesture (click).
 * No-op when running in Tauri.
 */
export async function pickBrowserDirectory(): Promise<void> {
  const provider = getOrCreateBrowserStorage();
  await provider.pickDirectory();
  setStorageProvider(provider);
}

/**
 * Get the name of the previously saved directory handle (if any).
 */
export async function getSavedDirectoryName(): Promise<string | null> {
  const provider = getActiveStorageProvider();
  if (provider instanceof BrowserStorage) {
    return await provider.getSavedHandleName();
  }
  return null;
}

/**
 * Request permission to access the previously saved directory handle inside a user gesture (click).
 */
export async function requestSavedDirectoryPermission(): Promise<boolean> {
  const provider = getActiveStorageProvider();
  if (provider instanceof BrowserStorage) {
    return await provider.requestPermissionForSaved();
  }
  return false;
}

/**
 * Clear the saved directory handle from storage.
 */
export async function clearSavedDirectoryHandle(): Promise<void> {
  const provider = getActiveStorageProvider();
  if (provider instanceof BrowserStorage) {
    await provider.clearSavedHandle();
  }
}

/**
 * Initialize IndexedDB storage (used on mobile / fallback environments).
 */
export async function initIndexedDbStorage(): Promise<void> {
  const provider = getOrCreateIndexedDbStorage();
  if (typeof indexedDB !== 'undefined') {
    await provider.getDb();
  }
  setStorageProvider(provider);
}
