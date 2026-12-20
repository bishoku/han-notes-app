import { invoke } from '@tauri-apps/api/core';
import type { IGitService, GitStatusInfo, GitCommitInfo } from './types';
export class TauriGitService implements IGitService {
  isSupported(): boolean {
    return true;
  }

  async getStatus(): Promise<GitStatusInfo> {
    return invoke<GitStatusInfo>('git_status');
  }

  async init(): Promise<void> {
    throw Error('unavailable');
  }
  async getNoteHistory(filePath?: string, limit = 50): Promise<GitCommitInfo[]> {
    return invoke<GitCommitInfo[]>('git_log', { filePath, limit });
  }

  async getFileContentAtCommit(filePath: string, commitHash: string): Promise<string> {
    return invoke<string>('git_show', { filePath, commitHash });
  }
}
