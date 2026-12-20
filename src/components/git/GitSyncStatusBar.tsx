import { useGitStore } from '@/store/gitStore';
import { useTranslation } from 'react-i18next';

export function GitSyncStatusBar() {
  const { t } = useTranslation();
  const { settings, isSyncing, syncNow } = useGitStore();
  if (settings.mode === 'local') return null;
  return (
    <button disabled={isSyncing} onClick={() => syncNow(false)}>
      {t('backupNow')}
    </button>
  );
}
