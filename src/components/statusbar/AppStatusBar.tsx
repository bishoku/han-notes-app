import React from 'react';
import { useTranslation } from 'react-i18next';
import { useGitStore } from '@/store/gitStore';
import { useAiStore } from '@/store/aiStore';
import { useNoteStore } from '@/store/noteStore';
import { useUiStore } from '@/store/uiStore';
import { Sparkles, Loader2, FileText, Clock, History, Eye, FileCode } from 'lucide-react';
import { SyncStatusBadge } from '@/components/sync/SyncStatusBadge';

export const AppStatusBar: React.FC = () => {
  const { t } = useTranslation();
  const { settings, isSyncing, syncError, historyError, openHistoryDrawer, syncNow, isInitialized } =
    useGitStore();
  const modelDownloadProgress = useAiStore((s) => s.modelDownloadProgress);
  const isAiIndexing = useAiStore((s) => s.isIndexing);
  const { currentNoteId, currentNoteContent } = useNoteStore();

  const editorMode = useUiStore((s) => s.editorMode);
  const setEditorMode = useUiStore((s) => s.setEditorMode);

  // Compute note words and characters
  const text = currentNoteContent || '';
  const charCount = text.length;
  const wordCount = text.trim() ? text.trim().split(/\s+/).length : 0;
  const readingTimeMinutes = Math.max(1, Math.ceil(wordCount / 200));

  return (
    <footer className="hidden md:flex h-6.5 min-h-[26px] max-h-[26px] bg-mac-sidebarLight/95 dark:bg-mac-sidebarDark/95 border-t border-mac-borderLight dark:border-mac-borderDark px-3 items-center justify-between text-[11px] text-gray-600 dark:text-zinc-400 select-none z-30 shrink-0 backdrop-blur-xs font-sans transition-colors duration-200">
      <div className="flex items-center gap-3">
        <SyncStatusBadge variant="statusbar" />
        {currentNoteId && (
          <button className="flex items-center gap-1" onClick={() => openHistoryDrawer(currentNoteId)}>
            <History size={13} />
            {t('gitHistoryTitle')}
          </button>
        )}
        {settings.enabled && isInitialized && (
          <button disabled={isSyncing} onClick={() => syncNow(true)}>
            Git · han-snapshots
          </button>
        )}
        {settings.mode !== 'local' && (
          <button disabled={isSyncing} onClick={() => syncNow(false)}>
            {t('backupNow')}
          </button>
        )}
        {isSyncing && <Loader2 className="animate-spin" size={13} />}
        {(syncError || historyError) && (
          <span role="alert" className="text-red-500">
            {t(historyError ? 'historyFailed' : 'backup_' + syncError)}
          </span>
        )}
      </div>

      {/* ── Center: AI Embedding & Indexing Indicator ── */}
      <div className="flex items-center gap-2 px-2">
        {modelDownloadProgress && modelDownloadProgress.progress < 100 ? (
          <div className="flex items-center gap-1.5 text-purple-600 dark:text-purple-400 bg-purple-500/10 px-2 py-0.5 rounded-full font-medium animate-pulse">
            <Sparkles className="w-3 h-3 shrink-0" />
            <span>{t('statusAiModelDownloading')}</span>
          </div>
        ) : isAiIndexing ? (
          <div className="flex items-center gap-1.5 text-blue-600 dark:text-blue-400 bg-blue-500/10 px-2 py-0.5 rounded-full font-medium">
            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
            <span>{t('aiIndexing')}...</span>
          </div>
        ) : null}
      </div>

      {/* ── Right: Document Stats & Workspace Metadata ── */}
      <div className="flex items-center gap-2.5">
        {currentNoteId && (
          <>
            {/* Word & Char Count */}
            <div
              className="flex items-center gap-1 px-1 py-0.5 text-gray-600 dark:text-zinc-400"
              title={`${t('statusWordsCount', { count: wordCount })}, ${t('statusCharsCount', { count: charCount })}`}
            >
              <FileText className="w-3 h-3 opacity-60" />
              <span>
                {t('statusWordsCount', { count: wordCount })}, {t('statusCharsCount', { count: charCount })}
              </span>
            </div>

            <span className="text-gray-300 dark:text-zinc-700 hidden md:inline">|</span>

            {/* Reading Time */}
            <div
              className="hidden md:flex items-center gap-1 px-1 py-0.5 text-gray-500 dark:text-zinc-500"
              title={t('statusReadingTime', { minutes: readingTimeMinutes })}
            >
              <Clock className="w-3 h-3 opacity-60" />
              <span>{t('statusReadingTime', { minutes: readingTimeMinutes })}</span>
            </div>

            <span className="text-gray-300 dark:text-zinc-700 hidden sm:inline">|</span>
          </>
        )}

        {/* Editor Mode Quick Switcher */}
        <button
          onClick={() => setEditorMode(editorMode === 'preview' ? 'raw' : 'preview')}
          className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium text-gray-700 dark:text-zinc-300 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer transition-colors"
          title={`${editorMode === 'preview' ? t('statusEditorPreview') : t('statusEditorRaw')}`}
        >
          {editorMode === 'preview' ? (
            <Eye className="w-3 h-3 text-purple-600 dark:text-purple-400" />
          ) : (
            <FileCode className="w-3 h-3 text-purple-600 dark:text-purple-400" />
          )}
          <span>{editorMode === 'preview' ? t('modePreview') : t('modeRaw')}</span>
        </button>

        <span className="text-gray-300 dark:text-zinc-700 hidden sm:inline">|</span>

        {/* Encoding / Format Badge */}
        <div className="hidden sm:flex items-center gap-1 text-[10px] font-mono opacity-75">
          <span>UTF-8</span>
          <span className="opacity-40">/</span>
          <span>Markdown</span>
        </div>
      </div>
    </footer>
  );
};
