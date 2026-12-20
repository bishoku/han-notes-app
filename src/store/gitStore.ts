import { lastBackup } from '@/services/backup/backup';
import { optional, patch } from '@/home/cache';
import { create } from 'zustand';
import i18n from '@/i18n';
import { gitService, type GitSyncSettings, type GitCommitInfo, type GitDiffResult } from '@/services/git';
import { BrowserStorage, getActiveStorageProvider, storage } from '@/services/storage';
import { maintain, listVersions, moveVersions, readVersion, saveVersion } from '@/services/backup/history';
import { runBackup, type Preview } from '@/services/backup/backup';
import { BackupError } from '@/services/backup/repository';
import { normalizeNoteId, toNoteFilePath } from '@/utils/pathUtils';
import { currentPersisted, useNoteStore } from './noteStore';
import { draftRevision, requireSavedDraft } from './editorDraft';

export const defaults: GitSyncSettings = {
  enabled: false,
  mode: 'local',
  remoteUrl: '',
  branch: 'main',
  authorName: 'HAN',
  authorEmail: 'han@localhost.local',
  autoCommit: false,
  autoCommitIntervalMinutes: 10,
  autoSync: false,
  autoSyncIntervalMinutes: 30,
  history: true,
  days: 90,
  mb: 250,
  assets: true,
};
export const settingsKey = (id: string) => 'han_git_v2:' + id;
const initial = {
  isHistoryDrawerOpen: false,
  historyNoteId: '',
  historyCommits: [] as GitCommitInfo[],
  selectedCommit: null as GitCommitInfo | null,
  diffResult: null as GitDiffResult | null,
  isLoadingHistory: false,
  isLoadingDiff: false,
  hasMoreHistory: false,
  isLoadingMoreHistory: false,
  historyError: false,
};
type State = typeof initial & {
  workspace: string;
  settings: GitSyncSettings;
  isSyncing: boolean;
  syncError: string;
  isInitialized: boolean;
  bindWorkspace: (id: string) => void;
  updateSettings: (s: GitSyncSettings) => void;
  refreshStatus: () => Promise<void>;
  initRepo: () => Promise<void>;
  syncNow: (local: boolean, auto?: boolean) => Promise<void>;
  edited: (note: string, before: string, after: string) => void;
  checkpoint: () => Promise<void>;
  protect: (path?: string) => Promise<void>;
  renamed: (from: string, to: string) => Promise<void>;
  createSnapshot: () => Promise<boolean>;
  openHistoryDrawer: (id: string, limit?: number) => Promise<void>;
  closeHistoryDrawer: () => void;
  loadMoreHistory: () => void;
  selectHistoryCommit: (c: GitCommitInfo) => Promise<void>;
  revertNote: (note: string, hash: string, copy?: boolean) => Promise<boolean>;
};
let controller = new AbortController();
let timer: ReturnType<typeof setInterval>;
let dirty: { note: string; text: string } | undefined;
let queue = Promise.resolve();
let worker: Worker | undefined;
let generation = 0,
  limit = 50;
