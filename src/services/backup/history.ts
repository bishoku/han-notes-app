import { openDB, deleteDB, type DBSchema } from 'idb';

export type Reason = 'initial' | 'automatic' | 'manual' | 'delete' | 'restore';
export type Limits = { days: number; mb: number };
export interface Version {
  key: string;
  note: string;
  time: number;
  bytes: number;
  reason: Reason;
}
interface HistoryDB extends DBSchema {
  versions: { key: string; value: Version; indexes: { note: string; time: number } };
  bodies: { key: string; value: string };
  usage: { key: string; value: { used: number; latest: number; checked: number } };
}
const name = (workspace: string) => 'han_versions_v1:' + workspace;
async function open(workspace: string) {
  if (!workspace) throw Error('Workspace unavailable');
  return openDB<HistoryDB>(name(workspace), 2, {
    upgrade(db, previous) {
      db.createObjectStore('usage');
      if (previous) return;
      const store = db.createObjectStore('versions', { keyPath: 'key' });
      store.createIndex('note', 'note');
      store.createIndex('time', 'time');
      db.createObjectStore('bodies');
    },
  });
}

export function prune(rows: Version[], limits: Limits, now: number, keep?: string) {
  let used = rows.reduce((total, r) => total + r.bytes, 0);
  const removed: string[] = [];
  const max = limits.mb * 1048576;
  for (const row of [...rows].sort((a, b) => a.time - b.time)) {
    if (row.reason === 'manual' || row.key === keep) continue;
    if (row.time < now - limits.days * 86400000 || used > max) {
      removed.push(row.key);
      used -= row.bytes;
    }
  }
  return { used, removed, over: used > max };
}

export async function saveVersion(
  workspace: string,
  note: string,
  body: string,
  reason: Reason,
  limits: Limits,
) {
  const db = await open(workspace);
  try {
    const tx = db.transaction(['versions', 'bodies', 'usage'], 'readwrite');
    const meta = tx.objectStore('versions'),
      bodies = tx.objectStore('bodies');
    const stats = tx.objectStore('usage');
    const usage = await stats.get('total');
    const now = Date.now();
    const last = (await meta.index('note').getAll(note)).sort((a, b) => b.time - a.time)[0];
    const same = last && (await bodies.get(last.key)) === body;
    const key = same ? last.key : crypto.randomUUID();
    const row = same
      ? last
      : { key, note, time: Math.max(now, (usage?.latest ?? 0) + 1), reason, bytes: new Blob([body]).size };
    if (same && reason === 'manual') row.reason = 'manual';
    let used = (usage?.used ?? 0) + (same ? 0 : row.bytes);
    let checked = usage?.checked ?? 0;
    // Avoid a workspace-wide metadata scan on every save, including bulk deletes.
    if (!usage || now - checked >= 86400000 || used > limits.mb * 1048576) {
      const rows = await meta.getAll();
      if (!same) rows.push(row);
      const plan = prune(rows, limits, now, key);
      if (plan.over) throw Error('History quota exceeded');
      used = plan.used;
      checked = now;
      for (const id of plan.removed) {
        await meta.delete(id);
        await bodies.delete(id);
      }
    }
    await meta.put(row);
    if (!same) await bodies.put(body, key);
    await stats.put({ used, latest: Math.max(row.time, usage?.latest ?? 0), checked }, 'total');
    await tx.done;
    return key;
  } finally {
    db.close();
  }
}

export async function maintain(workspace: string, limits: Limits) {
  const db = await open(workspace);
  try {
    const tx = db.transaction(['versions', 'bodies', 'usage'], 'readwrite');
    const meta = tx.objectStore('versions');
    const rows = await meta.getAll();
    const plan = prune(rows, limits, Date.now());
    if (plan.over) return plan;
    for (const key of plan.removed) {
      await meta.delete(key);
      await tx.objectStore('bodies').delete(key);
    }
    await tx
      .objectStore('usage')
      .put(
        { used: plan.used, latest: rows.reduce((n, r) => Math.max(r.time, n), 0), checked: Date.now() },
        'total',
      );
    await tx.done;
    return plan;
  } finally {
    db.close();
  }
}

export async function listVersions(workspace: string, note?: string) {
  const db = await open(workspace);
  try {
    const rows = note ? await db.getAllFromIndex('versions', 'note', note) : await db.getAll('versions');
    return rows.sort((a, b) => b.time - a.time);
  } finally {
    db.close();
  }
}

export async function readVersion(workspace: string, note: string, key: string) {
  const db = await open(workspace);
  try {
    const tx = db.transaction(['versions', 'bodies']);
    const row = await tx.objectStore('versions').get(key);
    const text = await tx.objectStore('bodies').get(key);
    if (row?.note !== note || typeof text !== 'string') throw Error('Version unavailable');
    return text;
  } finally {
    db.close();
  }
}

export async function moveVersions(workspace: string, from: string, to: string, file = false) {
  const db = await open(workspace);
  try {
    const tx = db.transaction('versions', 'readwrite');
    for (const row of await tx.store.getAll()) {
      if ((file && row.note === from) || (!file && row.note.startsWith(from + '/'))) {
        await tx.store.put({ ...row, note: to + row.note.slice(from.length) });
      }
    }
    await tx.done;
  } finally {
    db.close();
  }
}
export const deleteHistory = (workspace: string) => deleteDB(name(workspace));
