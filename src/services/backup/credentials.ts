import { openDB } from 'idb';

const vault = () =>
  openDB('han_crypto_vault', 1, {
    upgrade(db) {
      db.createObjectStore('keys');
    },
  });
const master = 'master_key_v1';
async function getKey(create: boolean) {
  const db = await vault();
  try {
    const existing: CryptoKey | undefined = await db.get('keys', master);
    if (existing) return existing;
    if (!create) throw Error('Key unavailable');
    const candidate = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    // A second tab may have initialized the vault during generateKey.
    const tx = db.transaction('keys', 'readwrite');
    const concurrent: CryptoKey | undefined = await tx.store.get(master);
    if (!concurrent) await tx.store.add(candidate, master);
    await tx.done;
    return concurrent ?? candidate;
  } finally {
    db.close();
  }
}

const encode = (s: string) => new TextEncoder().encode(s);
export async function legacyKey(value: string) {
  const bytes = Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.slice(0, 12) },
    await getKey(false),
    bytes.slice(12),
  );
  return new TextDecoder().decode(plain);
}

const pending = new Map<string, Promise<void>>();
export function saveCredential(scope: string, secret: string) {
  const task = (pending.get(scope) ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      const db = await vault();
      try {
        if (!secret) return await db.delete('keys', scope);
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const data = await crypto.subtle.encrypt(
          { name: 'AES-GCM', iv, additionalData: encode(scope) },
          await getKey(true),
          encode(secret),
        );
        await db.put('keys', { iv, data }, scope);
      } finally {
        db.close();
      }
    });
  pending.set(scope, task);
  const clear = () => {
    if (pending.get(scope) === task) pending.delete(scope);
  };
  task.then(clear, clear);
  return task;
}

export async function credential(scope: string) {
  await pending.get(scope);
  const db = await vault();
  try {
    const row = await db.get('keys', scope);
    if (!row) return '';
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: row.iv, additionalData: encode(scope) },
      await getKey(false),
      row.data,
    );
    return new TextDecoder().decode(plain);
  } finally {
    db.close();
  }
}
export function aiScope(s: { provider: string; baseUrl: string }) {
  return JSON.stringify(['ai', s.provider, s.baseUrl.trim().replace(/\/+$/, '')]);
}
export const gitScope = (ws: string, mode: string, url: string) =>
  JSON.stringify(['backup', ws, mode, url]);
export async function forgetWorkspace(ws: string) {
  const db = await vault();
  try {
    const prefix = JSON.stringify(['backup', ws]).slice(0, -1) + ',';
    for (const key of await db.getAllKeys('keys'))
      if (String(key).startsWith(prefix)) await db.delete('keys', key);
  } finally {
    db.close();
  }
}