function fresh(id: string) {
  const provider = getActiveStorageProvider();
  return provider instanceof BrowserStorage ? provider.readFresh(id) : provider.readNote(id);
}
function approve({ patch, count, bytes, local, head }: Preview, s: GitSyncSettings) {
  const dest = local ? 'han-snapshots' : s.remoteUrl + ' → ' + s.branch + '/HAN/';
  if (patch.deletes.length && !confirm([dest, i18n.t('backupDeletes'), ...patch.deletes].join('\n')))
    return false;
  return confirm(
    [
      dest,
      head,
      i18n.t('backupPreview', { count, size: (bytes / 1048576).toFixed(2) }),
      '+' + patch.writes.length + ' / −' + patch.deletes.length,
      ...patch.writes.slice(0, 15).map((f) => f.path),
      ...(patch.writes.length > 15 ? ['…'] : []),
      ...(patch.deletes.length ? [i18n.t('backupDeletes'), ...patch.deletes] : []),
    ].join('\n'),
  );
}
export const useGitStore = create<State>((set, get) => {
  function schedule() {
    clearInterval(timer);
    let minutes = 0;
    timer = setInterval(() => {
      const { settings: s, isSyncing, syncNow } = get();
      minutes++;
      if (minutes % 5 === 0) void get().checkpoint();
      if (s.history && (minutes === 1 || minutes % 1440 === 0)) {
        const id = get().workspace;
        if (id)
          void enqueue(async () => {
            if ((await maintain(id, s)).over) throw Error('quota');
          });
      }
      if (isSyncing) return;
      if (s.enabled && s.autoCommit && minutes % s.autoCommitIntervalMinutes === 0)
        void syncNow(true, true).then(() => {
          if (get().settings === s && s.autoSync && minutes % s.autoSyncIntervalMinutes === 0)
            void syncNow(false, true);
        });
      else if (s.autoSync && minutes % s.autoSyncIntervalMinutes === 0) void syncNow(false, true);
    }, 60000);
  }
  function enqueue(task: () => Promise<unknown>) {
    const id = get().workspace;
    queue = queue.then(task).then(
      () => {},
      () => {
        if (get().workspace === id) set({ historyError: true });
      },
    );
    return queue;
  }
  return {
    ...initial,
    workspace: '',
    settings: defaults,
    isSyncing: false,
    syncError: '',
    isInitialized: false,
    bindWorkspace(workspace) {
      controller.abort();
      controller = new AbortController();
      get().closeHistoryDrawer();
      dirty = undefined;
      let settings = { ...defaults };
      try {
        settings = { ...defaults, ...JSON.parse(localStorage.getItem(settingsKey(workspace)) || '{}') };
      } catch {
        /* defaults */
      }
      set({ workspace, settings, isSyncing: false, syncError: '', isInitialized: false });
      if (workspace) schedule();
      else clearInterval(timer);
      void get().refreshStatus();
    },
    updateSettings(settings) {
      if (!get().workspace || get().isSyncing) throw Error();
      localStorage.setItem(settingsKey(get().workspace), JSON.stringify(settings));
      if (!settings.history) dirty = undefined;
      set({ settings, syncError: '' });
      schedule();
      void get().refreshStatus();
    },
    async refreshStatus() {
      const s = get().settings;
      try {
        const ready = s.enabled && (await gitService.getStatus()).isInitialized;
        if (get().settings === s) set({ isInitialized: ready });
      } catch {
        if (get().settings === s) set({ isInitialized: false, syncError: 'unavailable' });
      }
    },
    async initRepo() {
      if (!get().settings.enabled || !confirm(i18n.t('backupInit'))) return;
      try {
        await gitService.init();
        await get().refreshStatus();
      } catch {
        set({ syncError: 'unavailable' });
      }
    },
    async syncNow(local, auto = false) {
      const { workspace, settings: s, isSyncing, isInitialized } = get();
      if (!workspace || isSyncing || (local ? !s.enabled || !isInitialized : s.mode === 'local')) return;
      const { signal } = controller;
      set({ isSyncing: true, syncError: '' });
      const job = async () => {
        try {
          await requireSavedDraft();
        } catch {
          throw new BackupError('save');
        }
        signal.throwIfAborted();
        await runBackup(workspace, s, local, signal, auto ? undefined : (p) => approve(p, s));
        if(!local)optional(lastBackup(workspace,s,false).then(row=>patch(workspace,{backup:row?.time,backupFailed:false})));
      };
      try {
        if (navigator.locks)
          await navigator.locks.request('han-backup:' + workspace, { ifAvailable: true }, (lock) => {
            if (!lock) throw new BackupError('busy');
            return job();
          });
        else await job();
      } catch (e) {
        if (!signal.aborted) {
          if(!local)optional(patch(workspace,{backupFailed:true}));
          set({ syncError: e instanceof BackupError ? e.message : 'network' });
          if (auto) {
            const settings = local ? { ...s, autoCommit: false } : { ...s, autoSync: false };
            set({ settings });
            localStorage.setItem(settingsKey(workspace), JSON.stringify(settings));
          }
        }
      } finally {
        if (!signal.aborted) set({ isSyncing: false });
      }
    },
    edited(note, before, text) {
      const { workspace, settings } = get();
      if (!workspace || !settings.history || before === text) return;
      if (dirty?.note !== note) {
        void get().checkpoint();
        void enqueue(() => saveVersion(workspace, note, before, 'initial', settings));
      }
      dirty = { note, text };
    },
    checkpoint() {
      const { workspace, settings } = get(),
        pending = dirty;
      dirty = undefined;
      if (!pending) return queue;
      return enqueue(() => saveVersion(workspace, pending.note, pending.text, 'automatic', settings));
    },
    async protect(path) {
      const { workspace, settings } = get();
      if (!workspace || !settings.history) return;
      await get().checkpoint();
      const id = normalizeNoteId(path || '');
      try {
        for (const note of useNoteStore.getState().notes) {
          const key = normalizeNoteId(note.id);
          if (!path || (path.endsWith('.md') ? key === id : key.startsWith(id + '/') || key === id)) {
            if (get().workspace !== workspace) throw Error();
            await saveVersion(workspace, key, await fresh(key), 'delete', settings);
          }
        }
      } catch (e) {
        set({ historyError: true });
        throw e;
      }
    },
    async renamed(from, to) {
      const { workspace } = get();
      if (!workspace) return;
      await get().checkpoint();
      await enqueue(() =>
        moveVersions(workspace, normalizeNoteId(from), normalizeNoteId(to), from.endsWith('.md')),
      );
    },
    async createSnapshot() {
      const { workspace, settings } = get(),
        id = useNoteStore.getState().currentNoteId;
      try {
        await requireSavedDraft();
        if (!id || !settings.history || !workspace || workspace !== get().workspace) return false;
        await get().checkpoint();
        if (workspace !== get().workspace) return false;
        const text = await fresh(id);
        if (currentPersisted(id) !== text || workspace !== get().workspace) return false;
        await saveVersion(workspace, id, text, 'manual', settings);
        return true;
      } catch {
        set({ historyError: true });
        return false;
      }
    },
    closeHistoryDrawer() {
      generation++;
      worker?.terminate();
      set(initial);
    },
    async openHistoryDrawer(note, n = 50) {
      note = normalizeNoteId(note);
      const { workspace, settings } = get();
      const seq = ++generation;
      limit = n;
      worker?.terminate();
      set({ ...initial, isHistoryDrawerOpen: true, historyNoteId: note, isLoadingHistory: true });
      try {
        await requireSavedDraft();
        await get().checkpoint();
        const versions = await listVersions(workspace, note);
        if (seq !== generation) return;
        const rows: GitCommitInfo[] = versions.map((v) => ({
          hash: 'v:' + v.key,
          shortHash: 'HAN',
          author: 'HAN',
          email: '',
          timestamp: v.time,
          date: new Date(v.time).toISOString(),
          source: 'history',
          message: i18n.t('version_' + v.reason),
        }));
        set({ historyCommits: rows.slice(0, n), hasMoreHistory: rows.length > n, isLoadingHistory: false });
        if (settings.enabled && get().isInitialized) {
          const git = await gitService.getNoteHistory(toNoteFilePath(note), n + 1);
          if (seq !== generation) return;
          const all = rows.concat(git).sort((a, b) => b.timestamp - a.timestamp);
          set({ historyCommits: all.slice(0, n), hasMoreHistory: all.length > n });
        }
      } catch {
        if (seq === generation) set({ isLoadingHistory: false, historyError: true });
      }
    },
    loadMoreHistory() {
      if (get().hasMoreHistory) void get().openHistoryDrawer(get().historyNoteId, limit + 50);
    },
    async selectHistoryCommit(selectedCommit) {
      const { workspace, historyNoteId: id } = get(),
        seq = ++generation;
      worker?.terminate();
      set({ selectedCommit, isLoadingDiff: true, diffResult: null, historyError: false });
      const fail = () => {
        if (seq === generation) set({ isLoadingDiff: false, historyError: true });
      };
      try {
        await requireSavedDraft();
        const old =
          selectedCommit.source === 'history'
            ? await readVersion(workspace, id, selectedCommit.hash.slice(2))
            : await gitService.getFileContentAtCommit(toNoteFilePath(id), selectedCommit.hash);
        if (seq !== generation) return;
        const current = useNoteStore.getState().notes.some((x) => normalizeNoteId(x.id) === id)
          ? await fresh(id)
          : '';
        if (seq !== generation) return;
        const w = (worker = new Worker(new URL('../services/git/diff.worker.ts', import.meta.url), {
          type: 'module',
        }));
        w.onerror = () => {
          w.terminate();
          fail();
        };
        w.onmessage = ({ data }) => {
          w.terminate();
          if (seq === generation) set({ diffResult: data, isLoadingDiff: false });
        };
        w.postMessage({ id, old, current });
      } catch {
        fail();
      }
    },
    async revertNote(id, hash, copy = false) {
      const { workspace, settings, selectedCommit, diffResult: d } = get(),
        seq = generation;
      if (!d || d.filePath !== id || selectedCommit?.hash !== hash) return false;
      try {
        await requireSavedDraft();
        const revision = draftRevision();
        if (seq !== generation) throw Error();
        if (copy) {
          const key = 'Recovered-' + crypto.randomUUID();
          await storage.writeNote(key, d.oldContent);
          if (seq !== generation) return false;
          await useNoteStore.getState().loadVault();
          if (seq === generation) await useNoteStore.getState().selectNote(key);
        } else {
          await get().checkpoint();
          if (
            seq !== generation ||
            !settings.history ||
            !storage.writeChecked ||
            currentPersisted(id) !== d.newContent
          )
            throw Error();
          await saveVersion(workspace, id, d.newContent, 'restore', settings);
          if (
            seq !== generation ||
            draftRevision() !== revision ||
            useNoteStore.getState().currentNoteId !== id
          )
            throw Error();
          const stored = await storage.writeChecked(id, d.oldContent, d.newContent);
          if (workspace === get().workspace) get().edited(id, d.newContent, stored);
          if (seq === generation) await useNoteStore.getState().refreshCurrentNote();
        }
        return seq === generation;
      } catch {
        if (seq === generation) set({ historyError: true });
        return false;
      }
    },
  };
});
