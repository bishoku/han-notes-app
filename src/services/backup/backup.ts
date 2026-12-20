import { openDB, deleteDB } from 'idb';
import { Buffer } from 'buffer';
import git from 'isomorphic-git';
import { credential, gitScope } from './credentials';
import { collectFiles, digest, type BackupFile } from './files';
import {
  BackupError,
  bitbucketCommit,
  localBranch,
  localCommit,
  refHead,
  smartHttp,
  type Patch,
} from './repository';
import { FsaGitFs } from '../git/fsaFs';
import { BrowserStorage, getActiveStorageProvider } from '../storage';
import type { GitSyncSettings } from '../git/types';

export function destination(mode: string, value: string, branch: string) {
  if (!/^[\w-]+(?:[./][\w-]+)*$/.test(branch) || branch.endsWith('.lock')) throw new BackupError('invalid');
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new BackupError('invalid');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw new BackupError('invalid');
  const path = url.pathname.replace(/\/$/, '').replace(/\.git$/, '');
  if (mode === 'github' && url.host === 'github.com' && /^\/[\w-]+\/[\w.-]+$/.test(path))
    return { url: url.origin + path, api: 'https://api.github.com/repos' + path };
  const dc = path.match(/^(\/[\w.-]+(?:\/[\w.-]+)*)?\/scm\/([\w~-]+)\/([\w.-]+)$/);
  if (mode !== 'bitbucket' || !dc) throw new BackupError('invalid');
  return {
    url: url.origin + path + '.git',
    api: url.origin + (dc[1] ?? '') + '/rest/api/1.0/projects/' + dc[2] + '/repos/' + dc[3],
  };
}

export async function connect(
  ws: string,
  settings: GitSyncSettings,
  signal: AbortSignal,
  entered?: string,
) {
  const { mode, branch, remoteUrl } = settings;
  const { api, url } = destination(mode, remoteUrl, branch);
  const token = entered || (await credential(gitScope(ws, mode, url)));
  if (!token || /\s/.test(token)) throw new BackupError('auth');
  const request = async (path: string, data?: unknown, method = data ? 'POST' : 'GET') => {
    const res = await fetch(api + path, {
      method,
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal,
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/json',
        ...(data ? { 'Content-Type': 'application/json' } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
    });
    if (!res.ok)
      throw new BackupError(
        [401, 403].includes(res.status)
          ? 'auth'
          : res.status === 404
            ? 'missing'
            : [409, 422].includes(res.status)
              ? 'changed'
              : 'network',
      );
    return res.json();
  };
  const repo = await request('');
  if (mode === 'github' ? repo.private !== true : repo.public !== false) throw new BackupError('private');
  const http = smartHttp(url, token, signal);
  async function head(): Promise<string> {
    const oid =
      mode === 'github'
        ? (await request('/git/ref/heads/' + branch)).object?.sha
        : (await git.listServerRefs({ http, url, prefix: 'refs/heads/' })).find(
            (x) => x.ref === 'refs/heads/' + branch,
          )?.oid;
    if (!oid) throw new BackupError('missing');
    return oid;
  }
  const previous = await head();
  return {
    previous,
    head,
    async commit(patch: Patch, first: boolean) {
      const author = { name: settings.authorName, email: settings.authorEmail };
      if (mode === 'bitbucket') return bitbucketCommit(url, http, branch, previous, patch, author, first);
      let base = (await request('/git/commits/' + previous)).tree.sha;
      if (first) {
        const root = await request('/git/trees/' + base);
        if (root.truncated || root.tree.some((x: { path: string }) => x.path === 'HAN'))
          throw new BackupError('scope');
      }
      const entries: { path: string; mode: string; type: string; sha?: string | null; content?: string }[] =
        [];
      for (const file of patch.writes) {
        const data = await file.read();
        const entry = { path: 'HAN/' + file.path, mode: '100644', type: 'blob' };
        if (file.path.endsWith('.md')) {
          entries.push({
            ...entry,
            content: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data),
          });
        } else {
          const blob = await request('/git/blobs', {
            content: Buffer.from(data).toString('base64'),
            encoding: 'base64',
          });
          entries.push({ ...entry, sha: blob.sha });
        }
      }
      for (const path of patch.deletes)
        entries.push({ path: 'HAN/' + path, mode: '100644', type: 'blob', sha: null });
      while (entries.length) {
        const next = await request('/git/trees', { base_tree: base, tree: entries.splice(0, 100) });
        if (!next.sha) throw new BackupError('verify');
        base = next.sha;
      }
      const commit = await request('/git/commits', {
        tree: base,
        parents: [previous],
        message: 'HAN backup',
        author,
      });
      if (!commit.sha || (await head()) !== previous) throw new BackupError('changed');
      await request('/git/refs/heads/' + branch, { sha: commit.sha, force: false }, 'PATCH');
      return commit.sha as string;
    },
  };
}

