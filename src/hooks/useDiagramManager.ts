import { DialogFailure } from './useDialogDraft';
import { useWorkspaceStore } from '@/store/workspaceStore';
import { requireSavedDraft } from '@/store/editorDraft';
import { showToast } from '@/store/toastStore';
import i18n from '@/i18n';
import { prepareSafeDocumentInsertion } from '@/utils/markdownSanitizer';
import { useState, useRef, useCallback, useEffect } from 'react';
import type React from 'react';
import type { EditorView } from '@codemirror/view';
import { storage } from '@/services/storage';
import { extractPngMetadata, injectPngMetadata, YADA_METADATA_KEYWORD, EXCALIDRAW_METADATA_KEYWORD } from '@/utils/pngMetadata';
import { useNoteStore } from '@/store/noteStore';
import { useUiStore } from '@/store/uiStore';
import {
  generateDiagramAiSummary,
  formatDiagramAiComment,
  updateDiagramAiCommentInMarkdown,
} from '@/utils/diagramAiGenerator';
import type { DiagramSavePayload } from 'yada-preview';
import type { ExcalidrawSavePayload } from '@/components/ExcalidrawEditorModal';

/**
 * Custom hook to manage YADA and Excalidraw diagrams/sketches:
 * opening modals, PNG metadata injection & extraction, and persistence.
 */
