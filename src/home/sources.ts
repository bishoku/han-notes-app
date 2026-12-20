import type { Workspace } from '@/services/workspace/types';
import type { IndexEntry } from '@/services/workspace/WorkspaceIndexService';
import { workspaceManager } from '@/services/workspace/workspaceManager';
import { day, week } from './summary';
import type { Ref } from './summary';
import { sourceVersion } from '@/services/ai/chunker';

// Only the most recent active index is retained, by reference. No snapshot is
// deserialized just to render cards. Review details require an explicit action.
let latest: { id: string; entries: IndexEntry[] } | undefined;
export function remember(id: string, entries: IndexEntry[]) {
  latest = { id, entries };
}
export function release(id: string) {
  if (latest?.id === id) latest = undefined;
}
export function cachedEntries(id: string) {
  return latest?.id === id ? latest.entries : undefined;
}

export function read<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function existing<T>(name: string, fn: (db: IDBDatabase) => Promise<T>): Promise<T> {
  const req = indexedDB.open(name);
  req.onupgradeneeded = () => req.transaction?.abort();
  const db = await read(req);
  try {
    return await fn(db);
  } finally {
    db.close();
  }
}
export async function folder(ws: Workspace, ask = false) {
  const handle = await workspaceManager.getDirectoryHandle(ws.id);
  if (!handle) throw Error('unavailable');
  const options = { mode: 'readwrite' };
  const permission = await (handle as any).queryPermission(options);
  if (permission !== 'granted' && (!ask || (await (handle as any).requestPermission(options)) !== 'granted'))
    throw Error('permission');
  return handle;
}
export async function entriesFor(ws: Workspace): Promise<IndexEntry[]> {
  const dir = ws.storageType === 'browser' ? await folder(ws) : undefined;
  const current = cachedEntries(ws.id);
  if (current) return current;
  if (ws.storageType === 'tauri') throw Error('unavailable');
  return existing('han_workspace_index_' + (dir ? 'dir:' : 'idb:') + ws.id, async (db) => {
    const store = db.transaction('cache').objectStore('cache');
    const [raw, handle] = await Promise.all([
      read(store.get('snapshot')),
      dir ? read(store.get('directory')) : null,
    ]);
    if (dir && !(await dir.isSameEntry(handle))) throw Error('changed');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.entries) || parsed.version !== 2) throw Error('unavailable');
    return parsed.entries;
  });
}

export async function readSource(ws: Workspace, id: string): Promise<string> {
  if (ws.storageType === 'indexeddb') {
    return existing(ws.id === 'default' ? 'han_notes_db' : 'han_notes_db_' + ws.id, async (db) => {
      const row = await read(db.transaction('notes').objectStore('notes').get(id));
      if (!row || row.deleted) throw Error('missing');
      return row.content;
    });
  }
  if (ws.storageType === 'browser') {
    let dir = await folder(ws);
    const parts = id.split('/');
    const name = parts.pop()!;
    for (const part of parts) dir = await dir.getDirectoryHandle(part);
    return (await (await dir.getFileHandle(name + '.md')).getFile()).text();
  }
  const { TauriStorage } = await import('@/services/storage/TauriStorage');
  const provider = new TauriStorage();
  if (ws.folderPath !== (await provider.getVaultPath())) throw Error('changed');
  return provider.readNote(id);
}
export async function verified(ws: Workspace, ref: Ref) {
  const text = await readSource(ws, ref.id);
  if (ref.hash && sourceVersion(text) !== ref.hash) throw Error('changed');
  return text;
}
export function reviewRows(entries: IndexEntry[], now = new Date()) {
  const w = week(now);
  const rows: Ref[][] = Array.from({ length: 7 }, () => []);
  const byId = new Map(entries.map((e) => [e.id, e]));
  for (const e of entries) {
    const ref = { id: e.id, title: e.title, time: e.stamp, hash: e.hash };
    if (e.stamp >= +w.start && e.stamp <= +now) rows[3].push(ref);
    for (const t of e.tasks ?? []) {
      if (t.completed) continue;
      const due = t.end_date?.slice(0, 10);
      const group = !due ? 4 : due < w.today ? 0 : due < w.until ? 1 : -1;
      if (group >= 0)
        rows[group].push({
          ...ref,
          title: t.content,
          line: t.line_number,
          time: due ? new Date(due + 'T00:00:00').getTime() : 0,
        });
    }
    for (const d of e.decisions ?? []) {
      if (d.status === 'draft' || d.status === 'deferred')
        rows[d.status === 'draft' ? 2 : 5].push({ ...ref, title: d.content, line: d.line_number });
      if (d.related_notes?.length) {
        for (const task of d.related_notes.flatMap((id) => byId.get(id)?.tasks ?? [])) {
          rows[6].push({
            ...ref,
            title: d.content + ' → ' + (task.completed ? '✓ ' : '○ ') + task.content,
            line: d.line_number,
          });
        }
      }
    }
  }
  for (const group of rows) group.sort((a, b) => (group === rows[3] ? b.time - a.time : a.time - b.time));
  return rows;
}
export function weeklyText(
  name: string,
  rows: Ref[][],
  labels: string[],
  priorities: string,
  now = new Date(),
) {
  return [
    '# ' + name + ' · ' + week(now).from + ' — ' + day(now),
    ...rows.flatMap((group, i) =>
      group.length
        ? [
            '',
            '## ' + labels[i],
            ...group.map((r) => '- ' + r.title.replace(/[\r\n]+/g, ' ') + ' · [[' + r.id + ']]'),
          ]
        : [],
    ),
    '',
    '## ' + labels[7],
    priorities,
  ].join('\n');
}
