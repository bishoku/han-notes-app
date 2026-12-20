import { getActiveStorageProvider, BrowserStorage, IndexedDBStorage } from '../storage';
import type { DbAssetRecord } from '../storage/IndexedDBStorage';
import { request } from '../workspace/WorkspaceIndexService';

export interface BackupFile {
  path: string;
  size: number;
  read: () => Promise<Uint8Array>;
}
export function allowed(path: string, assets: boolean) {
  const parts = path.split('/');
  if (
    parts.some(
      (p) =>
        !p ||
        p === '.' ||
        p === '..' ||
        p.includes('\\') ||
        [...p].some((c) => c.charCodeAt(0) < 32) ||
        (p.startsWith('.') && p !== '.attachments'),
    )
  )
    return false;
  if (parts.includes('.attachments') || parts.includes('_assets'))
    return (
      assets &&
      /\.(png|jpe?g|webp|gif|avif|svg|pdf|excalidraw|drawio|mmd|webm|mp4|mp3|wav|ogg|txt|json)$/i.test(path)
    );
  return path.endsWith('.md');
}

export async function collectFiles(ws: string, assets: boolean, signal: AbortSignal) {
  const source = getActiveStorageProvider();
  const files: BackupFile[] = [];
  if (source instanceof BrowserStorage && source.getActiveWorkspaceId() === ws) {
    const visit = async (dir: FileSystemDirectoryHandle, prefix: string) => {
      for await (const item of (dir as any).values()) {
        signal.throwIfAborted();
        const path = prefix + item.name;
        if (item.kind === 'directory') {
          if (!item.name.startsWith('.') || (assets && item.name === '.attachments'))
            await visit(item, path + '/');
        } else if (allowed(path, assets)) {
          const f: File = await item.getFile();
          files.push({ path, size: f.size, read: async () => new Uint8Array(await f.arrayBuffer()) });
        }
      }
    };
    await visit(source.getDirectoryHandle()!, '');
  } else if (source instanceof IndexedDBStorage && source.getWorkspaceId() === ws) {
    const db = await source.getDb();
    signal.throwIfAborted();
    const tx = db.transaction(['notes', 'assets']);
    const [notes, attachments] = await Promise.all([
      request(tx.objectStore('notes').getAll()),
      assets ? (request(tx.objectStore('assets').getAll()) as Promise<DbAssetRecord[]>) : [],
    ]);
    for (const note of notes)
      if (!note.deleted && allowed(note.path, false)) {
        const bytes = new TextEncoder().encode(note.content);
        files.push({ path: note.path, size: bytes.length, read: async () => bytes });
      }
    for (const a of attachments)
      if (allowed(a.path, true) && !a.path.endsWith('.md'))
        files.push({ path: a.path, size: a.bytes.byteLength, read: async () => new Uint8Array(a.bytes) });
  } else throw Error('Unsupported workspace');
  return files;
}

export async function digest(bytes: Uint8Array) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('');
}
