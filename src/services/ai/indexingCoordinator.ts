import { indexedEntry } from '../workspace/WorkspaceIndexService';
import { searchModel } from './searchModels';
// Debounce edits and serialize background indexing. Each job belongs to one workspace and note revision.
import { chunkMarkdownNote } from './chunker';
import { indexingPolicy, type IndexingMode } from './indexingPolicy';
import { EmbeddingService, embeddingService } from './embeddingService';
import { vectorStore } from './vectorStore';
import { storage } from '@/services/storage';
import type { NoteInfo } from '@/store/noteStore';
import type { VectorChunk } from './types';

class IndexingCoordinator {
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private epoch = 0;
  private syncRevision = 0;
  private version = new Map<string, number>();
  private running?: Promise<void>;
  private model = '';

  private mode: IndexingMode = 'balanced';
  private helper?: EmbeddingService;
  private helperFailed = false;
  private busyUntil = 0;
  private onInput = () => { this.busyUntil = performance.now() + 800; };
  private nextYield = 0;

  setMode(mode: IndexingMode) {
    this.mode = mode;
    if (mode === 'eco' && !this.running) this.releaseHelper();
  }

  private releaseHelper() {
    this.helper?.unload();
    this.helper = undefined;
  }

  private policy() {
    const device = globalThis.navigator as (Navigator & { deviceMemory?: number }) | undefined;
    return indexingPolicy(this.mode, device?.hardwareConcurrency ?? 1, device?.deviceMemory,
      searchModel(this.model)?.mb ?? 300, performance.now() < this.busyUntil, !!globalThis.document?.hidden);
  }

  private async yieldIfNeeded(epoch: number) {
    const policy = this.policy();
    if (epoch === this.epoch && !policy.parallel) this.releaseHelper();
    if (performance.now() >= this.nextYield) {
      await new Promise(resolve => setTimeout(resolve, policy.rest));
      this.nextYield = performance.now() + policy.budget;
    }
    // Never queue another batch ahead of a user query.
    while (epoch === this.epoch && (embeddingService.querying || performance.now() < this.busyUntil)) {
      await new Promise(resolve => setTimeout(resolve, embeddingService.querying ? 16 : 100));
    }
  }

  configure(model: string) {
    if (this.model === model) return;
    this.cancelPendingUpdates();
    this.model = model;
    if (model) {
      globalThis.document?.addEventListener('input', this.onInput, true);
      embeddingService.configure(model);
    } else {
      globalThis.document?.removeEventListener('input', this.onInput, true);
      embeddingService.unload();
    }
  }

  get modelKey() { return this.model ? this.model + ':q8:mean:v2' : ''; }

  private pendingNoteUpdates = new Map<string, { title: string; content?: string; backfill?: boolean }>();
  private onProgressCallback: ((status: { isIndexing: boolean; current: number; total: number }) => void) | null = null;

  public setProgressCallback(cb: (status: { isIndexing: boolean; current: number; total: number }) => void) {
    this.onProgressCallback = cb;
  }

  private bump(id: string) {
    this.version.set(id, (this.version.get(id) ?? 0) + 1);
  }

