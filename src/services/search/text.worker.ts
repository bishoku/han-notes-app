import { TextIndex, type Document, type Scope } from './textIndex';
import type { SearchFilterType } from './hybridSearchService';

type Saved = Document & { version: string };
type Query = {
  id: number; filter: SearchFilterType; scope: Scope; query: string;
  changes: (Document & { lazy?: boolean })[]; removed: string[];
  bootstrap?: { key: string; docs: Saved[] };
};

const index = new TextIndex();
const loaded = new Set<string>();
let receive: (data: Map<string, string>) => void;
function read(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return Promise.resolve(new Map());
  return new Promise(resolve => {
    receive = resolve;
    self.postMessage({ read: ids });
  });
}

async function cache(key: string) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('han_workspace_index_' + key, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('cache');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
  });
}

// Only committed documents enter the persistent postings. Preview text and drafts stay in memory.
async function initialize({ key, docs }: NonNullable<Query['bootstrap']>) {
  const db = await cache(key).catch(() => undefined);
  try {
    const versions = new Map<string, string>();
    if (db) try {
      const saved = await new Promise<{ json: string; versions: [string,string][] }>((resolve, reject) => {
        const req = db.transaction('cache').objectStore('cache').get('postings-v1');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      if (saved) {
        index.restore(saved.json, saved.versions.map(([id]) => ({ id, body: '', title: '', tags: [] })));
        for (const [id, version] of saved.versions) versions.set(id, version);
      }
    } catch { /* disposable index */ }
    const changed = docs.filter(d => !d.version || versions.get(d.id) !== d.version);
    const ids = new Set(docs.map(d => d.id));
    const removed = [...versions.keys()].filter(id => !ids.has(id));
    const bodies = await read(changed.map(d => d.id));
    index.update(changed.map(doc => ({ ...doc, body: bodies.get(doc.id) ?? '' })), removed);
    for (const id of bodies.keys()) loaded.add(id);
    index.metadata(docs);
    if (db && (removed.length || changed.length) && bodies.size === changed.length) {
      try {
        db.transaction('cache', 'readwrite').objectStore('cache').put({
          json: index.serialize(), versions: docs.map(d => [d.id, d.version]),
        }, 'postings-v1');
      } catch { /* keep searching in memory */ }
    }
  } finally { db?.close(); }
}

async function search({ id, bootstrap, changes, removed, query, filter, scope }: Query) {
  if (bootstrap) await initialize(bootstrap);
  const bodies = await read(changes.filter(d => d.lazy).map(d => d.id));
  for (const doc of changes) {
    if (doc.lazy) doc.body = bodies.get(doc.id) ?? '';
    loaded.add(doc.id);
  }
  for (const key of removed) loaded.delete(key);
  index.update(changes, removed);
  const snippets = await read(index.missing(query, filter, scope, loaded));
  for (const [key, body] of snippets) {
    index.hydrate(key, body);
    loaded.add(key);
  }
  self.postMessage({ id, results: index.search(query, filter, scope) });
}

let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  if (data.bodies) receive(data.bodies);
  else queue = queue.then(() => search(data)).catch(() => self.postMessage({ id: data.id, results: [] }));
};
