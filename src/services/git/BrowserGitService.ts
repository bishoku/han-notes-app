import git from 'isomorphic-git';
import { BrowserStorage, getActiveStorageProvider } from '../storage';
import { FsaGitFs } from './fsaFs';
import { localBranch } from '../backup/repository';
import type { IGitService, GitCommitInfo } from './types';

function directory() {
  const provider = getActiveStorageProvider();
  const root = provider instanceof BrowserStorage && provider.getDirectoryHandle();
  if (!root) throw Error('unavailable');
  return root;
}
async function exists(root: FileSystemDirectoryHandle) {
  try {
    await root.getDirectoryHandle('.git');
    return true;
  } catch (error) {
    if ((error as DOMException).name === 'NotFoundError') return false;
    throw error;
  }
}

export class BrowserGitService implements IGitService {
  isSupported() {
    return getActiveStorageProvider() instanceof BrowserStorage;
  }
  async getStatus() {
    const root = directory();
    const isInitialized = await exists(root);
    return {
      isInitialized,
      branch: localBranch,
      modifiedFiles: [],
      untrackedFiles: [],
      stagedFiles: [],
      ahead: 0,
      behind: 0,
    };
  }
  async init() {
    const root = directory();
    if (await exists(root)) throw Error('changed');
    await git.init({ fs: new FsaGitFs(root), dir: '/', defaultBranch: 'main' });
  }
  async getNoteHistory(filepath?: string, limit = 50) {
    const repo = { fs: new FsaGitFs(directory()), dir: '/' };
    const branches = await git.listBranches(repo);
    const refs = branches.includes(localBranch) ? ['refs/heads/' + localBranch, 'HEAD'] : ['HEAD'];
    const rows = new Map<string, GitCommitInfo>();
    for (const ref of refs) {
      try {
        for (const { oid, commit } of await git.log({ ...repo, ref, filepath, depth: limit })) {
          const { name, email, timestamp } = commit.author;
          rows.set(oid, {
            hash: oid,
            shortHash: oid.slice(0, 7),
            author: name,
            email,
            timestamp: timestamp * 1000,
            date: new Date(timestamp * 1000).toISOString(),
            message: commit.message,
            source: 'git',
          });
        }
      } catch (error) {
        if ((error as Error).name !== 'NotFoundError') throw error;
      }
    }
    return [...rows.values()];
  }
  async getFileContentAtCommit(filepath: string, oid: string) {
    const result = await git.readBlob({ fs: new FsaGitFs(directory()), dir: '/', filepath, oid });
    return new TextDecoder('utf-8', { fatal: true }).decode(result.blob);
  }
}