  queueNoteUpdate(id: string, title: string, content: string) {
    if (!this.model) return;
    this.bump(id);
    this.pendingNoteUpdates.set(id, { title, content });
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.flushPendingNotes(), 3000);
  }

  flushImmediate(id: string, title: string, content: string) {
    this.queueNoteUpdate(id, title, content);
    return this.flushPendingNotes();
  }

  flushPendingNotes(): Promise<void> {
    if (this.running) return this.running;
    if (!this.pendingNoteUpdates.size) return Promise.resolve();
    const epoch = this.epoch;
    this.nextYield = performance.now() + this.policy().budget;
    this.running = this.drain(epoch).finally(() => {
      if (epoch !== this.epoch) return;
      this.releaseHelper();
      this.running = undefined;
      this.onProgressCallback?.({ isIndexing: false, current: 0, total: 0 });
      if (this.pendingNoteUpdates.size) void this.flushPendingNotes();
    });
    return this.running;
  }

  private async prepare(id: string, job: { title: string; content?: string; backfill?: boolean }, epoch: number) {
    this.bump(id);
    const version = this.version.get(id);
    const workspace = vectorStore.getActiveWorkspaceId();
    const valid = () => epoch === this.epoch && this.version.get(id) === version &&
      workspace === vectorStore.getActiveWorkspaceId();
    const content = job.content ?? await storage.readNote(id);
    if (!valid()) return;
    const chunks = chunkMarkdownNote(id, job.title, content);
    const existing = await vectorStore.getNoteChunks(id);
    if (!valid()) return;
    const width = searchModel(this.model)?.width ?? 384;
    const byId = new Map(existing.map(c => [c.id, c]));
    if (existing.length === chunks.length && chunks.every(c => {
      const old = byId.get(c.id);
      return old?.modelKey === this.modelKey && old.sourceHash === c.sourceHash &&
        old.content === c.content && old.title === c.title && old.lineNumber === c.lineNumber &&
        old.vector?.length === width;
    })) {
      if (job.backfill && chunks.length) await vectorStore.recordVersion(existing[0], valid);
      return;
    }
    const reusable = new Map(existing.filter(c => c.modelKey === this.modelKey && c.vector?.length === width)
      .map(c => [c.content, c.vector]));
    for (const chunk of chunks) {
      chunk.modelKey = this.modelKey;
      chunk.vector = reusable.get(chunk.content);
    }
    return { id, valid, chunks, width };
  }

  private async drain(epoch: number) {
    let current = 0;
    let reportAt = 0;
    while (epoch === this.epoch && this.pendingNoteUpdates.size) {
      const jobs = [];
      let groupSize = 0;
      const limit = this.policy().parallel ? 12 : 1;
      for (let i = 0; i < limit && this.pendingNoteUpdates.size; i++) {
        await this.yieldIfNeeded(epoch);
        if (epoch !== this.epoch) return;
        if (!this.pendingNoteUpdates.size) break;
        if (performance.now() >= reportAt) {
          this.onProgressCallback?.({ isIndexing: true, current, total: current + this.pendingNoteUpdates.size + i });
          reportAt = performance.now() + 100;
        }
        const [id, job] = this.pendingNoteUpdates.entries().next().value!;
        this.pendingNoteUpdates.delete(id);
        groupSize++;
        try {
          const prepared = await this.prepare(id, job, epoch);
          if (prepared) jobs.push(prepared);
        } catch (error) { console.warn('Index read failed', error); }
        if (epoch !== this.epoch) return;
        if ((jobs.at(-1)?.chunks.length ?? 0) > 12) break;
      }

      // Deduplicate only within this bounded group, retaining source order and metadata.
      const missing = new Map<string, { chunk: VectorChunk; valid: () => boolean }[]>();
      for (const job of jobs) for (const chunk of job.chunks) {
        if (chunk.vector) continue;
        const targets = missing.get(chunk.content) ?? [];
        targets.push({ chunk, valid: job.valid });
        missing.set(chunk.content, targets);
      }
      const entries = [...missing.entries()];
      let cursor = 0;
      while (cursor < entries.length) {
        await this.yieldIfNeeded(epoch);
        if (epoch !== this.epoch) return;
        const policy = this.policy();
        const dual = policy.parallel && !this.helperFailed &&
          (entries.length - cursor >= policy.threshold || !!this.helper);
        const take = () => {
          const batch = [];
          while (cursor < entries.length && batch.length < policy.batch) {
            const entry = entries[cursor++];
            if (entry[1].some(t => t.valid())) batch.push(entry);
          }
          return batch;
        };
        const run = async (batch: typeof entries, helper: boolean) => {
          if (!batch.length) return;
          const texts = batch.map(([text]) => text);
          let vectors: number[][];
          try {
            if (helper && !this.helper) {
              this.helper = new EmbeddingService();
              this.helper.configure(this.model);
            }
            vectors = await (helper ? this.helper! : embeddingService).embedTexts(texts);
          } catch (error) {
            if (!helper || epoch !== this.epoch) throw error;
            this.releaseHelper();
            this.helperFailed = true;
            vectors = await embeddingService.embedTexts(texts);
          }
          batch.forEach(([, targets], j) => {
            for (const { chunk } of targets) chunk.vector = vectors[j];
          });
        };
        const tasks = [run(take(), false)];
        if (dual) tasks.push(run(take(), true));
        const results = await Promise.allSettled(tasks);
        if (epoch !== this.epoch) return;
        if (results.some(r => r.status === 'rejected')) break;
        if (!policy.parallel) this.releaseHelper();
      }
      for (const { id, valid, chunks, width } of jobs) {
        if (valid() && chunks.every(c => c.vector?.length === width)) {
          try { await vectorStore.replaceNoteChunks(id, chunks, valid); }
          catch (error) { console.warn('Index write failed', error); }
        }
      }
      current += groupSize;
    }
  }

  // Use the graph's completed snapshot so imports and sync do not require another disk scan.
  reconcile(notes: Pick<NoteInfo, 'id' | 'title'>[], cache: Map<string, string>, before: Map<string, string>) {
    if (!this.model) return;
    const ids = new Set(notes.map(n => n.id));
    for (const id of before.keys()) {
      if (!ids.has(id)) void this.deleteNote(id).catch(error => console.warn('Index cleanup failed', error));
    }
    let added = false;
    for (const { id, title } of notes) {
      const content = cache.get(id);
      if (content === undefined || before.get(id) === content) continue;
      this.bump(id);
      this.pendingNoteUpdates.set(id, { title, content });
      added = true;
    }
    if (added) void this.flushPendingNotes();
  }

  async syncIndex(notes: NoteInfo[], edits: Map<string, string>) {
    if (!this.model) return;
    const epoch = this.epoch;
    const revision = ++this.syncRevision;
    try {
      const versions = new Map((await vectorStore.versions()).map(v => [v.id, v]));
      if (epoch !== this.epoch || revision !== this.syncRevision) return;
      for (const n of notes) {
        const saved = versions.get(n.id);
        versions.delete(n.id);
        const entry = indexedEntry(n);
        if (entry && saved && saved.hash === entry.hash && saved.model === this.modelKey && saved.title === n.title) continue;
        if (!this.pendingNoteUpdates.has(n.id)) {
          this.bump(n.id);
          this.pendingNoteUpdates.set(n.id, { title: n.title, content: edits.get(n.id), backfill: !saved });
        }
      }
      for (const id of versions.keys()) void this.deleteNote(id).catch(() => {});
      void this.flushPendingNotes();
    } catch (err) { console.warn('Unable to read semantic index versions', err); }
  }

  startVaultIndexing(notes: NoteInfo[]) {
    if (this.model) for (const note of notes) {
      if (!this.pendingNoteUpdates.has(note.id)) this.pendingNoteUpdates.set(note.id, { title: note.title });
    }
    return this.flushPendingNotes();
  }

  deleteNote(id: string) {
    this.bump(id);
    this.pendingNoteUpdates.delete(id);
    return vectorStore.deleteNoteChunks(id);
  }

  deleteFolder(folder: string) {
    for (const id of new Set([...this.pendingNoteUpdates.keys(), ...this.version.keys()])) {
      if (id === folder || id.startsWith(folder + '/')) {
        this.pendingNoteUpdates.delete(id);
        this.bump(id);
      }
    }
    return vectorStore.deleteNoteChunksByPrefix(folder);
  }

  cancelPendingUpdates() {
    this.epoch++;
    this.releaseHelper();
    this.helperFailed = false;
    this.running = undefined;
    this.version.clear();
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.pendingNoteUpdates.clear();
    this.onProgressCallback?.({ isIndexing: false, current: 0, total: 0 });
  }

  async purgeAll() {
    this.cancelPendingUpdates();
    embeddingService.unload();
    await vectorStore.purgeAllVectors();
  }
}

export const indexingCoordinator = new IndexingCoordinator();
