import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useNoteStore } from '@/store/noteStore';
import type { FileNode, NoteInfo } from '@/store/noteStore';
import { useUiStore } from '@/store/uiStore';
import {
  Folder, FolderOpen, FileText, ChevronRight, ChevronDown,
  Plus, Trash2, Edit3, MoreVertical, FolderInput,
  Lightbulb, ListChecks, BookOpen, BookMarked, Scale, ClipboardList,
} from 'lucide-react';
import { eventBus } from '@/lib/eventBus';
import { cn } from '@/lib/utils';
import { normalizeNoteId } from '@/utils/pathUtils';
import { ConfirmModal } from '@/components/ui/ConfirmModal';

/** Returns the appropriate lucide icon component for a given OKF note type */
function getNoteTypeIcon(noteType: string | undefined) {
  switch (noteType) {
    case 'concept':      return Lightbulb;
    case 'procedure':    return ListChecks;
    case 'guide':        return BookOpen;
    case 'reference':    return BookMarked;
    case 'decision-log': return Scale;
    case 'task-log':     return ClipboardList;
    default:             return FileText;
  }
}

interface FileTreeNodeProps {
  node: FileNode;
  level?: number;
  openInputDialog?: (dialog: {
    title: string;
    placeholder: string;
    defaultValue?: string;
    onConfirm: (val: string) => void;
  }) => void;
}

