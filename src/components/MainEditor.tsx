/**
 * MainEditor.tsx — Primary Note Editor Coordinator.
 * Manages active note state, tag updates, and switches
 * between LivePreviewEditor (WYSIWYG) and RawSourceEditor (Plain-text code editor).
 */
import React, { useRef, useCallback, useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { storage } from '@/services/storage';
import { useUiStore } from '@/store/uiStore';
import { eventBus } from '@/lib/eventBus';
import { Menu } from 'lucide-react';

// Custom Hooks
import { useNoteContent } from '@/hooks/useNoteContent';
import { useDiagramManager } from '@/hooks/useDiagramManager';
import { useTaskDecisionModals } from '@/hooks/useTaskDecisionModals';

// Core Editor Engines & Header
import { SaveStatus } from '@/components/editor/SaveStatus';
import { useWorkspaceStore } from '@/store/workspaceStore';
import { LivePreviewEditor } from '@/components/editor/LivePreviewEditor';
import { RawSourceEditor } from '@/components/editor/RawSourceEditor';
import { EditorHeader } from '@/components/EditorHeader';
import { EditorModalCoordinator } from '@/components/editor/EditorModalCoordinator';
import { PdfSplitViewer } from '@/components/pdf/PdfSplitViewer';
import { formatPdfQuote } from '@/utils/pdfQuoteFormatter';
import { useTaskStore } from '@/store/taskStore';
import { useNoteStore } from '@/store/noteStore';
import { updateFrontmatterFields } from '@/utils/frontmatter';
import { isNoteIdMatch } from '@/utils/pathUtils';
import { NoteTasksBottomPanel } from '@/components/tasks/NoteTasksBottomPanel';

export const MainEditor: React.FC = () => {
  const { t } = useTranslation();
  const switching = useWorkspaceStore(s => s.isSwitching);
  const theme = useUiStore((s) => s.theme);
  const fontSize = useUiStore((s) => s.fontSize);
  const language = useUiStore((s) => s.language);
  const editorMode = useUiStore((s) => s.editorMode);
  const rightPanelOpen = useUiStore((s) => s.rightPanelOpen);
  const toggleRightPanel = useUiStore((s) => s.toggleRightPanel);
  const pdfSplitReader = useUiStore((s) => s.pdfSplitReader);
  const closePdfSplitReader = useUiStore((s) => s.closePdfSplitReader);

  const editorRef = useRef<any>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  // 1. Note Content & Persistence Hook
  const {
    currentNoteId,
    otherNotes,
    localContent,
    getLatestContent,
    handleUpdate,
    currentTags,
    vaultTags,
    showTagPopover,
    setShowTagPopover,
    updateNoteTags,
  } = useNoteContent();

  // Close PDF split reader when user switches to a different note
  const prevNoteIdRef = useRef(currentNoteId);
  useEffect(() => {
    if (prevNoteIdRef.current && prevNoteIdRef.current !== currentNoteId) {
      closePdfSplitReader();
    }
    prevNoteIdRef.current = currentNoteId;
  }, [currentNoteId, closePdfSplitReader]);

  // Stable insertText helper for quotes, diagrams & asset hooks
  const insertText = useCallback(
    (text: string, explicitPos?: number) => {
      if (editorRef.current) {
        const view = editorRef.current;
        const targetPos = typeof explicitPos === 'number' && explicitPos >= 0 && explicitPos <= view.state.doc.length
          ? explicitPos
          : view.state.selection?.main?.head ?? view.state.doc.length;

        let textToInsert = text;
        if (targetPos > 0) {
          const prevChar = view.state.doc.sliceString(targetPos - 1, targetPos);
          if (prevChar !== '\n' && !textToInsert.startsWith('\n')) {
            textToInsert = '\n' + textToInsert;
          }
        }
        if (targetPos < view.state.doc.length) {
          const nextChar = view.state.doc.sliceString(targetPos, targetPos + 1);
          if (nextChar !== '\n' && !textToInsert.endsWith('\n')) {
            textToInsert = textToInsert + '\n';
          }
        }

        view.dispatch({
          changes: { from: targetPos, insert: textToInsert },
          selection: { anchor: targetPos + textToInsert.length },
          scrollIntoView: true,
        });
        view.focus();
        handleUpdate(view.state.doc.toString());
      } else {
        const latest = getLatestContent();
        const newContent = (latest ? latest + '\n' : '') + text;
        handleUpdate(newContent);
      }
    },
    [handleUpdate, getLatestContent]
  );

  // 2. Diagrams & Sketches Hook (YADA & Excalidraw)
  const {
    diagramModalOpen,
    setDiagramModalOpen,
    diagramInitialMetadata,
    openDiagramEditor,
    handleSaveDiagram,
    excalidrawModalOpen,
    setExcalidrawModalOpen,
    sketchInitialData,
    openExcalidrawEditor,
    handleSaveSketch,
  } = useDiagramManager(currentNoteId, insertText, editorRef);

  // 3. Task & Decision Modals Hook
  const {
    taskModalData,
    setTaskModalData,
    decisionModalData,
    setDecisionModalData,
    handleOpenTaskModal,
    handleEditTaskDirect,
    handleSaveTaskModal,
    handleOpenDecisionModal,
    handleSaveDecisionModal,
  } = useTaskDecisionModals(currentNoteId);

  // 3.1 Task Store & Note Tasks
  const tasks = useTaskStore((s) => s.tasks);
  const taskRegistry = useTaskStore((s) => s.registry);
  const loadTasks = useTaskStore((s) => s.loadTasks);
  const toggleTask = useTaskStore((s) => s.toggleTask);
  const updateTaskMetadata = useTaskStore((s) => s.updateTaskMetadata);

  const hasLoadedTasksRef = useRef(false);
  useEffect(() => {
    if (currentNoteId && !hasLoadedTasksRef.current) {
      hasLoadedTasksRef.current = true;
      loadTasks();
    }
  }, [currentNoteId, loadTasks]);

  const noteTasks = useMemo(() => {
    if (!currentNoteId) return [];
    return tasks.filter((t) => isNoteIdMatch(t.note_id, currentNoteId));
  }, [tasks, currentNoteId]);

  // 4. Inline AI State
  const [inlineAiState, setInlineAiState] = useState<{
    isOpen: boolean;
    top: number;
    lineFrom?: number;
  }>({ isOpen: false, top: 0 });

  // Image Upload Handler
  const imageInsertPosRef = useRef<number | null>(null);
  const handleOpenImagePicker = useCallback((targetPos?: number) => {
    if (typeof targetPos === 'number') {
      imageInsertPosRef.current = targetPos;
    } else if (editorRef.current) {
      imageInsertPosRef.current = editorRef.current.state.selection.main.head;
    } else {
      imageInsertPosRef.current = null;
    }
    fileInputRef.current?.click();
  }, [editorRef]);

  const handleImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !currentNoteId || !editorRef.current) return;

    try {
      const buffer = await file.arrayBuffer();
      const relativePath = await storage.saveImageBytes(currentNoteId, file.name, new Uint8Array(buffer));
      const markdownImage = `![${file.name}](${relativePath})\n`;
      insertText(markdownImage, imageInsertPosRef.current ?? undefined);
    } catch (err) {
      console.error('Failed to save image attachment:', err);
    } finally {
      imageInsertPosRef.current = null;
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  // PDF Attachment Handler
  const pdfAttachmentInputRef = useRef<HTMLInputElement>(null);
  const pdfAttachmentInsertPosRef = useRef<number | null>(null);
  const handleOpenPdfPicker = useCallback((targetPos?: number) => {
    if (typeof targetPos === 'number') {
      pdfAttachmentInsertPosRef.current = targetPos;
    } else if (editorRef.current) {
      pdfAttachmentInsertPosRef.current = editorRef.current.state.selection.main.head;
    } else {
      pdfAttachmentInsertPosRef.current = null;
    }
    pdfAttachmentInputRef.current?.click();
  }, [editorRef]);

  const handlePdfAttachmentSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !currentNoteId || !editorRef.current) return;

    try {
      const buffer = await file.arrayBuffer();
      const relativePath = await storage.saveImageBytes(currentNoteId, file.name, new Uint8Array(buffer));
      const markdownPdf = `[${file.name}](${relativePath})\n`;
      insertText(markdownPdf, pdfAttachmentInsertPosRef.current ?? undefined);
    } catch (err) {
      console.error('Failed to save PDF attachment:', err);
    } finally {
      pdfAttachmentInsertPosRef.current = null;
      if (pdfAttachmentInputRef.current) {
        pdfAttachmentInputRef.current.value = '';
      }
    }
  };

  // PDF Upload Handler
  const handlePdfSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      eventBus.emit('modal:pdf-import', { file, buffer });
    } catch (err) {
      console.error('Failed to read PDF file:', err);
    } finally {
      if (pdfInputRef.current) {
        pdfInputRef.current.value = '';
      }
    }
  };

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDraggingOver) {
      setIsDraggingOver(true);
    }
  }, [isDraggingOver]);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDraggingOver(false);
  }, []);

  const handleDrop = useCallback(async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);

    const file = e.dataTransfer.files?.[0];
    if (!file) return;

    if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
      const buffer = await file.arrayBuffer();
      eventBus.emit('modal:pdf-import', { file, buffer });
      return;
    }

    if (file.type.startsWith('image/')) {
      if (!currentNoteId) return;
      try {
        const buffer = await file.arrayBuffer();
        const relativePath = await storage.saveImageBytes(currentNoteId, file.name, new Uint8Array(buffer));
        const markdownImage = `![${file.name}](${relativePath})\n`;
        insertText(markdownImage);
      } catch (err) {
        console.error('Failed to save dropped image:', err);
      }
    }
  }, [currentNoteId, insertText]);

  // Window event listener for manual PDF file picker trigger
  useEffect(() => {
    const handleTriggerPicker = () => {
      pdfInputRef.current?.click();
    };
    window.addEventListener('open-pdf-import-picker', handleTriggerPicker);
    return () => {
      window.removeEventListener('open-pdf-import-picker', handleTriggerPicker);
    };
  }, []);

  if (!currentNoteId) {
    return (
      <main
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        inert={switching}
        className="h-full flex flex-col bg-mac-mainLight dark:bg-mac-mainDark flex-1 text-gray-500 relative select-none min-h-0"
      >
        {/* Mobile Top Header for Empty State (ensures Sidebar Menu is ALWAYS accessible) */}
        <header className="shrink-0 pt-safe bg-mac-mainLight/80 dark:bg-mac-mainDark/80 backdrop-blur-xs border-b border-mac-borderLight dark:border-mac-borderDark z-30 select-none">
          <div className="h-11 min-h-[44px] flex items-center justify-between px-3 md:px-4">
            <div className="flex items-center gap-2">
              <button
                onClick={() => useUiStore.getState().setSidebarOpen(true)}
                className="md:hidden p-2 rounded-lg text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-gray-100 hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer shrink-0 -ml-1 min-w-[38px] min-h-[38px] flex items-center justify-center active:scale-95"
                title={t('expandSidebar')}
              >
                <Menu size={20} />
              </button>
              <span className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                {t('noNoteSelected')}
              </span>
            </div>
          </div>
        </header>

        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
          <input
            type="file"
            ref={pdfInputRef}
            accept=".pdf,application/pdf"
            onChange={handlePdfSelect}
            className="hidden"
          />

          {isDraggingOver && (
            <div className="absolute inset-0 z-40 flex items-center justify-center bg-purple-500/10 backdrop-blur-xs border-2 border-dashed border-purple-500 rounded-2xl m-3 pointer-events-none animate-in fade-in duration-100">
              <div className="flex flex-col items-center gap-2 bg-white dark:bg-zinc-900 px-6 py-4 rounded-xl shadow-xl border border-purple-500/30 text-center">
                <span className="text-3xl">📄</span>
                <p className="text-sm font-bold text-gray-800 dark:text-gray-100">
                  {t('dropPdfHere')}
                </p>
                <p className="text-xs text-gray-500">
                  {t('dropPdfSubtitle')}
                </p>
              </div>
            </div>
          )}

          <div className="flex flex-col items-center gap-3">
            <p>{t('selectNotePrompt')}</p>
            <div className="flex items-center gap-2">
              <button
                onClick={() => useNoteStore.getState().createNote(t('newNoteDefaultName', 'Untitled'))}
                className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-xs font-semibold text-white transition-colors shadow-xs cursor-pointer"
              >
                <span>＋</span>
                <span>{t('newNote', 'New Note')}</span>
              </button>
              <button
                onClick={() => pdfInputRef.current?.click()}
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-800 hover:border-purple-500/50 bg-white dark:bg-zinc-900 text-xs font-medium text-gray-700 dark:text-gray-300 hover:text-purple-600 dark:hover:text-purple-400 transition-colors shadow-xs cursor-pointer"
              >
                <span>📄</span>
                <span>{t('importPdf')}</span>
              </button>
            </div>
          </div>
        </div>

        <EditorModalCoordinator
          editorRef={editorRef}
          currentNoteId={null}
          otherNotes={otherNotes}
          diagramModalOpen={diagramModalOpen}
          setDiagramModalOpen={setDiagramModalOpen}
          diagramInitialMetadata={diagramInitialMetadata}
          handleSaveDiagram={handleSaveDiagram}
          excalidrawModalOpen={excalidrawModalOpen}
          setExcalidrawModalOpen={setExcalidrawModalOpen}
          sketchInitialData={sketchInitialData}
          handleSaveSketch={handleSaveSketch}
          taskModalData={taskModalData}
          setTaskModalData={setTaskModalData}
          handleSaveTaskModal={handleSaveTaskModal}
          decisionModalData={decisionModalData}
          setDecisionModalData={setDecisionModalData}
          handleSaveDecisionModal={handleSaveDecisionModal}
          inlineAiState={inlineAiState}
          setInlineAiState={setInlineAiState}
        />
      </main>
    );
  }

  return (
    <main
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      inert={switching}
      className="h-full flex flex-col bg-mac-mainLight dark:bg-mac-mainDark transition-all duration-200 ease-mac-ease flex-1 min-h-0 overflow-hidden relative print:h-auto print:overflow-visible print:block"
    >
      {/* Hidden File Input for Image Upload */}
      <input
        type="file"
        ref={fileInputRef}
        accept="image/*"
        onChange={handleImageSelect}
        className="hidden"
      />

      {/* Hidden File Input for PDF Import */}
      <input
        type="file"
        ref={pdfInputRef}
        accept=".pdf,application/pdf"
        onChange={handlePdfSelect}
        className="hidden"
      />

      {/* Hidden File Input for PDF Attachment */}
      <input
        type="file"
        ref={pdfAttachmentInputRef}
        accept=".pdf,application/pdf"
        onChange={handlePdfAttachmentSelect}
        className="hidden"
      />

      {/* Visual Drag Over Overlay */}
      {isDraggingOver && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-purple-500/10 backdrop-blur-xs border-2 border-dashed border-purple-500 rounded-2xl m-3 pointer-events-none animate-in fade-in duration-100">
          <div className="flex flex-col items-center gap-2 bg-white dark:bg-zinc-900 px-6 py-4 rounded-xl shadow-xl border border-purple-500/30 text-center">
            <span className="text-3xl">📄</span>
            <p className="text-sm font-bold text-gray-800 dark:text-gray-100">
              PDF veya Görseli Buraya Bırakın
            </p>
            <p className="text-xs text-gray-500">
              Akıllı İçe Aktarma Sihirbazı otomatik olarak açılacaktır
            </p>
          </div>
        </div>
      )}

      {/* Editor Header */}
      <EditorHeader
        currentNoteId={currentNoteId}
        localContent={localContent}
        currentTags={currentTags}
        vaultTags={vaultTags}
        rightPanelOpen={rightPanelOpen}
        showTagPopover={showTagPopover}
        onToggleRightPanel={toggleRightPanel}
        onToggleTagPopover={() => setShowTagPopover(!showTagPopover)}
        onCloseTagPopover={() => setShowTagPopover(false)}
        onUpdateTags={(newTags) => {
          if (currentNoteId) updateNoteTags(currentNoteId, newTags);
        }}
        onUpdateMetadata={(updates) => {
          if (!currentNoteId) return;
          const newContent = updateFrontmatterFields(getLatestContent(), updates);
          handleUpdate(newContent);
          // Immediately sync note_type into noteStore state so FileTreeNode updates instantly
          useNoteStore.getState().updateNoteMetadata(currentNoteId, {
            note_type: typeof updates.type === 'string' ? updates.type : undefined,
            description: typeof updates.description === 'string' ? updates.description : undefined,
          });
        }}
      />

      <SaveStatus />

      {/* Workspace Area: Optional PDF Split Viewer + Note Editor */}
      <div className="flex-1 flex min-h-0 min-w-0 w-full overflow-hidden relative">
        {pdfSplitReader.isOpen && (
          <PdfSplitViewer
            pdfPath={pdfSplitReader.pdfPath}
            pdfName={pdfSplitReader.pdfName}
            initialPage={pdfSplitReader.initialPage}
            jumpKey={pdfSplitReader.jumpKey}
            onClose={closePdfSplitReader}
            onInsertQuote={(quoteText, pageNum) => {
              const quoteMarkdown = formatPdfQuote(quoteText, pageNum, pdfSplitReader.pdfPath, language);
              insertText(quoteMarkdown);
            }}
          />
        )}

        <div className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden relative">
          <div className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden relative">
            {editorMode === 'preview' ? (
              <LivePreviewEditor key={currentNoteId}
                onChange={handleUpdate}
                editorRef={editorRef}
                theme={theme}
                fontSize={fontSize}
                currentNoteId={currentNoteId}
                otherNotes={otherNotes}
                onOpenDiagramEditor={openDiagramEditor}
                onOpenExcalidrawEditor={openExcalidrawEditor}
                onOpenImagePicker={handleOpenImagePicker}
                onOpenPdfPicker={handleOpenPdfPicker}
                onOpenTaskModal={handleOpenTaskModal}
                onOpenDecisionModal={handleOpenDecisionModal}
                onOpenMermaidModal={() => eventBus.emit('modal:edit-mermaid', { code: '' })}
                onOpenCodeModal={(lang) =>
                  eventBus.emit('modal:edit-code-block', { code: '', lang: lang || 'typescript' })
                }
                onOpenEmbedModal={() => eventBus.emit('modal:edit-embed', { url: '', height: 480 })}
                onOpenInlineAi={(top, lineFrom) => setInlineAiState({ isOpen: true, top, lineFrom })}
              />
            ) : (
              <RawSourceEditor key={currentNoteId}
                currentNoteId={currentNoteId}
                onChange={handleUpdate}
                editorRef={editorRef}
                theme={theme}
                fontSize={fontSize}
              />
            )}
          </div>

          {/* Note Tasks Bottom Collapsible Panel (Only shown on desktop if note has tasks) */}
          {noteTasks.length > 0 && (
            <div className="hidden md:block">
              <NoteTasksBottomPanel
                tasks={noteTasks}
                registry={taskRegistry}
                onToggleTask={toggleTask}
                onEditTask={handleEditTaskDirect}
                onUpdateTask={updateTaskMetadata}
                onScrollToTask={(lineNumber) => {
                  eventBus.emit('editor:scroll-to-heading', { line: lineNumber });
                  window.dispatchEvent(new CustomEvent('scroll-to-heading', { detail: { line: lineNumber } }));
                }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Centralized Modals Coordinator */}
      <EditorModalCoordinator
        editorRef={editorRef}
        currentNoteId={currentNoteId}
        otherNotes={otherNotes}
        diagramModalOpen={diagramModalOpen}
        setDiagramModalOpen={setDiagramModalOpen}
        diagramInitialMetadata={diagramInitialMetadata}
        handleSaveDiagram={handleSaveDiagram}
        excalidrawModalOpen={excalidrawModalOpen}
        setExcalidrawModalOpen={setExcalidrawModalOpen}
        sketchInitialData={sketchInitialData}
        handleSaveSketch={handleSaveSketch}
        taskModalData={taskModalData}
        setTaskModalData={setTaskModalData}
        handleSaveTaskModal={handleSaveTaskModal}
        decisionModalData={decisionModalData}
        setDecisionModalData={setDecisionModalData}
        handleSaveDecisionModal={handleSaveDecisionModal}
        inlineAiState={inlineAiState}
        setInlineAiState={setInlineAiState}
      />
    </main>
  );
};
