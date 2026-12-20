import git, { type TreeEntry, type HttpClient } from 'isomorphic-git';
import { FsaGitFs } from '../git/fsaFs';
import type { BackupFile } from './files';

export type Author = { name: string; email: string };
export type Patch = { writes: BackupFile[]; deletes: string[] };
export const localBranch = 'han-snapshots';
export type Failure =
  | 'changed'
  | 'private'
  | 'auth'
  | 'missing'
  | 'invalid'
  | 'network'
  | 'verify'
  | 'busy'
  | 'empty'
  | 'quota'
  | 'scope'
  | 'limit'
  | 'save'
  | 'unavailable';
export class BackupError extends Error {
  constructor(code: Failure) {
    super(code);
  }
}

export async function refHead(fs: FsaGitFs, ref: string) {
  const branches = await git.listBranches({ fs, dir: '/' });
  return branches.includes(ref) ? git.resolveRef({ fs, dir: '/', ref: 'refs/heads/' + ref }) : '';
}

// Build a tree without touching the worktree, HEAD or the user's staging area.
export async function writeCommit(fs: FsaGitFs, parent: string, patch: Patch, author: Author, prefix = '') {
  const repo = { fs, dir: '/' };
  const changes = new Map<string, BackupFile | null>();
  for (const file of patch.writes) changes.set(prefix + file.path, file);
  for (const path of patch.deletes) changes.set(prefix + path, null);
  async function tree(base: string, paths: Map<string, BackupFile | null>): Promise<string> {
    const entries = new Map<string, TreeEntry>();
    if (base) for (const e of (await git.readTree({ ...repo, oid: base })).tree) entries.set(e.path, e);
    const children = new Map<string, Map<string, BackupFile | null>>();
    for (const [path, file] of paths) {
      const slash = path.indexOf('/');
      if (slash >= 0) {
        const folder = path.slice(0, slash);
        if (!children.has(folder)) children.set(folder, new Map());
        children.get(folder)!.set(path.slice(slash + 1), file);
      } else if (!file) entries.delete(path);
      else {
        const oid = await git.writeBlob({ ...repo, blob: await file.read() });
        entries.set(path, { path, oid, mode: '100644', type: 'blob' });
      }
    }
    for (const [path, group] of children) {
      const oid = await tree(entries.get(path)?.oid ?? '', group);
      if (oid) entries.set(path, { path, oid, mode: '040000', type: 'tree' });
      else entries.delete(path);
    }
    if (paths !== changes && !entries.size) return '';
    return git.writeTree({ ...repo, tree: [...entries.values()] });
  }
  const oid = await tree(parent, changes);
  return git.commit({
    ...repo,
    tree: oid,
    parent: parent ? [parent] : [],
    author,
    message: 'HAN snapshot',
    noUpdateBranch: true,
  });
}

export async function localCommit(
  root: FileSystemDirectoryHandle,
  patch: Patch,
  previous: string,
  author: Author,
) {
  await root.getDirectoryHandle('.git');
  const fs = new FsaGitFs(root);
  const ref = 'refs/heads/' + localBranch;
  const check = async () => {
    await (await root.getDirectoryHandle('.git')).getFileHandle('HEAD');
    if (
      (await refHead(fs, localBranch)) !== previous ||
      (await git.currentBranch({ fs, dir: '/' })) === localBranch
    )
      throw new BackupError('changed');
  };
  await check();
  const oid = await writeCommit(fs, previous, patch, author);
  await check();
  await git.writeRef({ fs, dir: '/', ref, value: oid, force: !!previous });
  return oid;
}

export function smartHttp(url: string, token: string, signal: AbortSignal): HttpClient {
  return {
    request: async (req) => {
      if (!req.url.startsWith(url + '/')) throw new BackupError('invalid');
      const parts: BlobPart[] = [];
      if (req.body) for await (const part of req.body) parts.push(part as BlobPart);
      const headers = new Headers(req.headers);
      headers.set('Authorization', 'Bearer ' + token);
      const res = await fetch(req.url, {
        method: req.method,
        headers,
        signal,
        credentials: 'omit',
        redirect: 'error',
        body: req.body ? new Blob(parts) : undefined,
      });
      if (!res.ok) throw new BackupError([401, 403].includes(res.status) ? 'auth' : 'network');
      return {
        url: req.url,
        method: req.method,
        statusCode: res.status,
        statusMessage: res.statusText,
        headers: Object.fromEntries(res.headers.entries()),
        body: (async function* () {
          yield new Uint8Array(await res.arrayBuffer());
        })(),
      };
    },
  };
}

// Temporary private browser filesystem. Fetching never checks out remote files into the vault.
export async function bitbucketCommit(
  url: string,
  http: HttpClient,
  branch: string,
  previous: string,
  patch: Patch,
  author: Author,
  first: boolean,
) {
  const root = await navigator.storage.getDirectory();
  const folder = 'han-transfer-' + crypto.randomUUID();
  const fs = new FsaGitFs(await root.getDirectoryHandle(folder, { create: true }));
  const opts = { fs, dir: '/', http, url, ref: branch, singleBranch: true };
  try {
    await git.init({ fs, dir: '/', defaultBranch: branch });
    await git.addRemote({ fs, dir: '/', remote: 'origin', url });
    const remote = await git.fetch({ ...opts, depth: 1, remote: 'origin' });
    if (remote.fetchHead !== previous) throw new BackupError('changed');
    if (first && (await git.readTree({ fs, dir: '/', oid: previous })).tree.some((e) => e.path === 'HAN'))
      throw new BackupError('scope');
    const oid = await writeCommit(fs, previous, patch, author, 'HAN/');
    await git.writeRef({ fs, dir: '/', ref: 'refs/heads/' + branch, value: oid });
    const result = await git.push({
      ...opts,
      remoteRef: branch,
      force: false,
      onPrePush: async ({ remoteRef }) => remoteRef.oid === previous,
    });
    if (!result.ok) throw new BackupError('changed');
    return oid;
  } finally {
    await root.removeEntry(folder, { recursive: true });
  }
}