export const FileTreeNode: React.FC<FileTreeNodeProps> = React.memo(({ node, level = 0, openInputDialog }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);

  const longPressTimerRef = useRef<NodeJS.Timeout | null>(null);
  const touchStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const isLongPressTriggeredRef = useRef(false);

  const selectNote = useNoteStore(state => state.selectNote);
  const setActiveFolder = useNoteStore(state => state.setActiveFolder);
  const createNote = useNoteStore(state => state.createNote);
  const createFolder = useNoteStore(state => state.createFolder);
  const moveNode = useNoteStore(state => state.moveNode);
  const deleteNode = useNoteStore(state => state.deleteNode);
  const renameNode = useNoteStore(state => state.renameNode);
  const setViewMode = useUiStore(state => state.setViewMode);

  const cleanRelPath = node.relative_path.replace(/\.md$/, '');
  const cleanName = node.name.replace(/\.md$/, '');

  // Boolean selectors prevent O(N) re-renders across all tree nodes when switching notes
  const isSelected = useNoteStore(
    useCallback(
      (state) =>
        !node.is_dir &&
        (state.currentNoteId === cleanRelPath ||
          state.currentNoteId === node.relative_path ||
          state.currentNoteId === cleanName),
      [node.is_dir, cleanRelPath, node.relative_path, cleanName]
    )
  );
  const isFolderActive = useNoteStore(
    useCallback(
      (state) => node.is_dir && state.activeFolderPath === node.relative_path,
      [node.is_dir, node.relative_path]
    )
  );

  const normalizedRelPath = normalizeNoteId(node.relative_path);
  const noteType = useNoteStore(s =>
    node.is_dir ? undefined : noteTypes(s.notes).get(normalizedRelPath)
  );

  const NoteIcon = getNoteTypeIcon(noteType);
  useEffect(() => {
    return () => {
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  const clampContextMenu = (clientX: number, clientY: number) => {
    const menuWidth = 180;
    const menuHeight = node.is_dir ? 165 : 95;
    const safeX = Math.min(Math.max(10, clientX), (window.innerWidth || 360) - menuWidth - 10);
    const safeY = Math.min(Math.max(10, clientY), (window.innerHeight || 600) - menuHeight - 10);
    return { x: safeX, y: safeY };
  };

  // --- Drag & Drop Handlers ---
  const handleDragStart = (e: React.DragEvent) => {
    e.stopPropagation();
    e.dataTransfer.setData('text/plain', node.relative_path);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (node.is_dir) {
      e.preventDefault();
      e.stopPropagation();
      setIsDragOver(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (node.is_dir) {
      e.stopPropagation();
      setIsDragOver(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    if (node.is_dir) {
      e.preventDefault();
      e.stopPropagation();
      setIsDragOver(false);

      const srcRelPath = e.dataTransfer.getData('text/plain');
      if (srcRelPath && srcRelPath !== node.relative_path) {
        const srcParent = srcRelPath.includes('/') ? srcRelPath.split('/').slice(0, -1).join('/') : '';
        if (srcParent !== node.relative_path) {
          await moveNode(srcRelPath, node.relative_path);
        }
      }
    }
  };

  // --- Touch Long Press Handlers ---
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    touchStartPosRef.current = { x: touch.clientX, y: touch.clientY };
    isLongPressTriggeredRef.current = false;

    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
    }

    longPressTimerRef.current = setTimeout(() => {
      isLongPressTriggeredRef.current = true;
      if (node.is_dir) {
        setActiveFolder(node.relative_path);
      }
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(40);
        } catch {}
      }
      setContextMenu(clampContextMenu(touch.clientX, touch.clientY));
    }, 500);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!touchStartPosRef.current || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = Math.abs(touch.clientX - touchStartPosRef.current.x);
    const dy = Math.abs(touch.clientY - touchStartPosRef.current.y);
    if (dx > 10 || dy > 10) {
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    }
  };

  const handleTouchEnd = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    touchStartPosRef.current = null;
  };

  // --- Context Menu Handlers ---
  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (node.is_dir) {
      setActiveFolder(node.relative_path);
    }
    setContextMenu(clampContextMenu(e.clientX, e.clientY));
  };

  const closeContextMenu = () => setContextMenu(null);

  const handleCreateSubNote = () => {
    closeContextMenu();
    if (openInputDialog) {
      openInputDialog({
        title: `${t('newNote')} ("${node.name}")`,
        placeholder: t('enterNoteTitle'),
        onConfirm: async (title) => {
          const newId = await createNote(title, node.is_dir ? node.relative_path : '');
          if (!newId) throw new Error('Create failed');
          setViewMode('notes');
          navigate(`/notes/${encodeURIComponent(newId)}`);
        }
      });
    }
  };

  const handleCreateSubFolder = () => {
    closeContextMenu();
    if (openInputDialog) {
      openInputDialog({
        title: `${t('newFolder')} ("${node.name}")`,
        placeholder: t('enterFolderName'),
        onConfirm: async (folderName) => {
          await createFolder(folderName, node.is_dir ? node.relative_path : '');
        }
      });
    }
  };

  const handleRename = () => {
    closeContextMenu();
    if (openInputDialog) {
      openInputDialog({
        title: t('rename'),
        placeholder: t('newTitle'),
        defaultValue: node.name,
        onConfirm: async (newName) => {
          if (newName !== node.name) {
            await renameNode(node.relative_path, newName);
          }
        }
      });
    }
  };

  const handleDelete = () => {
    closeContextMenu();
    setIsDeleteConfirmOpen(true);
  };

  const handleConfirmDelete = async () => {
    await deleteNode(node.relative_path);
  };

  const handleMove = () => {
    closeContextMenu();
    eventBus.emit('file-tree:open-move-modal', {
      path: node.relative_path,
      name: node.name,
      isDir: node.is_dir,
    });
  };

  const activateNode = () => {
    if (node.is_dir) {
      setIsOpen(!isOpen);
      setActiveFolder(node.relative_path);
    } else {
      selectNote(cleanRelPath);
      setViewMode('notes');
      navigate(`/notes/${encodeURIComponent(cleanRelPath)}`);
      if (typeof window !== 'undefined' && window.innerWidth < 768) {
        useUiStore.getState().setSidebarOpen(false);
      }
    }
  };

  return (
    <div className="relative">
      <div
        role="treeitem"
        tabIndex={0}
        aria-expanded={node.is_dir ? isOpen : undefined}
        aria-selected={isSelected}
        draggable
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onContextMenu={handleContextMenu}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            activateNode();
          } else if (node.is_dir && e.key === 'ArrowRight' && !isOpen) {
            e.preventDefault();
            setIsOpen(true);
          } else if (node.is_dir && e.key === 'ArrowLeft' && isOpen) {
            e.preventDefault();
            setIsOpen(false);
          }
        }}
        onClick={(e) => {
          if (isLongPressTriggeredRef.current) {
            isLongPressTriggeredRef.current = false;
            e.preventDefault();
            return;
          }
          activateNode();
        }}
        style={{ paddingLeft: `${level * 12 + 8}px` }}
        className={cn(
          "flex items-center gap-2 py-2 md:py-1.5 px-2.5 md:px-2 rounded-lg md:rounded-md text-xs cursor-pointer select-none transition-colors group min-h-[38px] md:min-h-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mac-accent",
          isSelected && "bg-mac-accent text-white font-medium",
          isFolderActive && !isSelected && "bg-mac-accent/15 text-mac-accent font-semibold",
          !isSelected && !isFolderActive && "hover:bg-black/5 dark:hover:bg-white/5 text-gray-700 dark:text-gray-300",
          isDragOver && "bg-mac-accent/20 border-2 border-dashed border-mac-accent"
        )}
      >
        {node.is_dir ? (
          <>
            <span className="text-gray-400">
              {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </span>
            {isOpen ? <FolderOpen size={14} className="text-mac-accent shrink-0" /> : <Folder size={14} className="text-gray-400 shrink-0" />}
            <span className="truncate font-semibold">{node.name}</span>
          </>
        ) : (
          <>
            <NoteIcon size={14} className={cn("shrink-0", isSelected ? "text-white" : noteType ? "text-blue-400" : "text-gray-400")} />
            <span className="truncate">{node.name}</span>
          </>
        )}

        {/* 3-dots action button: always visible on mobile, hover/focus on desktop */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (node.is_dir) {
              setActiveFolder(node.relative_path);
            }
            const rect = e.currentTarget.getBoundingClientRect();
            setContextMenu(clampContextMenu(rect.left, rect.bottom + 4));
          }}
          className={cn(
            "p-1 rounded-md text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-black/5 dark:hover:bg-white/10 transition-opacity ml-auto shrink-0",
            isSelected ? "text-white/80 hover:text-white hover:bg-white/20" : "",
            "opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100"
          )}
          title={t('moreActions')}
          aria-label={t('moreActions', 'More actions')}
        >
          <MoreVertical size={13} />
        </button>
      </div>

      {/* Context Menu Dropdown */}
      {contextMenu && (
        <>
          <div className="fixed inset-0 z-40" onClick={closeContextMenu} />
          <div
            className="fixed z-50 w-44 bg-white dark:bg-zinc-900 border border-gray-100 dark:border-zinc-800 rounded-lg shadow-xl p-1 text-xs text-gray-700 dark:text-gray-200 animate-in fade-in zoom-in-95"
            style={{ top: contextMenu.y, left: contextMenu.x }}
          >
            {node.is_dir && (
              <>
                <button onClick={handleCreateSubNote} className="w-full flex items-center gap-2 px-2 py-1.5 hover:bg-mac-accent hover:text-white rounded transition-colors text-left cursor-pointer">
                  <Plus size={12} /> {t('newNote')}
                </button>
                <button onClick={handleCreateSubFolder} className="w-full flex items-center gap-2 px-2 py-1.5 hover:bg-mac-accent hover:text-white rounded transition-colors text-left cursor-pointer">
                  <Folder size={12} /> {t('newFolder')}
                </button>
                <div className="my-1 border-t border-gray-100 dark:border-zinc-800" />
              </>
            )}
            <button onClick={handleRename} className="w-full flex items-center gap-2 px-2 py-1.5 hover:bg-mac-accent hover:text-white rounded transition-colors text-left cursor-pointer">
              <Edit3 size={12} /> {t('rename')}
            </button>
            <button onClick={handleMove} className="w-full flex items-center gap-2 px-2 py-1.5 hover:bg-mac-accent hover:text-white rounded transition-colors text-left cursor-pointer">
              <FolderInput size={12} /> {t('move', 'Taşı...')}
            </button>
            <div className="my-1 border-t border-gray-100 dark:border-zinc-800" />
            <button onClick={handleDelete} className="w-full flex items-center gap-2 px-2 py-1.5 hover:bg-red-500 hover:text-white rounded text-red-500 transition-colors text-left cursor-pointer">
              <Trash2 size={12} /> {t('delete')}
            </button>
          </div>
        </>
      )}

      <ConfirmModal
        isOpen={isDeleteConfirmOpen}
        title={t('confirmDeleteTitle', 'Silmeyi Onayla')}
        message={
          node.is_dir
            ? t('confirmDeleteFolderMessage', `"${node.name}" klasörünü ve içindeki tüm notları kalıcı olarak silmek istediğinize emin misiniz?`)
            : t('confirmDeleteNoteMessage', `"${node.name}" notunu kalıcı olarak silmek istediğinize emin misiniz?`)
        }
        confirmLabel={t('delete', 'Sil')}
        cancelLabel={t('cancel', 'Vazgeç')}
        isDestructive={true}
        onConfirm={handleConfirmDelete}
        onClose={() => setIsDeleteConfirmOpen(false)}
      />

      {/* Render Children Recursively */}
      {node.is_dir && isOpen && node.children && (
        <div role="group" className="flex flex-col gap-0.5 mt-0.5">
          <FileTreeRows nodes={node.children} level={level + 1} openInputDialog={openInputDialog} />
        </div>
      )}
    </div>
  );
});

