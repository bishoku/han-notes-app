import { observeIndex } from '@/home/cache';
import { remember } from '@/home/sources';
import { readNoteMetadata } from '@/services/storage/noteMetadata';
import type { FileNode, NoteInfo, TaskInfo, DecisionInfo, BacklinkInfo } from '../storage/types';
import type { DbNoteRecord } from '../storage/IndexedDBStorage';
import { extractTitleFromId, normalizeNoteId } from '@/utils/pathUtils';
import { sourceVersion } from '../ai/chunker';
import { wasm_parse_tasks_from_content, wasm_parse_decisions_from_content } from '@/wasm/han-core/han_core';
import { buildFileTree, clearFileTextCache } from '../storage/browser/fileOps';
import { mapConcurrent } from '../storage/browser/vaultIndexer';

export interface IndexEntry extends NoteInfo {
  stamp: number;
  size: number;
  hash: string;
  refs?: { target: string; line: number; snippet: string }[];
  tasks?: TaskInfo[];
  decisions?: DecisionInfo[];
  relations?: { target: string; type: 'task-ref' | 'decision-ref' }[];
}

interface Snapshot {
  version: number;
  checked: number;
  verified: number;
  entries: IndexEntry[];
  deleted: string[];
}

const SNAPSHOT_VERSION = 2;
const DAY = 86400000;
const nameOf = (key: string) => 'han_workspace_index_' + key;
const metadata = new WeakMap<NoteInfo, string>();
export function indexKey(note: NoteInfo) { return metadata.get(note); }
export function indexedEntry(note: NoteInfo) { return metadata.has(note) ? note as IndexEntry : undefined; }

export function parseEntry(row: DbNoteRecord, size = row.content.length): IndexEntry {
  const { id, content, path, title, updatedAt } = row;
  const fm = content.startsWith('---') ? readNoteMetadata(content) : undefined;
  const tags = row.tags?.length ? row.tags : Array.isArray(fm?.tags) ? fm.tags : [];
  const entry: IndexEntry = { id, path, title: title || extractTitleFromId(id), tags,
    note_type: fm?.type || fm?.note_type || '', stamp: updatedAt, size, hash: sourceVersion(content) };
  if (content.includes('[')) {
    const tasks = wasm_parse_tasks_from_content(content, id);
    const decisions = wasm_parse_decisions_from_content(content, id);
    if (tasks?.length) entry.tasks = tasks;
    if (decisions?.length) entry.decisions = decisions;
  }
  if (content.includes('[[')) {
    content.split('\n').forEach((line, i) => {
      for (const match of line.matchAll(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)) {
        (entry.refs ??= []).push({ target: match[1].trimEnd(), line: i, snippet: line.trim() });
      }
    });
  }
  for (const match of content.matchAll(/<!--\s*(task|decision):(.*?)-->/gis)) {
    try {
      const info = JSON.parse(match[2]);
      const related = info.related_notes || info.relatedNotes;
      if (Array.isArray(related)) for (const target of related) {
        if (typeof target === 'string' && target.trim()) (entry.relations ??= []).push({
          target: target.trim(), type: match[1].toLowerCase() === 'task' ? 'task-ref' : 'decision-ref',
        });
      }
    } catch { /* optional markdown metadata */ }
  }
  return entry;
}

export function backlinks(entries: IndexEntry[], id: string): BacklinkInfo[] {
  const stem = id.split('/').pop();
  const links: BacklinkInfo[] = [];
  for (const entry of entries) {
    if (entry.id === id || !entry.refs) continue;
    let previous = -1;
    for (const ref of entry.refs) {
      if (ref.line === previous || (ref.target !== id && ref.target !== stem)) continue;
      links.push({ source_note_id: entry.id, line_number: ref.line, snippet: ref.snippet });
      previous = ref.line;
    }
  }
  return links;
}

