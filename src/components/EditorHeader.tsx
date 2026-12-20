import { showToast } from '@/store/toastStore';
import { SaveStatus } from './editor/SaveStatus';
import React, { useEffect, useState, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useNoteStore, type TagCount } from '@/store/noteStore';
import { MultiBadgeSelect } from '@/components/MultiBadgeSelect';
import { useGitStore } from '@/store/gitStore';
import { useAiStore } from '@/store/aiStore';
import {
  PanelRightClose,
  PanelRightOpen,
  PanelLeftOpen,
  Tag,
  X,
  History,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileCode,
  Printer,
  Menu,
  MoreVertical,
  Sparkles,
  List,
  FileText,
  Folder,
  Pencil,
} from 'lucide-react';

import { useUiStore } from '@/store/uiStore';
import { cn } from '@/lib/utils';
import { splitFrontmatter, parseFrontmatterFields } from '@/utils/frontmatter';

const NOTE_TYPES = [
  { value: '', labelKey: '—' },
  { value: 'concept', labelKey: 'typeConcept' },
  { value: 'procedure', labelKey: 'typeProcedure' },
  { value: 'guide', labelKey: 'typeGuide' },
  { value: 'reference', labelKey: 'typeReference' },
  { value: 'decision-log', labelKey: 'typeDecisionLog' },
  { value: 'task-log', labelKey: 'typeTaskLog' },
];

interface EditorHeaderProps {
  currentNoteId: string;
  localContent: string;
  currentTags: string[];
  vaultTags: TagCount[];
  rightPanelOpen: boolean;
  showTagPopover: boolean;
  onToggleRightPanel: () => void;
  onToggleTagPopover: () => void;
  onCloseTagPopover: () => void;
  onUpdateTags: (tags: string[]) => void;
  onUpdateMetadata?: (updates: Record<string, string | string[]>) => void;
}