// The store replaces the array on metadata changes. Never mix same-named notes in different folders.
const typeCache = new WeakMap<NoteInfo[], Map<string, string | undefined>>();
function noteTypes(notes: NoteInfo[]) {
  let types = typeCache.get(notes);
  if (!types) {
    types = new Map(notes.map(note => [normalizeNoteId(note.id), note.note_type]));
    typeCache.set(notes, types);
  }
  return types;
}

// Retain already mounted rows, including any expanded folders or open context menus.
const pageSize = 100;
type RowsProps = Omit<FileTreeNodeProps,'node'> & { nodes: FileNode[] };
export function FileTreeRows({ nodes, level, openInputDialog }: RowsProps) {
  const [limit, setLimit] = useState(pageSize);
  const more = useRef<HTMLButtonElement>(null);
  const language = useUiStore(s => s.language);
  useEffect(() => {
    const button = more.current;
    if (!button || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setLimit(n => n + pageSize);
    });
    observer.observe(button);
    return () => observer.disconnect();
  }, [limit, nodes.length]);
  return <>
    {nodes.slice(0, limit).map(node => (
      <FileTreeNode key={node.relative_path} node={node} level={level} openInputDialog={openInputDialog} />
    ))}
    {limit < nodes.length && (
      <button ref={more} className="py-2 text-xs text-mac-accent"
        onClick={() => setLimit(n => n + pageSize)}>
        {language === 'tr' ? 'Daha fazla göster' : 'Show more'} ({nodes.length - limit})
      </button>
    )}
  </>;
}
