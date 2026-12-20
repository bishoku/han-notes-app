import { useWorkspaceStore } from '@/store/workspaceStore';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useGitStore } from '@/store/gitStore';
import { useNoteStore } from '@/store/noteStore';
import { useUiStore } from '@/store/uiStore';
import { BrowserStorage, getActiveStorageProvider, IndexedDBStorage } from '@/services/storage';
import { connect, destination, lastBackup } from '@/services/backup/backup';
import { BackupError } from '@/services/backup/repository';
import { gitScope, saveCredential } from '@/services/backup/credentials';
import { listVersions, maintain } from '@/services/backup/history';
import { normalizeNoteId } from '@/utils/pathUtils';
import type { GitSyncSettings } from '@/services/git';

export function GitSyncSettingsTab({onPending}: {onPending: (state: {dirty:boolean; busy:boolean}) => void}) {
  const ws = useGitStore((s) => s.workspace);
  return <Panel key={ws} onPending={onPending} />;
}

function Panel({onPending}: {onPending: (state: {dirty:boolean; busy:boolean}) => void}) {
  const { t } = useTranslation();
  const {
    workspace,
    settings,
    updateSettings,
    syncNow,
    initRepo,
    isInitialized,
    isSyncing,
    syncError,
    openHistoryDrawer,
  } = useGitStore();
  const wsName = useWorkspaceStore((s) => s.workspaces.find((w) => w.id === workspace)?.name);
  const [draft, set] = useState(settings);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, notify] = useState('');
  const [deleted, setDeleted] = useState<string[]>([]);
  const [size, setSize] = useState(0);
  const [times, setTimes] = useState(['', '']);
  const provider = getActiveStorageProvider();
  const folder = provider instanceof BrowserStorage;
  const remote = draft.mode !== 'local';
  const changed = JSON.stringify(draft) !== JSON.stringify(settings) || !!token;
  useEffect(() => {
    onPending({dirty: changed, busy});
    return () => onPending({dirty:false,busy:false});
  }, [changed, busy, onPending]);
  const disabled = busy || isSyncing || !workspace;
  useEffect(() => {
    set(settings);
  }, [settings]);
  useEffect(() => {
    if (!workspace || isSyncing) return;
    let active = true;
    Promise.all([
      listVersions(workspace),
      lastBackup(workspace, settings, true),
      lastBackup(workspace, settings),
    ])
      .then(([rows, local, backup]) => {
        if (!active) return;
        const ids = new Set(useNoteStore.getState().notes.map((n) => normalizeNoteId(n.id)));
        setDeleted([...new Set(rows.map((r) => r.note).filter((id) => !ids.has(id)))]);
        setSize(rows.reduce((sum, r) => sum + r.bytes, 0));
        setTimes(
          [local, backup].map((x) =>
            x ? new Date(x.time).toLocaleString() + ' · ' + x.head.slice(0, 8) : '',
          ),
        );
      })
      .catch(() => {
        if (active) notify('historyFailed');
      });
    return () => {
      active = false;
    };
  }, [workspace, settings, isSyncing]);
  function edit(patch: Partial<GitSyncSettings>) {
    if ('mode' in patch || 'remoteUrl' in patch) setToken('');
    set({ ...draft, ...patch });
    notify('');
  }
  async function action(kind: 'save' | 'test' | 'forget') {
    setBusy(true);
    notify('');
    try {
      const s = { ...draft };
      if (
        kind === 'save' &&
        ((s.autoCommit && s.enabled && !(await lastBackup(workspace, s, true))) ||
          (s.autoSync && remote && !(await lastBackup(workspace, s))))
      )
        throw new BackupError('scope');
      if (kind === 'save' && (s.days < settings.days || s.mb < settings.mb) && !confirm(t('backupPrune')))
        return;
      if (remote) {
        s.remoteUrl = destination(s.mode, s.remoteUrl, s.branch).url;
        const scope = gitScope(workspace, s.mode, s.remoteUrl);
        if (kind === 'forget') {
          await saveCredential(scope, '');
          setToken('');
          notify('backupForgot');
          return;
        }
        if (kind === 'test' || token) {
          await connect(workspace, s, new AbortController().signal, token.trim());
          if (kind === 'test') {
            notify('backupConnected');
            return;
          }
          await saveCredential(scope, token.trim());
          setToken('');
        }
      }
      if (!remote) {
        s.autoSync = false;
        s.remoteUrl = '';
      }
      if (!s.enabled) s.autoCommit = false;
      if (useGitStore.getState().workspace !== workspace) return;
      const plan = await maintain(workspace, s);
      if (plan.over) {
        notify('historyFailed');
        return;
      }
      if (useGitStore.getState().workspace !== workspace) return;
      updateSettings(s);
      notify('backupSaved');
    } catch (e) {
      notify(e instanceof BackupError ? 'backup_' + e.message : 'backup_network');
    } finally {
      setBusy(false);
    }
  }
  const check = (key: 'history' | 'enabled' | 'assets' | 'autoSync' | 'autoCommit') => (
    <label className="flex items-center gap-2 font-medium">
      <input type="checkbox" checked={draft[key]} onChange={(e) => edit({ [key]: e.target.checked })} />
      {t('backup_' + key)}
    </label>
  );
  const number = (key: 'days' | 'mb' | 'autoSyncIntervalMinutes' | 'autoCommitIntervalMinutes') => (
    <label>
      {t('backup_' + key)}{' '}
      <input
        type="number"
        min={1}
        max={100000}
        required
        className="w-20"
        value={draft[key] || ''}
        onChange={(e) => edit({ [key]: Number(e.target.value) })}
      />
    </label>
  );
  const input = (key: 'remoteUrl' | 'branch' | 'authorName' | 'authorEmail') => (
    <label className="block">
      {t('backup_' + key)}
      <input
        className="block w-full"
        type={key === 'authorEmail' ? 'email' : key === 'remoteUrl' ? 'url' : 'text'}
        required
        pattern=".*\S.*"
        value={draft[key]}
        onChange={(e) => edit({ [key]: e.target.value })}
      />
    </label>
  );
  const run = (local: boolean) => (
    <div className="flex items-center gap-2">
      <button
        disabled={changed}
        type="button"
        onClick={() => {
          notify('');
          void syncNow(local);
        }}
      >
        {t(local ? 'backupCommit' : 'backupNow')}
      </button>
      <span>{times[local ? 0 : 1]}</span>
    </div>
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void action('save');
      }}
      className="text-xs leading-relaxed text-gray-700 dark:text-gray-300"
    >
      <fieldset
        disabled={disabled}
        className="space-y-4 min-w-0 [&_input]:border [&_input]:rounded-lg [&_input]:p-2 [&_input]:border-gray-400/40 [&_button]:rounded-lg [&_button]:px-3 [&_button]:py-2 [&_button]:bg-purple-500/10 [&_button]:cursor-pointer [&_button:disabled]:opacity-40 [&_section]:space-y-3 [&_section]:p-4 [&_section]:rounded-xl [&_section]:border [&_section]:border-gray-400/30"
      >
        <h2 className="font-semibold text-sm">{wsName}</h2>
        <section>
          {check('history')}
          <p>{t('backupRetention')}</p>
          <div className="flex flex-wrap items-center gap-3">
            {number('days')}
            {number('mb')}
            <span>{(size / 1048576).toFixed(2)} MB</span>
          </div>
          {!!deleted.length && (
            <details>
              <summary>
                {t('backupDeleted')} ({deleted.length})
              </summary>
              <div className="max-h-36 overflow-auto">
                {deleted.map((id) => (
                  <button
                    className="block truncate max-w-full"
                    type="button"
                    key={id} disabled={changed || busy}
                    onClick={() => {
                      useUiStore.getState().setSettingsModalOpen(false);
                      void openHistoryDrawer(id);
                    }}
                  >
                    {id}
                  </button>
                ))}
              </div>
            </details>
          )}
        </section>
        {folder && (
          <section>
            {check('enabled')}
            <p>{t('backupLocal')}</p>
            {draft.enabled && (
              <>
                {isInitialized ? (
                  run(true)
                ) : (
                  <button type="button" disabled={changed} onClick={initRepo}>
                    {t('backupInit')}
                  </button>
                )}
                {check('autoCommit')}
                {draft.autoCommit && number('autoCommitIntervalMinutes')}
              </>
            )}
          </section>
        )}
        {(folder || provider instanceof IndexedDBStorage) && (
          <section>
            <label>
              {t('backupRemote')}{' '}
              <select
                className="p-2 rounded border border-gray-400/40"
                value={draft.mode}
                onChange={(e) =>
                  edit({ mode: e.target.value as GitSyncSettings['mode'], remoteUrl: '', autoSync: false })
                }
              >
                <option value="local">{t('backupOff')}</option>
                <option value="github">GitHub.com</option>
                <option value="bitbucket">Bitbucket Data Center</option>
              </select>
            </label>
            {remote && (
              <>
                <p>{t('backupPrivate')}</p>
                {input('remoteUrl')}
                {input('branch')}
                <label className="block">
                  {t('backupToken')}
                  <input
                    type="password"
                    autoComplete="new-password"
                    className="block w-full"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => action('test')}>
                    {t('backupTest')}
                  </button>
                  <button type="button" onClick={() => action('forget')}>
                    {t('backupForget')}
                  </button>
                </div>
                {run(false)}
                {check('autoSync')}
                {draft.autoSync && number('autoSyncIntervalMinutes')}
              </>
            )}
          </section>
        )}
        {(draft.enabled || remote) && (
          <section>
            {check('assets')}
            <p>{t('backupScope')}</p>
            {input('authorName')}
            {input('authorEmail')}
          </section>
        )}
        <div className="flex items-center gap-2">
          <button type="submit" className="font-semibold text-purple-600">
            {t('save')}
          </button>
          <span role="status">
            {disabled
              ? t('loading')
              : message
                ? t(message)
                : syncError
                  ? t('backup_' + syncError)
                  : changed
                    ? t('backupUnsaved')
                    : ''}
          </span>
        </div>
      </fieldset>
    </form>
  );
}