export function useDiagramManager(
  currentNoteId: string | null,
  editorRef?: React.RefObject<EditorView | null>
) {
  const target = useRef<{note:string; workspace:string|null; doc:string; pos:number; version:string} | null>(null);
  const capture = useCallback((pos?:number) => {
    const view = editorRef?.current;
    if (!view || !currentNoteId) return null;
    return target.current = { note: currentNoteId, workspace: useWorkspaceStore.getState().activeWorkspaceId,
      doc: view.state.doc.toString(), pos: pos ?? view.state.selection.main.head, version: crypto.randomUUID() };
  }, [editorRef, currentNoteId]);

  // Diagram Modal state (YADA)
  const [diagramModalOpen, setDiagramModalOpen] = useState(false);
  const [diagramInitialMetadata, setDiagramInitialMetadata] = useState<{ logicalData?: any; visualData?: any } | null>(null);
  const editingDiagramIdRef = useRef<string | null>(null);

  // Excalidraw Modal state
  const [excalidrawModalOpen, setExcalidrawModalOpen] = useState(false);
  const [sketchInitialData, setSketchInitialData] = useState<any | null>(null);
  const editingSketchIdRef = useRef<string | null>(null);

  const openDiagramEditor = useCallback(async (diagramId?: string, explicitRelPath?: string, targetPos?: number) => {
    const source = capture(targetPos);
    if (!source) return;
    if (diagramId && currentNoteId) {
      try {
        const cleanId = diagramId.replace(/^diagram-/, '');
        const fileNamePng = `diagram-${cleanId}.png`;
        const parentDir = currentNoteId.includes('/')
          ? currentNoteId.split('/').slice(0, -1).join('/')
          : '';
        const targetPath = explicitRelPath || (parentDir ? `${parentDir}/.attachments/${fileNamePng}` : `.attachments/${fileNamePng}`);

        const bytes = await storage.getImageBytes(targetPath);
        const meta = extractPngMetadata(bytes, YADA_METADATA_KEYWORD);
        if (!meta) throw new Error("Missing metadata");
        if (target.current !== source) return;
        setDiagramInitialMetadata(meta);
        editingDiagramIdRef.current = cleanId;
      } catch (err) {
        console.error('Failed to extract diagram metadata from PNG', err);
        showToast(i18n.t('drawingReadError'), {type:'error'});
        return;
      }
    } else {
      setDiagramInitialMetadata(null);
      editingDiagramIdRef.current = null;
    }
    setDiagramModalOpen(true);
  }, [currentNoteId, capture]);

  const openExcalidrawEditor = useCallback(async (sketchId?: string, explicitRelPath?: string, targetPos?: number) => {
    const source = capture(targetPos);
    if (!source) return;
    if (sketchId && currentNoteId) {
      try {
        const cleanId = sketchId.replace(/^sketch-/, '');
        const fileNamePng = `sketch-${cleanId}.png`;
        const parentDir = currentNoteId.includes('/')
          ? currentNoteId.split('/').slice(0, -1).join('/')
          : '';
        const targetPath = explicitRelPath || (parentDir ? `${parentDir}/.attachments/${fileNamePng}` : `.attachments/${fileNamePng}`);

        const bytes = await storage.getImageBytes(targetPath);
        const meta = extractPngMetadata(bytes, EXCALIDRAW_METADATA_KEYWORD);
        if (!meta) throw new Error("Missing metadata");
        if (target.current !== source) return;
        setSketchInitialData(meta);
        editingSketchIdRef.current = cleanId;
      } catch (err) {
        console.error('Failed to load sketch PNG metadata', err);
        showToast(i18n.t('drawingReadError'), {type:'error'});
        return;
      }
    } else {
      setSketchInitialData(null);
      editingSketchIdRef.current = null;
    }
    setExcalidrawModalOpen(true);
  }, [currentNoteId, capture]);

  // Listen for custom edit-diagram events dispatched from image widgets
  useEffect(() => {
    const handleEditDiagram = (e: CustomEvent<string | { id: string; relPath?: string }>) => {
      const detail = e.detail;
      const id = typeof detail === 'string' ? detail : detail.id;
      const relPath = typeof detail === 'object' ? detail.relPath : undefined;
      if (id.startsWith('sketch-')) {
        openExcalidrawEditor(id, relPath);
      } else {
        openDiagramEditor(id, relPath);
      }
    };
    window.addEventListener('edit-diagram', handleEditDiagram as EventListener);
    return () => window.removeEventListener('edit-diagram', handleEditDiagram as EventListener);
  }, [openDiagramEditor, openExcalidrawEditor]);

  // Copy on write. The previous PNG can still be referenced by other notes or history.
  async function saveDrawing(kind: 'diagram' | 'sketch', oldId: string | null, bytes: Uint8Array, summary?: string) {
    const source = target.current;
    if (!source) throw new Error('No target');
    function check() {
      const note = useNoteStore.getState();
      if (!source || source !== target.current || source.workspace !== useWorkspaceStore.getState().activeWorkspaceId ||
          source.note !== note.currentNoteId || source.doc !== editorRef?.current?.state.doc.toString() ||
          source.doc !== note.currentNoteContent.replace(/\r\n?/g, '\n')) throw new Error('Changed source');
    }
    await requireSavedDraft();
    check();
    const name = `${kind}-${source.version}.png`;
    const path = await storage.saveImageBytes(source.note, name, bytes).catch(() => {
      throw new DialogFailure(i18n.t('drawingWriteError'));
    });
    check();
    let text = source.doc;
    if (oldId) {
      const old = `${kind}-${oldId}.png`;
      text = text.replace(/!\[([^\]\n]*)\]\(([^)\n]*)\)/g, (match, alt, url) =>
        url.split('/').pop() === old ? `![${alt === old ? name : alt}](${path})` : match);
      if (text === source.doc) throw new Error('Missing drawing');
      if (summary) text = updateDiagramAiCommentInMarkdown(text.replaceAll('diagram-ai:' + old, 'diagram-ai:' + name), name, summary);
    } else {
      const block = `![${name}](${path})\n` + (summary ? formatDiagramAiComment(name, summary) + '\n' : '');
      const {safeFrom, safeInsertText} = prepareSafeDocumentInsertion(text, source.pos, block);
      text = text.slice(0, safeFrom) + safeInsertText + text.slice(safeFrom);
    }
    await useNoteStore.getState().updateNote(text, source.note).catch(() => {
      throw new DialogFailure(i18n.t('drawingLinkError'));
    });
  }

  async function handleSaveDiagram(payload: DiagramSavePayload) {
    if (!payload.previewDataUri || !payload.logicalJson) throw new DialogFailure(i18n.t('drawingExportError'));
    const raw = Uint8Array.from(atob(payload.previewDataUri.split(',')[1]), c => c.charCodeAt(0));
    const logicalData = typeof payload.logicalJson === 'string' ? JSON.parse(payload.logicalJson) : payload.logicalJson;
    const visualData = typeof payload.visualJson === 'string' ? JSON.parse(payload.visualJson) : payload.visualJson ?? {};
    const bytes = injectPngMetadata(raw, YADA_METADATA_KEYWORD, {logicalData, visualData});
    const summary = payload.aiSummary || generateDiagramAiSummary(logicalData, visualData, useUiStore.getState().language);
    await saveDrawing('diagram', editingDiagramIdRef.current, new Uint8Array(bytes), summary);
  }

  async function handleSaveSketch(payload: ExcalidrawSavePayload) {
    await saveDrawing('sketch', editingSketchIdRef.current, new Uint8Array(await payload.pngBlob.arrayBuffer()));
  }

  return {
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
  };
}