export function request<T>(req: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function openCache(key: string) {
  const req = indexedDB.open(nameOf(key), 1);
  req.onupgradeneeded = () => req.result.createObjectStore('cache');
  const db = await request(req);
  db.onversionchange = () => db.close();
  return db;
}

export function validSnapshot(value: Snapshot, now: number, maxAge = DAY) {
  return value?.version === SNAPSHOT_VERSION && Number.isFinite(value.checked) && value.checked <= now &&
    value.verified <= value.checked && now - value.verified < maxAge &&
    Array.isArray(value.deleted) && Array.isArray(value.entries) &&
    value.entries.every(e => typeof e?.id === 'string' && typeof e.title === 'string' &&
      typeof e.path === 'string' && Array.isArray(e.tags) && typeof e.hash === 'string' &&
      Number.isFinite(e.stamp) && Number.isFinite(e.size) &&
      (!e.refs || Array.isArray(e.refs)) && (!e.relations || Array.isArray(e.relations)) &&
      (!e.tasks || Array.isArray(e.tasks)) && (!e.decisions || Array.isArray(e.decisions)));
}

// The cache is disposable. No metadata or index files are written into a user's directory.
export class WorkspaceIndexService {
  private pending?: Promise<IndexEntry[]>;
  private snapshot?: Snapshot;
  private revision = 0;

  private key: string;
  private source: IDBDatabase | FileSystemDirectoryHandle;
  constructor(key: string, source: IDBDatabase | FileSystemDirectoryHandle) {
    this.key = key;
    this.source = source;
  }

  static async remove(id: string) {
    if (typeof indexedDB === 'undefined') return;
    for (const prefix of ['idb:', 'dir:']) await request(indexedDB.deleteDatabase(nameOf(prefix + id)));
  }

  private tree?: FileNode[];
  private lastRefresh = -Infinity;

  treeFor(notes?: NoteInfo[]) {
    return notes && this.snapshot?.entries === notes ? this.tree : undefined;
  }

  private dirtyPaths = new Set<string>();

  invalidate(path?: string) {
    if (path) this.dirtyPaths.add(path);
    this.lastRefresh = -Infinity;
    this.revision++;
    this.pending = undefined;
  }

  load(reuse = false): Promise<IndexEntry[]> {
    if (this.pending) return this.pending;
    // Opening the editor requests backlinks, tasks, decisions and their registries together.
    if (reuse && this.snapshot && performance.now() - this.lastRefresh < 3000) return Promise.resolve(this.snapshot.entries);
    const generation = this.revision;
    const work = this.refresh(generation).finally(() => {
      if (this.pending === work) this.pending = undefined;
    });
    this.pending = work;
    return work;
  }

  private async refresh(generation: number): Promise<IndexEntry[]> {
    const db = this.snapshot ? undefined : await openCache(this.key).catch(() => undefined);
    try {
      let old = this.snapshot;
      if (!old && db) {
        try {
          const tx = db.transaction('cache');
          const store = tx.objectStore('cache');
          const saved = request(store.get('snapshot'));
          const handle = 'isSameEntry' in this.source ? request(store.get('directory')) : undefined;
          const [data, dir] = await Promise.all([saved, handle]);
          if (data && (!handle || (dir && await dir.isSameEntry(this.source)))) old = JSON.parse(data);
        } catch { /* rebuild unreadable cache */ }
      }
      const now = Date.now();
      // File timestamps can be preserved by external tools. Recheck directory content periodically.
      if (old && !validSnapshot(old, now, 'transaction' in this.source ? Infinity : 7 * DAY)) old = undefined;
      const state: Snapshot = { version: SNAPSHOT_VERSION, checked: now, verified: old?.verified ?? now, entries: [], deleted: [] };
      const changed = 'transaction' in this.source
        ? await this.fromDatabase(this.source, state, old)
        : await this.fromDirectory(this.source, state, old);
      if (generation !== this.revision) return this.load();
      this.lastRefresh = performance.now();
      this.dirtyPaths.clear();
      this.snapshot = changed ? state : old!;
      const entries = this.snapshot.entries;
      for (const note of entries) metadata.set(note, this.key);
      const workspace = this.key.slice(this.key.indexOf(':')+1);
      remember(workspace,entries);
      observeIndex(workspace,entries);
      if (changed) {
        const target = db ?? await openCache(this.key).catch(() => undefined);
        if (!target) return entries;
        try {
          const store = target.transaction('cache', 'readwrite').objectStore('cache');
          if (!old) store.delete('postings-v1');
          if ('isSameEntry' in this.source) store.put(this.source, 'directory');
          store.put(JSON.stringify(state), 'snapshot');
        } catch { /* quota or structured-clone failure: keep the in-memory result */ }
        finally { if (!db) target.close(); }
      }
      return entries;
    } finally { db?.close(); }
  }

  private async fromDatabase(db: IDBDatabase, state: Snapshot, old?: Snapshot): Promise<boolean> {
    const store = db.transaction('notes').objectStore('notes');
    if (!old) {
      const rows: DbNoteRecord[] = await request(store.getAll());
      for (const row of rows) {
        if (row.deleted) state.deleted.push(row.id);
        else state.entries.push(parseEntry(row));
      }
      return true;
    }
    // Read keys and timestamp deltas from one consistent transaction. Include equal timestamps.
    const [keys, rows] = await Promise.all([
      request(store.getAllKeys()) as Promise<string[]>,
      request(store.index('updatedAt').getAll(IDBKeyRange.lowerBound(old.checked))) as Promise<DbNoteRecord[]>,
    ]);
    const entries = new Map(old.entries.map(e => [e.id, e]));
    const deleted = new Set(old.deleted);
    const incoming = new Set(rows.map(row => row.id));
    const missing = keys.filter(id => !entries.has(id) && !deleted.has(id) && !incoming.has(id));
    if (missing.length > 100 && missing.length > keys.length / 2) return this.fromDatabase(db, state);
    if (missing.length) {
      const added = db.transaction('notes').objectStore('notes');
      rows.push(...await Promise.all(missing.map(id => request(added.get(id)))));
    }
    if (!rows.length && keys.length === entries.size + deleted.size) return false;
    for (const row of rows) {
      if (!row) continue;
      if (row.deleted) { deleted.add(row.id); entries.delete(row.id); }
      else { deleted.delete(row.id); entries.set(row.id, parseEntry(row)); }
    }
    for (const id of keys) {
      const entry = entries.get(id);
      if (entry) state.entries.push(entry);
      else if (deleted.has(id)) state.deleted.push(id);
    }
    return true;
  }

  private async fromDirectory(dir: FileSystemDirectoryHandle, state: Snapshot, old?: Snapshot) {
    const previous = new Map(old?.entries.map(e => [e.path, e]));
    const files = new Map<string, FileSystemFileHandle>();
    const tree = await buildFileTree(dir, '', files);
    let changed = !old || files.size !== previous.size;
    state.entries = await mapConcurrent([...files], 12, async ([path, handle]) => {
      const file = await handle.getFile();
      const cached = previous.get(path);
      if (!this.dirtyPaths.has(path) && cached && cached.stamp === file.lastModified && cached.size === file.size) return cached;
      changed = true;
      clearFileTextCache(path);
      return parseEntry({ id: normalizeNoteId(path), path, title: handle.name.slice(0, -3), tags: [],
        content: await file.text(), updatedAt: file.lastModified, deleted: false }, file.size);
    });
    this.tree = tree;
    state.entries.sort((a,b) => a.title.localeCompare(b.title));
    return changed;
  }
}