export const EditorHeader: React.FC<EditorHeaderProps> = ({
  currentNoteId,
  localContent: _localContent,
  currentTags,
  vaultTags,
  rightPanelOpen,
  showTagPopover,
  onToggleRightPanel,
  onToggleTagPopover,
  onCloseTagPopover,
  onUpdateTags,
  onUpdateMetadata,
}) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const fontSize = useUiStore(s => s.fontSize);
  const setFontSize = useUiStore(s => s.setFontSize);
  const editorMode = useUiStore(s => s.editorMode);
  const setEditorMode = useUiStore(s => s.setEditorMode);
  const sidebarOpen = useUiStore(s => s.sidebarOpen);
  const setSidebarOpen = useUiStore(s => s.setSidebarOpen);
  const setSettingsModalOpen = useUiStore(s => s.setSettingsModalOpen);

  const renameNode = useNoteStore(s => s.renameNode);
  const setActiveFolder = useNoteStore(s => s.setActiveFolder);

  const isAiEnabled = useAiStore(s => s.settings.enabled);
  const isChatDrawerOpen = useAiStore(s => s.isChatDrawerOpen);
  const setChatDrawerOpen = useAiStore(s => s.setChatDrawerOpen);

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showMetaPopover, setShowMetaPopover] = useState(false);
  const [isRenamingTitle, setIsRenamingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const titleInputRef = useRef<HTMLInputElement>(null);

  // Split currentNoteId into folder breadcrumb and clean note title
  const { folderPath, noteTitle } = useMemo(() => {
    const clean = currentNoteId.replace(/\.md$/i, '');
    const parts = clean.split('/').filter(Boolean);
    const title = parts.pop() || clean;
    return {
      folderPath: parts.join('/'),
      noteTitle: title,
    };
  }, [currentNoteId]);

  const handleStartRename = () => {
    setTitleDraft(noteTitle);
    setIsRenamingTitle(true);
    setTimeout(() => {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    }, 10);
  };

  const handleCommitRename = async () => {
    if (!isRenamingTitle) return;
    setIsRenamingTitle(false);
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === noteTitle) return;
    const relPath = currentNoteId.endsWith('.md') ? currentNoteId : `${currentNoteId}.md`;
    try {
      await renameNode(relPath, trimmed);
    } catch {
      setIsRenamingTitle(true);
      showToast(t('draftSaveError'), {type:'error'});
      requestAnimationFrame(() => titleInputRef.current?.focus());
    }
  };

  const handleFolderBreadcrumbClick = () => {
    if (!folderPath) return;
    setSidebarOpen(true);
    setActiveFolder(folderPath);
  };

  // Parse current frontmatter fields from localContent
  const frontmatterFields = useMemo(() => {
    const [yaml] = splitFrontmatter(_localContent);
    return parseFrontmatterFields(yaml);
  }, [_localContent]);

  const currentType = (frontmatterFields.get('type') as string) || '';
  const currentDescription = (frontmatterFields.get('description') as string) || '';
  const currentCreatedAt = (frontmatterFields.get('created_at') as string) || '';
  const currentUpdatedAt = (frontmatterFields.get('updated_at') as string) || '';

  const handleToggleAi = () => {
    if (isAiEnabled) {
      setChatDrawerOpen(!isChatDrawerOpen);
    } else {
      setSettingsModalOpen(true);
    }
  };

  // Navigation shortcuts: Alt+Left / Alt+Right or Cmd+[ / Cmd+]
  useEffect(() => {
    const handleNavShortcuts = (e: KeyboardEvent) => {
      // Don't capture when typing in an input
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;

      if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        navigate(-1);
      } else if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        navigate(1);
      }
    };
    window.addEventListener('keydown', handleNavShortcuts);
    return () => window.removeEventListener('keydown', handleNavShortcuts);
  }, [navigate]);

  // PDF Export using native print engine
  const handleExportPdf = () => {
    if (!currentNoteId) return;
    const noteTitle = currentNoteId.replace(/\.md$/, '').split('/').pop() || 'note';
    const originalTitle = document.title;
    document.title = noteTitle;
    window.print();
    setTimeout(() => {
      document.title = originalTitle;
    }, 1000);
  };

  return (
    <header className="@container/editor print:hidden shrink-0 pt-safe bg-mac-mainLight/80 dark:bg-mac-mainDark/80 backdrop-blur-xs border-b border-mac-borderLight dark:border-mac-borderDark z-30 select-none relative">
      <div className="h-11 min-h-[44px] flex items-center justify-between px-3 md:px-4 gap-2">
        {/* ── Left Side: Back/Forward, Note Title, Tags ── */}
        <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400 font-medium min-w-0 flex-1">
        {/* Mobile Sidebar Open Button */}
        <button
          onClick={() => setSidebarOpen(true)}
          className="md:hidden p-2 rounded-lg text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-gray-100 hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer shrink-0 -ml-1 min-w-[38px] min-h-[38px] flex items-center justify-center active:scale-95"
          title={t('expandSidebar')}
        >
          <Menu size={20} />
        </button>

        {/* Desktop Expand Sidebar Button (Visible when sidebar is collapsed) */}
        {!sidebarOpen && (
          <button
            onClick={() => setSidebarOpen(true)}
            className="hidden md:inline-flex p-1 rounded-md text-gray-500 hover:text-purple-600 dark:hover:text-purple-400 hover:bg-purple-500/10 transition-colors cursor-pointer shrink-0 mr-0.5"
            title={t('expandSidebar')}
          >
            <PanelLeftOpen size={16} />
          </button>
        )}

        {/* Desktop Navigation Arrows */}
        <div className="flex max-md:invisible max-md:w-0 max-md:overflow-hidden items-center gap-0.5 pr-1.5 border-r border-gray-200 dark:border-zinc-800 shrink-0">
          <button
            onClick={() => navigate(-1)}
            className="p-1 rounded-md text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
            title={t('navBack')}
          >
            <ChevronLeft size={15} />
          </button>
          <button
            onClick={() => navigate(1)}
            className="p-1 rounded-md text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
            title={t('navForward')}
          >
            <ChevronRight size={15} />
          </button>
        </div>

        {/* Interactive Note Breadcrumb & Inline Editable Title */}
        <div className="flex items-center gap-1 min-w-0 shrink">
          {folderPath && (
            <>
              <button
                type="button"
                onClick={handleFolderBreadcrumbClick}
                className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-black/5 dark:hover:bg-white/5 transition-colors truncate max-w-[140px] cursor-pointer"
                title={`${t('folder', 'Klasör')}: ${folderPath}`}
              >
                <Folder size={12} className="shrink-0 text-amber-500/80" />
                <span className="truncate">{folderPath}</span>
              </button>
              <span className="hidden sm:inline text-gray-300 dark:text-zinc-700">/</span>
            </>
          )}

          {isRenamingTitle ? (
            <input
              ref={titleInputRef}
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={handleCommitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleCommitRename();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setIsRenamingTitle(false);
                }
              }}
              className="px-2 py-0.5 text-xs font-semibold text-gray-900 dark:text-gray-100 bg-white dark:bg-zinc-800 border border-mac-accent rounded-md focus:outline-none focus:ring-2 focus:ring-mac-accent/40 min-w-[120px] max-w-[240px]"
            />
          ) : (
            <button
              type="button"
              onClick={handleStartRename}
              className="group flex items-center gap-1.5 px-1.5 py-0.5 rounded-md hover:bg-black/5 dark:hover:bg-white/5 transition-colors truncate min-w-0 cursor-pointer"
              title={t('rename', 'Yeniden Adlandır')}
            >
              <FileText size={13} className="shrink-0 text-mac-accent/80" />
              <span className="truncate text-gray-800 dark:text-gray-200 font-semibold">
                {noteTitle}
              </span>
              <Pencil
                size={11}
                className="shrink-0 text-gray-400 opacity-0 group-hover:opacity-100 transition-opacity"
              />
            </button>
          )}
        </div>
        
        {/* Desktop Note Tags Badges & Popover Trigger */}
        <div className="relative flex items-center shrink-0">
          <div className="hidden @min-[700px]/editor:flex items-center gap-1.5 border-l border-gray-200 dark:border-zinc-800 pl-2 shrink-0">
            <div className="hidden @min-[960px]/editor:flex items-center gap-1 max-w-[160px] overflow-hidden truncate">
              {currentTags.map((tag: string) => (
                <span 
                  key={tag} 
                  className="px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20 flex items-center gap-1 shrink-0"
                >
                  #{tag}
                </span>
              ))}
            </div>

            <button
              onClick={onToggleTagPopover}
              className="px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-gray-300 hover:bg-purple-500/15 hover:text-purple-600 transition-colors flex items-center gap-1 cursor-pointer shrink-0"
              title={t('editNoteTags')}
            >
              <Tag size={11} />
              <span className="hidden sm:inline">{currentTags.length === 0 ? t('addTag') : `${currentTags.length} ${t('noteTags')}`}</span>
            </button>
          </div>

          {/* Tag Manager Popover (Desktop & Mobile) */}
          {showTagPopover && (
            <>
              {/* Invisible backdrop to dismiss popover on click outside */}
              <div
                className="fixed inset-0 z-40 cursor-default"
                onClick={onCloseTagPopover}
              />
              <div className="fixed right-3 top-14 @min-[700px]/editor:absolute @min-[700px]/editor:top-9 @min-[700px]/editor:left-auto @min-[700px]/editor:right-0 z-50 w-72 bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl shadow-2xl p-3 animate-in fade-in zoom-in-95">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-gray-800 dark:text-gray-200 flex items-center gap-1">
                    <Tag size={12} className="text-purple-500" /> {t('noteTags')}
                  </span>
                  <button 
                    onClick={onCloseTagPopover}
                    className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 rounded-md cursor-pointer"
                    title={t('close')}
                  >
                    <X size={12} />
                  </button>
                </div>

                <MultiBadgeSelect
                  label=""
                  values={currentTags}
                  onChange={onUpdateTags}
                  suggestions={vaultTags.map((t: TagCount) => t.tag)}
                  placeholder={t('tagPlaceholder')}
                  badgeStyle="bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20"
                />
              </div>
            </>
          )}
        </div>

        {/* Note Properties Popover */}
        <div className="relative flex items-center shrink-0">
          <button
            onClick={() => setShowMetaPopover(!showMetaPopover)}
            className="hidden @min-[700px]/editor:flex px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-gray-300 hover:bg-blue-500/15 hover:text-blue-600 transition-colors items-center gap-1 cursor-pointer shrink-0"
            title={t('noteProperties')}
          >
            <FileText size={11} />
            <span className="hidden sm:inline">
              {currentType
                ? t(NOTE_TYPES.find(nt => nt.value === currentType)?.labelKey || currentType)
                : t('properties')}
            </span>
          </button>

          {showMetaPopover && (
            <>
              <div
                className="fixed inset-0 z-40 cursor-default"
                onClick={() => setShowMetaPopover(false)}
              />
              <div className="fixed right-3 top-14 @min-[700px]/editor:absolute @min-[700px]/editor:top-9 @min-[700px]/editor:left-auto @min-[700px]/editor:right-0 z-50 w-80 bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl shadow-2xl p-3 animate-in fade-in zoom-in-95">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-bold text-gray-800 dark:text-gray-200 flex items-center gap-1">
                    <FileText size={12} className="text-blue-500" /> {t('noteProperties')}
                  </span>
                  <button
                    onClick={() => setShowMetaPopover(false)}
                    className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 rounded-md cursor-pointer"
                  >
                    <X size={12} />
                  </button>
                </div>

                {/* Note Type */}
                <div className="mb-3">
                  <label className="text-[10px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1 block">
                    {t('noteType')}
                  </label>
                  <select
                    value={currentType}
                    onChange={(e) => onUpdateMetadata?.({ type: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs bg-gray-50 dark:bg-zinc-800 border border-gray-200 dark:border-zinc-700 rounded-xl focus:ring-2 focus:ring-blue-500/40 focus:outline-none text-gray-800 dark:text-gray-200 cursor-pointer"
                  >
                    {NOTE_TYPES.map(nt => (
                      <option key={nt.value} value={nt.value}>
                        {nt.value ? t(nt.labelKey) : nt.labelKey}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Description */}
                <div className="mb-3">
                  <label className="text-[10px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1 block">
                    {t('description')}
                  </label>
                  <input
                    type="text"
                    value={currentDescription}
                    onChange={(e) => onUpdateMetadata?.({ description: e.target.value })}
                    placeholder={t('descriptionPlaceholder')}
                    className="w-full px-2.5 py-1.5 text-xs bg-gray-50 dark:bg-zinc-800 border border-gray-200 dark:border-zinc-700 rounded-xl focus:ring-2 focus:ring-blue-500/40 focus:outline-none text-gray-800 dark:text-gray-200"
                  />
                </div>

                {/* Timestamps (readonly) */}
                <div className="border-t border-gray-100 dark:border-zinc-800 pt-2 mt-1 space-y-1">
                  {currentCreatedAt && (
                    <div className="flex items-center justify-between text-[10px] text-gray-400 dark:text-gray-500">
                      <span className="font-medium">{t('created')}</span>
                      <span className="font-mono">{new Date(currentCreatedAt).toLocaleString()}</span>
                    </div>
                  )}
                  {currentUpdatedAt && (
                    <div className="flex items-center justify-between text-[10px] text-gray-400 dark:text-gray-500">
                      <span className="font-medium">{t('updated')}</span>
                      <span className="font-mono">{new Date(currentUpdatedAt).toLocaleString()}</span>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <SaveStatus compact />
      {/* ── Desktop Right Side: Mode Switcher, Font Size (a/A/A), History, Right Panel ── */}
      <div className="hidden @min-[700px]/editor:flex items-center gap-1.5 shrink-0">
        {/* Editor Mode Segmented Control: Önizleme vs Ham Metin */}
        <div className="flex items-center bg-gray-100/90 dark:bg-zinc-800/90 p-0.5 rounded-lg border border-gray-200/80 dark:border-zinc-700/80 select-none">
          <button
            onClick={() => setEditorMode('preview')}
            className={cn(
              "flex items-center gap-1 px-1.5 sm:px-2 py-0.5 text-[11px] font-medium rounded-md transition-all cursor-pointer",
              editorMode === 'preview'
                ? "bg-white dark:bg-zinc-700 text-purple-600 dark:text-purple-400 shadow-2xs font-semibold"
                : "text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
            )}
            title={t('statusEditorPreview')}
          >
            <Eye size={12} className={editorMode === 'preview' ? "text-purple-600 dark:text-purple-400" : ""} />
            <span className="hidden md:inline">{t('modePreview')}</span>
          </button>
          <button
            onClick={() => setEditorMode('raw')}
            className={cn(
              "flex items-center gap-1 px-1.5 sm:px-2 py-0.5 text-[11px] font-medium rounded-md transition-all cursor-pointer",
              editorMode === 'raw'
                ? "bg-white dark:bg-zinc-700 text-purple-600 dark:text-purple-400 shadow-2xs font-semibold"
                : "text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
            )}
            title={t('statusEditorRaw')}
          >
            <FileCode size={12} className={editorMode === 'raw' ? "text-purple-600 dark:text-purple-400" : ""} />
            <span className="hidden md:inline">{t('modeRaw')}</span>
          </button>
        </div>

        {/* Font Size Segmented Control (a, A, A typography icons) */}
        <div className="flex items-center bg-gray-100/90 dark:bg-zinc-800/90 p-0.5 rounded-lg border border-gray-200/80 dark:border-zinc-700/80 select-none">
          <button
            onClick={() => setFontSize('sm')}
            className={cn(
              "w-5 h-5 flex items-center justify-center rounded-md transition-all cursor-pointer",
              fontSize === 'sm'
                ? "bg-white dark:bg-zinc-700 text-gray-900 dark:text-gray-100 shadow-2xs font-bold"
                : "text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
            )}
            title={t('fontSizeSmall')}
          >
            <span className="text-[10px] font-medium leading-none">a</span>
          </button>
          <button
            onClick={() => setFontSize('md')}
            className={cn(
              "w-5 h-5 flex items-center justify-center rounded-md transition-all cursor-pointer",
              fontSize === 'md'
                ? "bg-white dark:bg-zinc-700 text-gray-900 dark:text-gray-100 shadow-2xs font-bold"
                : "text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
            )}
            title={t('fontSizeMedium')}
          >
            <span className="text-[12px] font-semibold leading-none">A</span>
          </button>
          <button
            onClick={() => setFontSize('lg')}
            className={cn(
              "w-5 h-5 flex items-center justify-center rounded-md transition-all cursor-pointer",
              fontSize === 'lg'
                ? "bg-white dark:bg-zinc-700 text-gray-900 dark:text-gray-100 shadow-2xs font-bold"
                : "text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
            )}
            title={t('fontSizeLarge')}
          >
            <span className="text-[15px] font-bold leading-none">A</span>
          </button>
        </div>

        {/* History / Time Machine Button */}
        {currentNoteId && (
          <button
            onClick={() => useGitStore.getState().openHistoryDrawer(currentNoteId)}
            className="p-1.5 rounded-md hover:bg-purple-500/10 text-gray-500 hover:text-purple-600 dark:hover:text-purple-400 transition-colors cursor-pointer"
            title={t('versionHistoryAndDiff')}
          >
            <History size={15} />
          </button>
        )}

        {/* PDF Export Button */}
        {currentNoteId && (
          <button
            onClick={handleExportPdf}
            className="p-1.5 rounded-md hover:bg-purple-500/10 text-gray-500 hover:text-purple-600 dark:hover:text-purple-400 transition-colors cursor-pointer"
            title={t('exportPdf', 'PDF Olarak Dışa Aktar')}
          >
            <Printer size={15} />
          </button>
        )}

        {/* Right Panel Toggle Button */}
        <button 
          onClick={onToggleRightPanel} 
          className="p-1.5 rounded-md hover:bg-black/5 dark:hover:bg-white/5 text-gray-500 hover:text-gray-800 dark:hover:text-gray-200 transition-colors cursor-pointer" 
          title={rightPanelOpen ? t('collapseRightPanel') : t('expandRightPanel')}
        >
          {rightPanelOpen ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
        </button>
      </div>

      {/* ── Mobile Right Side: AI Assistant Sparkle + More Actions ── */}
      <div className="flex @min-[700px]/editor:hidden items-center gap-1 shrink-0">
        <button
          onClick={handleToggleAi}
          className={cn(
            "p-1.5 rounded-lg transition-colors cursor-pointer",
            isChatDrawerOpen
              ? "bg-purple-600 text-white shadow-xs"
              : "text-purple-600 dark:text-purple-400 hover:bg-purple-500/10"
          )}
          title={t('aiAssistantTitle')}
        >
          <Sparkles size={18} className={isAiEnabled ? "animate-pulse" : ""} />
        </button>

        <div className="relative">
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="p-1.5 rounded-lg text-gray-500 hover:text-gray-800 dark:hover:text-gray-200 hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
            title={t('moreOptions', 'Daha Fazla')}
          >
            <MoreVertical size={18} />
          </button>

          {mobileMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setMobileMenuOpen(false)}
              />
              <div className="absolute right-0 top-9 z-50 w-64 max-h-[calc(100dvh-80px)] overflow-y-auto bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl shadow-2xl p-2 flex flex-col gap-1 text-xs animate-in fade-in zoom-in-95">
                {/* Editor Mode Switcher */}
                <div className="flex items-center justify-between px-2.5 py-2 rounded-xl bg-gray-50 dark:bg-zinc-800/50">
                  <span className="text-gray-500 font-medium">{t('editorMode', 'Mod')}</span>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => setEditorMode('preview')}
                      className={cn(
                        "px-2 py-1 rounded-md flex items-center gap-1 font-medium text-[11px] cursor-pointer transition-all",
                        editorMode === 'preview'
                          ? "bg-white dark:bg-zinc-700 text-purple-600 dark:text-purple-400 shadow-xs font-semibold"
                          : "text-gray-500 hover:text-gray-800 dark:text-gray-400"
                      )}
                    >
                      <Eye size={12} />
                      <span>{t('modePreview')}</span>
                    </button>
                    <button
                      onClick={() => setEditorMode('raw')}
                      className={cn(
                        "px-2 py-1 rounded-md flex items-center gap-1 font-medium text-[11px] cursor-pointer transition-all",
                        editorMode === 'raw'
                          ? "bg-white dark:bg-zinc-700 text-purple-600 dark:text-purple-400 shadow-xs font-semibold"
                          : "text-gray-500 hover:text-gray-800 dark:text-gray-400"
                      )}
                    >
                      <FileCode size={12} />
                      <span>{t('modeRaw')}</span>
                    </button>
                  </div>
                </div>

                {/* Note Tags */}
                <button
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onToggleTagPopover();
                  }}
                  className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 text-gray-700 dark:text-gray-200 transition-colors text-left"
                >
                  <Tag size={15} className="text-purple-500 shrink-0" />
                  <span>{currentTags.length === 0 ? t('addTag') : `${currentTags.length} ${t('noteTags')}`}</span>
                </button>

                {/* Note Properties */}
                <button
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setShowMetaPopover(true);
                  }}
                  className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 text-gray-700 dark:text-gray-200 transition-colors text-left"
                >
                  <FileText size={15} className="text-blue-500 shrink-0" />
                  <span>{t('noteProperties')}</span>
                </button>

                {/* Font Size Selector */}
                <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-gray-50 dark:bg-zinc-800/50">
                  <span className="text-gray-500 font-medium">{t('fontSize', 'Yazı')}</span>
                  <div className="flex items-center gap-1">
                    {(['sm', 'md', 'lg'] as const).map((size) => (
                      <button
                        key={size}
                        onClick={() => setFontSize(size)}
                        className={cn(
                          "w-6 h-6 rounded-md flex items-center justify-center font-bold text-xs cursor-pointer transition-all",
                          fontSize === size
                            ? "bg-white dark:bg-zinc-700 text-purple-600 dark:text-purple-400 shadow-xs"
                            : "text-gray-400 hover:text-gray-700"
                        )}
                      >
                        {size === 'sm' ? 'a' : size === 'md' ? 'A' : 'A+'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Outline & Backlinks */}
                <button
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onToggleRightPanel();
                  }}
                  className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 text-gray-700 dark:text-gray-200 transition-colors text-left"
                >
                  <List size={15} className="text-blue-500 shrink-0" />
                  <span>{t('outline', 'Başlıklar')} & {t('backlinks', 'Bağlantılar')}</span>
                </button>

                {/* Version History */}
                {currentNoteId && (
                  <button
                    onClick={() => {
                      setMobileMenuOpen(false);
                      useGitStore.getState().openHistoryDrawer(currentNoteId);
                    }}
                    className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 text-gray-700 dark:text-gray-200 transition-colors text-left"
                  >
                    <History size={15} className="text-purple-500 shrink-0" />
                    <span>{t('versionHistoryAndDiff')}</span>
                  </button>
                )}

                {/* Export PDF */}
                <button
                  onClick={() => {
                    setMobileMenuOpen(false);
                    handleExportPdf();
                  }}
                  className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 text-gray-700 dark:text-gray-200 transition-colors text-left"
                >
                  <Printer size={15} className="text-gray-500 shrink-0" />
                  <span>{t('exportPdf', 'PDF Olarak Dışa Aktar')}</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
      </div>
    </header>
  );
};