type Manifest = { head: string; hashes: Map<string, string>; time: number };
const dbName = (id: string) => 'han_backups_v1:' + id;
export const dropManifest = (id: string) => deleteDB(dbName(id));
const manifestKey = (s: GitSyncSettings, local: boolean) =>
  local ? localBranch : JSON.stringify([s.mode, s.remoteUrl, s.branch]);
export async function lastBackup(
  ws: string,
  s: GitSyncSettings,
  local = false,
): Promise<Manifest | undefined> {
  const db = await openDB(dbName(ws), 1, {
    upgrade(d) {
      d.createObjectStore('destinations');
    },
  });
  try {
    return await db.get('destinations', manifestKey(s, local));
  } finally {
    db.close();
  }
}
export type Preview = {
  count: number;
  bytes: number;
  patch: Patch;
  first: boolean;
  head: string;
  local: boolean;
};
export async function runBackup(
  ws: string,
  s: GitSyncSettings,
  local: boolean,
  signal: AbortSignal,
  approve?: (preview: Preview) => boolean,
) {
  const source = getActiveStorageProvider();
  const root =
    source instanceof BrowserStorage && source.getActiveWorkspaceId() === ws
      ? source.getDirectoryHandle()
      : null;
  signal.throwIfAborted();
  const remote = local ? null : await connect(ws, s, signal);
  if (!remote && !root) throw new BackupError('unavailable');
  const state = await lastBackup(ws, s, local);
  const head = () => (remote ? remote.head() : refHead(new FsaGitFs(root!), localBranch));
  const previous = remote ? remote.previous : await head();
  if (state ? previous !== state.head : local && previous) throw new BackupError('changed');
  if (!state && !approve) throw new BackupError('scope');
  const files = await collectFiles(ws, s.assets, signal);
  if (!files.length) throw new BackupError('empty');
  const hashes = new Map<string, string>();
  const writes: BackupFile[] = [];
  let bytes = 0;
  for (const file of files) {
    signal.throwIfAborted();
    if (hashes.has(file.path)) throw new BackupError('scope');
    const hash = await digest(await file.read());
    hashes.set(file.path, hash);
    bytes += file.size;
    if (state?.hashes.get(file.path) !== hash) writes.push(file);
  }
  const deletes = [...(state?.hashes.keys() ?? [])].filter((p) => !hashes.has(p));
  const patch = { writes, deletes };
  if (deletes.length && !approve) throw new BackupError('scope');
  signal.throwIfAborted();
  if (approve && !approve({ count: files.length, bytes, patch, first: !state, head: previous, local }))
    return;
  signal.throwIfAborted();
  let oid = previous;
  if (writes.length || deletes.length) {
    oid = remote
      ? await remote.commit(patch, !state)
      : await localCommit(root!, patch, previous, { name: s.authorName, email: s.authorEmail });
  }
  if (!oid || (await head()) !== oid) throw new BackupError('verify');
  signal.throwIfAborted();
  const db = await openDB(dbName(ws), 1);
  const row = { head: oid, hashes, time: Date.now() };
  try {
    await db.put('destinations', row, manifestKey(s, local));
  } finally {
    db.close();
  }
  return row;
}
