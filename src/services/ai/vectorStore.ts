/**
 * vectorStore.ts — IndexedDB persistent vector database with in-memory caching
 * and client-side Cosine Similarity search.
 * Supports multi-workspace isolation (isolated vector databases per workspace).
 */
import type { VectorChunk, SearchResult } from './types';

import { openVectorDb, STORE_NAME } from './vectorDb';
import { pack, scan, type ScanOptions } from './vectorScan';

/**
 * Computes Cosine Similarity between two L2-normalized vectors (dot product).
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
  }
  return dot;
}

export class VectorStore {
  private currentWorkspaceId: string = 'default';
  private db: IDBDatabase | null = null;
  // In-memory cache of vector chunks to prevent repeated IndexedDB deserialization
  private cachedChunks: VectorChunk[] | null = null;

  private generation = 0;
  private revision = 0;
  private worker?: Worker;
  private seq = 0;
  private pending = new Map<number, (results: SearchResult[]) => void>();

  private invalidate() {
    this.revision++;
    this.cachedChunks = null;
    this.worker?.terminate();
    this.worker = undefined;
    for (const done of this.pending.values()) done([]);
    this.pending.clear();
  }

  public getActiveWorkspaceId(): string {
    return this.currentWorkspaceId;
  }

  public getDbName(): string {
    return this.currentWorkspaceId === 'default'
      ? 'han_vector_store_v1'
      : `han_vector_store_${this.currentWorkspaceId}`;
  }

  /**
   * Switches the active workspace, resetting connection and in-memory cache.
   */
  public async setWorkspace(workspaceId: string): Promise<void> {
    if (this.currentWorkspaceId !== workspaceId) {
      this.currentWorkspaceId = workspaceId;
      if (this.db) {
        this.db.close();
        this.db = null;
      }
      this.generation++;
      this.invalidate();
    }
  }

  public closeConnection(workspaceId?: string): void {
    if (!workspaceId || this.currentWorkspaceId === workspaceId) {
      if (this.db) {
        this.db.close();
        this.db = null;
      }
      this.generation++;
      this.invalidate();
    }
  }

  private async getDb(): Promise<IDBDatabase> {
    if (this.db) return this.db;
    const generation = this.generation;
    const db = await openVectorDb(this.getDbName());
    if (generation !== this.generation) {
      db.close();
      throw new Error('Workspace changed');
    }
    if (this.db) { db.close(); return this.db; }
    db.onversionchange = () => {
      db.close();
      if (this.db === db) {
        this.closeConnection();
      }
    };
    this.db = db;
    return this.db;
  }

  /**
   * Deletes a workspace's vector database when workspace is deleted.
   */
  public static async deleteWorkspaceDatabase(workspaceId: string): Promise<void> {
    vectorStore.closeConnection(workspaceId);
    const dbName = workspaceId === 'default' ? 'han_vector_store_v1' : `han_vector_store_${workspaceId}`;
    return new Promise((resolve) => {
      try {
        const req = indexedDB.deleteDatabase(dbName);
        const timer = setTimeout(() => resolve(), 1500);
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        req.onsuccess = done;
        req.onerror = done;
        req.onblocked = done;
      } catch {
        resolve();
      }
    });
  }

  public async saveChunks(chunks: VectorChunk[]): Promise<void> {
    if (chunks.length === 0) return;
    const db = await this.getDb();

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_NAME, 'versions'], 'readwrite');
      const store = tx.objectStore(STORE_NAME);

      for (const chunk of chunks) {
        tx.objectStore('versions').delete(chunk.noteId);
        store.put(chunk);
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    if (db === this.db) this.invalidate();
  }

  public async getNoteChunks(noteId: string): Promise<VectorChunk[]> {
    if (this.cachedChunks) {
      return this.cachedChunks.filter((c) => c.noteId === noteId);
    }

    const db = await this.getDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('noteId');
      const req = index.getAll(noteId);

      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  // Seed the new manifest for vectors written by pre-manifest releases without rewriting the vectors.
  async recordVersion(chunk: VectorChunk, valid: () => boolean) {
    const db = await this.getDb();
    if (!valid() || db !== this.db) return;
    const store = db.transaction('versions', 'readwrite').objectStore('versions');
    store.put({ id: chunk.noteId, hash: chunk.sourceHash, model: chunk.modelKey, title: chunk.title });
  }

  async versions(): Promise<Array<{ id: string; hash: string; model: string; title: string }>> {
    const db = await this.getDb();
    return new Promise((resolve, reject) => {
      const req = db.transaction('versions').objectStore('versions').getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  public async replaceNoteChunks(noteId: string, chunks: VectorChunk[], current = () => true, folder = false) {
    const db = await this.getDb();
    if (db !== this.db || !current()) return;
    const committed = await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction([STORE_NAME, 'versions'], 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('noteId');
      const versions = tx.objectStore('versions');
      const first = chunks[0];
      if (first) versions.put({ id: noteId, hash: first.sourceHash, model: first.modelKey, title: first.title });
      else versions.delete(noteId);
      const keys = index.getAllKeys(noteId);
      keys.onsuccess = () => {
        if (!current()) { tx.abort(); return; }
        for (const key of keys.result) store.delete(key);
        for (const chunk of chunks) store.put(chunk);
      };
      if (folder) {
        versions.delete(IDBKeyRange.bound(noteId + '/', noteId + '/\uffff'));
        const children = index.getAllKeys(IDBKeyRange.bound(noteId + '/', noteId + '/\uffff'));
        children.onsuccess = () => { for (const key of children.result) store.delete(key); };
      }
      tx.oncomplete = () => resolve(true);
      tx.onabort = () => current() ? reject(tx.error) : resolve(false);
    });
    if (!committed || db !== this.db) return;
    if (folder) return this.invalidate();
    this.revision++;
    this.cachedChunks = null;
    // Send only a key. The worker reads the committed revision on the next query.
    this.worker?.postMessage({ changed: noteId });
  }

  deleteNoteChunks(noteId: string) { return this.replaceNoteChunks(noteId, []); }
  deleteNoteChunksByPrefix(prefix: string) { return this.replaceNoteChunks(prefix, [], undefined, true); }

  public async getAllChunks(): Promise<VectorChunk[]> {
    if (this.cachedChunks) {
      return this.cachedChunks;
    }

    const db = await this.getDb();
    const revision = this.revision;
    const chunks = await new Promise<VectorChunk[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();

      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });

    if (revision !== this.revision || db !== this.db) return [];
    this.cachedChunks = chunks;
    return chunks;
  }

  public async purgeAllVectors(): Promise<void> {
    const db = await this.getDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_NAME, 'versions'], 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.clear();
      tx.objectStore('versions').clear();
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    if (db === this.db) this.invalidate();
  }

  async getStats(): Promise<{ totalChunks: number; totalNotes: number }> {
    const db = await this.getDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME);
      const store = tx.objectStore(STORE_NAME);
      const count = store.count();
      const cursor = store.index('noteId').openKeyCursor(null, 'nextunique');
      let totalNotes = 0;
      cursor.onsuccess = () => {
        if (cursor.result) { totalNotes++; cursor.result.continue(); }
      };
      tx.oncomplete = () => resolve({ totalChunks: count.result, totalNotes });
      tx.onabort = () => reject(tx.error);
    });
  }

  async searchSimilar(query: number[], topK = 5, min = 0.25, options: ScanOptions = {}): Promise<SearchResult[]> {
    if (!query.length || topK < 1) return [];
    if (typeof Worker === 'undefined') return scan(pack(await this.getAllChunks(), query.length), query, topK, min, options);
    if (!this.worker) {
      const worker = new Worker(new URL('./vector.worker.ts', import.meta.url), { type: 'module' });
      this.worker = worker;
      worker.onmessage = ({ data }) => {
        this.pending.get(data.id)?.(data.results);
        this.pending.delete(data.id);
      };
      worker.onerror = () => { if (worker === this.worker) this.invalidate(); };
    }
    const id = ++this.seq;
    return new Promise(resolve => {
      this.pending.set(id, resolve);
      this.worker!.postMessage({ id, name: this.getDbName(), query, topK, min, options });
    });
  }
}

export const vectorStore = new VectorStore();
