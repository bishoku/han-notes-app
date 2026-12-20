import { describe, it, expect, vi, afterEach } from 'vitest';
import git from 'isomorphic-git';
import { FsaGitFs } from '../../git/fsaFs';
import { localCommit, localBranch, refHead } from '../repository';
import { allowed } from '../files';
import { prune, type Version } from '../history';
import { destination, connect } from '../backup';
import type { GitSyncSettings } from '../../git/types';
import { computeLineDiff } from '../../git/diffHelper';
vi.mock('../../storage', () => ({}));
vi.mock('../../workspace/WorkspaceIndexService', () => ({}));
function directory() {
  const map = new Map<string, any>();
  function entry(kind: string, name: string, opt: any, make: () => unknown) {
    if (!map.has(name) && opt?.create) map.set(name, Object.assign({ kind, name }, make()));
    const e = map.get(name);
    if (e?.kind !== kind) throw new DOMException('missing', 'NotFoundError');
    return e;
  }
  return {
    getDirectoryHandle: async (n: string, o: any) => entry('directory', n, o, directory),
    getFileHandle: async (n: string, o: any) =>
      entry('file', n, o, () => {
        let file = new File([], n);
        return {
          getFile: async () => file,
          createWritable: async () => ({
            write: async (data: BlobPart) => {
              file = new File([data], n);
            },
            close: async () => {},
          }),
        };
      }),
    removeEntry: async (n: string) => map.delete(n),
    values: () => map.values(),
  } as unknown as FileSystemDirectoryHandle;
}
const file = (path: string, text: string) => ({
  path,
  size: text.length,
  read: async () => new TextEncoder().encode(text),
});
const author = { name: 'HAN', email: 'test@example.org' };
describe('snapshot isolation', () => {
  it('leaves existing HEAD, index and working files untouched across commits', async () => {
    const root = directory(),
      fs = new FsaGitFs(root),
      repo = { fs, dir: '/' };
    await git.init({ ...repo, defaultBranch: 'main' });
    await fs.writeFile('user.md', 'first');
    await git.add({ ...repo, filepath: 'user.md' });
    const original = await git.commit({ ...repo, author, message: 'original' });
    await fs.writeFile('user.md', 'second');
    await git.add({ ...repo, filepath: 'user.md' });
    const index = await fs.readFile('.git/index');
    await fs.writeFile('user.md', 'third');
    const first = await localCommit(
      root,
      { writes: [file('a/b.md', 'old'), file('c.md', 'keep')], deletes: [] },
      '',
      author,
    );
    const next = await localCommit(
      root,
      { writes: [file('other.md', 'new')], deletes: ['a/b.md'] },
      first,
      author,
    );
    expect(await refHead(fs, localBranch)).toBe(next);
    expect(await git.resolveRef({ ...repo, ref: 'HEAD' })).toBe(original);
    expect(await fs.readFile('.git/index')).toEqual(index);
    expect(await fs.readFile('user.md', 'utf8')).toBe('third');
    expect((await git.readCommit({ ...repo, oid: first })).commit.parent).toEqual([]);
    expect((await git.readCommit({ ...repo, oid: next })).commit.parent).toEqual([first]);
    expect(await git.listFiles({ ...repo, ref: next })).toEqual(['c.md', 'other.md']);
    await expect(localCommit(root, { writes: [], deletes: [] }, first, author)).rejects.toThrow('changed');
  });
  it('protects manual versions across time and size limits', () => {
    const rows = ['manual', 'automatic', 'automatic'].map((reason, i) => ({
      key: String(i),
      reason,
      bytes: 1048576,
      time: i * 86400000,
    })) as Version[];
    expect(prune(rows, { days: 1, mb: 2 }, 3 * 86400000)).toEqual({
      removed: ['1'],
      used: 2097152,
      over: false,
    });
    expect(prune(rows, { days: 1, mb: 1 }, 3 * 86400000, '2').over).toBe(true);
  });
  it('limits files and supports a large diff', () => {
    for (const path of ['.git/config', '../../x.md', '.env', 'secrets.json', '.han/meta.md', 'note.pdf'])
      expect(allowed(path, true)).toBe(false);
    expect(allowed('_assets/image.png', false)).toBe(false);
    expect(allowed('.attachments/image.png', true)).toBe(true);
    const content = 'hello\n'.repeat(30000);
    expect(computeLineDiff('n', content + 'a', content + 'b')).toMatchObject({
      additions: 1,
      deletions: 1,
    });
  });
});
const settings = {
  mode: 'github',
  remoteUrl: 'https://github.com/team/repo.git',
  branch: 'main',
} as GitSyncSettings;
afterEach(() => vi.unstubAllGlobals());
describe('one-way backup', () => {
  it('rejects credentials in URLs, redirects to other hosts and unsafe branch names', () => {
    for (const url of [
      'https://token@github.com/a/b',
      'https://github.com.evil.test/a/b',
      'http://github.com/a/b',
    ])
      expect(() => destination('github', url, 'main')).toThrow('invalid');
    expect(() => destination('github', settings.remoteUrl, '../../main')).toThrow('invalid');
    expect(destination('bitbucket', 'https://example.org/bb/scm/TEST/notes.git', 'main').api).toBe(
      'https://example.org/bb/rest/api/1.0/projects/TEST/repos/notes',
    );
  });
  it('stops for public repo', async () => {
    const fetch = vi.fn(async () => Response.json({ private: false }));
    vi.stubGlobal('fetch', fetch);
    await expect(connect('w', settings, new AbortController().signal, 'mock')).rejects.toThrow('private');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([true, false])('checks head before updating GitHub (concurrent edit %s)', async (changed) => {
    const responses = [
      { private: true },
      { object: { sha: 'abc' } },
      { tree: { sha: 'base' } },
      { tree: [] },
      { sha: 'newtree' },
      { sha: 'new' },
      { object: { sha: changed ? 'other' : 'abc' } },
      {},
    ];
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json(responses.shift()));
    vi.stubGlobal('fetch', fetch);
    const remote = await connect('w', settings, new AbortController().signal, 'mock');
    const result = remote.commit({ writes: [file('a.md', 'A')], deletes: [] }, true);
    if (changed) await expect(result).rejects.toThrow('changed');
    else await expect(result).resolves.toBe('new');
    const calls = fetch.mock.calls.map((c) => c[1]);
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(changed ? 0 : 1);
    expect(calls[4].body).toContain('HAN/a.md');
    if (!changed) expect(JSON.parse(String(calls.at(-1)?.body)).force).toBe(false);
  });
});
