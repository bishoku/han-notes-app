import { openVectorDb, STORE_NAME } from './vectorDb';
import { pack, scan, type ScanOptions } from './vectorScan';
import type { VectorChunk } from './types';

async function load(name: string, width: number, keys?: Set<string>) {
  const db = await openVectorDb(name);
  try {
    const tx = db.transaction(STORE_NAME);
    const store = tx.objectStore(STORE_NAME);
    const requests = keys
      ? [...keys].map(key => store.index('noteId').getAll(key))
      : [store.getAll()];
    const rows = await Promise.all(requests.map(request => new Promise<VectorChunk[]>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    })));
    return pack(rows.length === 1 ? rows[0] : rows.flat(), width);
  } finally { db.close(); }
}

type Query = { id: number; name: string; query: number[]; topK: number; min: number; options: ScanOptions };
let base: ReturnType<typeof pack> | undefined;
let updates: ReturnType<typeof pack> | undefined;
const changed = new Set<string>();

async function search({ id, name, query, topK, min, options }: Query) {
  // Compact periodically. Between compactions, skip old versions and scan the small overlay.
  if (!base || base.width !== query.length || changed.size > 64) {
    base = await load(name, query.length);
    changed.clear();
    updates = undefined;
  } else if (changed.size && !updates) {
    updates = await load(name, query.length, changed);
  }
  const results = scan(base, query, topK, min, changed.size ? { ...options, exclude: changed } : options);
  if (updates) {
    results.push(...scan(updates, query, topK, min, options));
    results.sort((a, b) => b.similarity - a.similarity);
  }
  self.postMessage({ id, results: results.slice(0, topK) });
}

// Keep invalidations ordered with respect to pending IndexedDB reads.
let chain = Promise.resolve();
self.onmessage = ({ data }) => {
  chain = chain.then(async () => {
    if (data.changed !== undefined) {
      changed.add(data.changed);
      updates = undefined;
    } else await search(data);
  }).catch(() => {
    base = undefined;
    self.postMessage({ id: data.id, results: [] });
  });
};
