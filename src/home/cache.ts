import { shift, week, summarize, type Activity, type Summary, type Ref, type Position } from './summary';
import type { IndexEntry } from '@/services/workspace/WorkspaceIndexService';

const restored = new Map<string, Position[]>();
export function position(id: string, note: string) {
  return restored.get(id)?.find((p) => p.id === note);
}
export function savePosition(id: string, position: Position) {
  optional(
    mutate(id, (s) =>
      s.private
        ? s
        : {
            ...s,
            positions: [position, ...(s.positions ?? []).filter((p) => p.id !== position.id)].slice(0, 5),
          },
    ),
  );
}
const event = 'han:home-updated';
export const homeKey = 'han_home_start';
export const privacyKey = 'han_home_hidden';
export function subscribeHome(fn: () => void) {
  const storage = (e: StorageEvent) => {
    if (e.key === event) fn();
  };
  window.addEventListener(event, fn);
  window.addEventListener('storage', storage);
  return () => {
    window.removeEventListener(event, fn);
    window.removeEventListener('storage', storage);
  };
}
function db() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('han_home_v1', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('cards', { keyPath: 'id' });
    req.onblocked = () => reject(Error('Home storage blocked'));
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
}
export async function cards(id?: string): Promise<Summary[]> {
  const conn = await db();
  try {
    return await new Promise<Summary[]>((resolve, reject) => {
      const req = conn.transaction('cards').objectStore('cards').getAll(id);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const result: Summary[] = req.result.filter((s) => {
          if (!s || typeof s.id !== 'string' || s.deleted) return false;
          const valid = (v: Ref) =>
            v && typeof v.title === 'string' && typeof v.id === 'string' && Number.isFinite(v.time);
          return (
            (!s.edited || valid(s.edited)) &&
            [s.recent, s.favorites].every((a) => !a || (Array.isArray(a) && a.every(valid))) &&
            (!s.group || typeof s.group === 'string') &&
            (!s.events ||
              Object.values(s.events).every(
                (v) => v && typeof v === 'object' && Object.values(v).every(Number.isFinite),
              )) &&
            [s.checked, s.count, s.older, s.pending, s.deferred, s.undated].every(
              (v) => v === undefined || Number.isFinite(v),
            ) &&
            [s.due, s.changed].every((v) => !v || Object.values(v).every(Number.isFinite))
          );
        });
        for (const s of result)
          restored.set(
            s.id,
            !s.private && Array.isArray(s.positions)
              ? s.positions.filter(
                  (p) =>
                    p?.head &&
                    p.anchor &&
                    p.first &&
                    [p.head, p.first, p.anchor].every(
                      (q) => Number.isInteger(q.number) && Number.isInteger(q.column),
                    ),
                )
              : [],
          );
        resolve(result);
      };
    });
  } finally {
    conn.close();
  }
}
// Read/modify/write inside one transaction. Deletion leaves a tombstone for late workers.
export async function mutate(id: string, edit: (s: Summary) => Summary | null) {
  if (typeof indexedDB === 'undefined') return;
  const conn = await db();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = conn.transaction('cards', 'readwrite');
      const store = tx.objectStore('cards');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      const r = store.get(id);
      r.onsuccess = () => {
        if (r.result?.deleted) return;
        const state = r.result ?? { id };
        let next: Summary | null;
        try {
          next = edit(state);
        } catch {
          tx.abort();
          return;
        }
        if (next === state) return;
        if (next?.private) {
          delete next.recent;
          delete next.edited;
          delete next.favorites;
          delete next.positions;
        }
        restored.set(id, next?.positions ?? []);
        store.put(next ?? { id, deleted: true });
      };
    });
    window.dispatchEvent(new Event(event));
    try {
      localStorage.setItem(event, String(Date.now()));
    } catch {
      /* optional cross-tab update */
    }
  } finally {
    conn.close();
  }
}
export function patch(id: string, fields: Partial<Summary>) {
  return mutate(id, (s) => ({ ...s, ...fields }));
}
export function optional(p: Promise<unknown>) {
  void p.catch(() => {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('han:summary-error'));
  });
}
export function visit(id: string, note: Ref, edited = false) {
  optional(
    mutate(id, (s) => {
      if (
        s.private ||
        note.time <= (s.cleared ?? 0) ||
        s.recent?.some((r) => r.id === note.id && r.time > note.time)
      )
        return s;
      const recent = [...(s.recent ?? []).filter((x) => x.id !== note.id), note]
        .sort((a, b) => b.time - a.time)
        .slice(0, 5);
      return { ...s, recent, edited: edited && note.time >= (s.edited?.time ?? 0) ? note : s.edited };
    }),
  );
}
export function activity(id: string, kind: Activity, n = 1) {
  if (!n) return;
  const at = Date.now();
  optional(
    mutate(id, (s) => {
      if (at <= (s.cleared ?? 0)) return s;
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const events = s.zone === zone ? (s.events ?? {}) : {};
      const stamp = Math.floor(at / 60000) * 60000;
      events[stamp] = { ...events[stamp], [kind]: (events[stamp]?.[kind] ?? 0) + n };
      const cutoff = +shift(week().start, -49);
      for (const k of Object.keys(events)) if (+k < cutoff) delete events[k];
      return { ...s, zone, started: s.zone === zone ? (s.started ?? at) : at, events };
    }),
  );
}
const pending = new Map<string, ReturnType<typeof setTimeout>>();
export function observeIndex(id: string, entries: IndexEntry[]) {
  if (!id || typeof window === 'undefined') return;
  clearTimeout(pending.get(id));
  const date = new Date();
  pending.set(
    id,
    setTimeout(() => {
      pending.delete(id);
      const data = summarize(entries, date);
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      optional(
        mutate(id, (s) => {
          if ((s.checked ?? 0) > +date || (s.cleared ?? 0) >= +date) return s;
          const start = +shift(week(date).start, -49);
          const events =
            s.zone === zone
              ? Object.fromEntries(Object.entries(s.events ?? {}).filter(([key]) => +key >= start))
              : {};
          const ids = new Set(entries.map((e) => e.id));
          return {
            ...s,
            ...data,
            zone,
            events,
            recent: s.recent?.filter((r) => ids.has(r.id) || r.time > +date),
            edited: s.edited && (ids.has(s.edited.id) || s.edited.time > +date) ? s.edited : undefined,
            positions: s.positions?.filter((r) => ids.has(r.id)),
            started: s.zone === zone ? (s.started ?? +date) : +date,
          };
        }),
      );
    }, 100),
  );
}
export function forget(id: string) {
  clearTimeout(pending.get(id));
  pending.delete(id);
  optional(mutate(id, () => null));
}
export function clearHome(id: string, hide?: boolean) {
  return mutate(id, (s) => ({
    id,
    pin: s.pin,
    group: s.group,
    private: hide ?? s.private,
    cleared: Date.now(),
  }));
}
