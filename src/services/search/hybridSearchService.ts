import { storage } from '@/services/storage';
import { indexedEntry, indexKey } from '@/services/workspace/WorkspaceIndexService';
import { mapConcurrent } from '@/services/storage/browser/vaultIndexer';
import { useNoteStore } from '@/store/noteStore';
import { useGraphStore } from '@/store/graphStore';
import { useEditorDraft } from '@/store/editorDraft';
import { vectorStore } from '@/services/ai/vectorStore';
import { embeddingService } from '@/services/ai/embeddingService';
import { indexingCoordinator } from '@/services/ai/indexingCoordinator';
import { sourceVersion } from '@/services/ai/chunker';
import { inScope, type Document, type Scope } from './textIndex';

export type SearchFilterType = 'all' | 'semantic' | 'notes' | 'tasks' | 'decisions' | 'tags';

export interface SearchMatchItem {
  id: string;
  noteId: string;
  title: string;
  path: string;
  heading?: string;
  snippet: string;
  matchType: 'title' | 'heading' | 'content' | 'semantic' | 'task' | 'decision' | 'tag';
  similarityScore?: number; // 0.00 - 1.00
  matchedKeywords: string[];
  tags: string[];
  isCompletedTask?: boolean;
  decisionStatus?: string | null;
  lineNumber?: number;
  score: number;
}

class HybridSearchService {
  private hashes = new Map<string, string>();
  private snapshot = new Map<string, Document>();
  private last?: { notes: unknown; cache: unknown; active: string | null; text: string; draft: unknown };
  private worker?: Worker;
  private seq = 0;
  private pending = new Map<number, (hits: SearchMatchItem[]) => void>();

  reset() {
    this.worker?.terminate();
    this.worker = undefined;
    this.hashes.clear();
    this.snapshot.clear();
    this.last = undefined;
    for (const done of this.pending.values()) done([]);
    this.pending.clear();
  }

  private lexical(query: string, filter: SearchFilterType, scope: Scope) {
    if (!this.worker) {
      this.worker = new Worker(new URL('./text.worker.ts', import.meta.url), { type: 'module' });
      const worker = this.worker;
      this.worker.onmessage = async ({ data }) => {
        if (data.read) {
          if (worker !== this.worker) return;
          try {
            const bodies = storage.readBodies ? await storage.readBodies(data.read)
              : new Map(await mapConcurrent<string, [string, string]>(data.read, 12, async id => {
                if (worker !== this.worker) throw new Error('Workspace changed');
                return [id, await storage.readNote(id)];
              }));
            if (worker === this.worker) worker.postMessage({ bodies });
          } catch { worker.postMessage({ bodies: new Map() }); }
          return;
        }
        this.pending.get(data.id)?.(data.results);
        this.pending.delete(data.id);
      };
      this.worker.onerror = () => this.reset();
    }
    const { notes, currentNoteId, currentNoteContent } = useNoteStore.getState();
    const { pending } = useEditorDraft.getState();
    const cache = useGraphStore.getState().noteContentsCache;
    const changes: (Document & { lazy?: boolean })[] = [];
    const bootstrap = !this.last && notes.length && indexKey(notes[0])
      ? { key: indexKey(notes[0]), docs: notes.map(n => {
          const e = indexedEntry(n);
          return { id: n.id, title: n.title, tags: n.tags, body: '', version: e && [e.hash,e.size,e.stamp,n.title,...n.tags].join('|') };
        }) } : undefined;
    let removed: string[] = [];
    const last = this.last;
    if (!last || last.notes !== notes || last.cache !== cache || last.active !== currentNoteId ||
        last.text !== currentNoteContent || last.draft !== pending) {
      this.last = { notes, cache, active: currentNoteId, text: currentNoteContent, draft: pending };
      const live = new Set<string>();
      for (const note of notes) {
        const { id, title, tags } = note;
        live.add(id);
        const liveText = pending?.id === id ? pending.text : id === currentNoteId ? currentNoteContent : cache.get(id);
        const body = liveText ?? '';
        const entry = indexedEntry(note);
        const lazy = liveText === undefined && !!entry;
        const hash = lazy ? entry.hash : sourceVersion(body);
        const old = this.snapshot.get(id);
        if (old && this.hashes.get(id) === hash && old.title === title && old.body === body && old.tags === tags) continue;
        const doc = { id, title, tags: tags ?? [], body };
        this.snapshot.set(id, doc);
        this.hashes.set(id, hash);
        if (!bootstrap || !lazy) changes.push({ ...doc, lazy });
      }
      removed = [...this.snapshot.keys()].filter(id => !live.has(id));
      for (const id of removed) { this.snapshot.delete(id); this.hashes.delete(id); }
    }
    const id = ++this.seq;
    return new Promise<SearchMatchItem[]>(resolve => {
      this.pending.set(id, resolve);
      this.worker!.postMessage({ id, bootstrap, changes, removed, query, filter, scope });
    });
  }

  async search(query: string, filter: SearchFilterType, scope: Scope, signal: AbortSignal,
    display: (hits: SearchMatchItem[], loading: boolean) => void) {
    const workspace = vectorStore.getActiveWorkspaceId();
    const modelKey = indexingCoordinator.modelKey;
    const valid = () => !signal.aborted && workspace === vectorStore.getActiveWorkspaceId();
    const hits = await this.lexical(query, filter, scope);
    if (!valid()) return;
    const semantic = !!modelKey && query.length >= 3 && ['all', 'semantic', 'notes'].includes(filter)
      && !query.startsWith('"') && !query.startsWith('#');
    display(hits, semantic);
    if (!semantic) return;
    await new Promise(resolve => setTimeout(resolve, 200));
    if (!valid() || modelKey !== indexingCoordinator.modelKey) return;
    const vector = await embeddingService.embedQuery(query);
    if (!valid() || modelKey !== indexingCoordinator.modelKey) return;
    const allowed = new Set<string>();
    for (const doc of this.snapshot.values()) if (inScope(doc, scope)) allowed.add(doc.id);
    const matches = await vectorStore.searchSimilar(vector, 20, 0.18, { modelKey, allowed });
    if (!valid() || modelKey !== indexingCoordinator.modelKey) return;
    const merged = new Map(hits.map((h, i) => [h.noteId, { ...h, score: (h.score >= 10000 ? 1 : 0) + 1 / (61 + i) }]));
    const seen = new Set<string>();
    for (const { chunk, similarity } of matches) {
      const doc = this.snapshot.get(chunk.noteId);
      if (!doc || seen.has(doc.id) || chunk.sourceHash !== this.hashes.get(doc.id)) continue;
      seen.add(doc.id);
      const score = 1 / (60 + seen.size);
      const hit = merged.get(doc.id);
      if (hit) hit.score += score;
      else merged.set(doc.id, { id: doc.id, noteId: doc.id, title: doc.title, path: doc.id, tags: doc.tags,
        heading: chunk.heading, lineNumber: chunk.lineNumber, snippet: chunk.content.slice(0, 200),
        matchType: 'semantic', similarityScore: similarity, matchedKeywords: [], score });
    }
    display([...merged.values()].sort((a, b) => b.score - a.score).slice(0, 100), false);
  }
}

export const hybridSearchService = new HybridSearchService();
