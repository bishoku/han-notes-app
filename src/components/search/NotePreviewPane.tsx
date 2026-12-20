import { storage } from '@/services/storage';
import { fold, matchRanges } from '@/services/search/highlight';
/**
 * NotePreviewPane.tsx — High-performance, memoized Markdown Note Previewer for Search.
 * Follows the active draft or the current workspace graph snapshot.
 */
import React, { useEffect, useMemo, useRef, memo } from 'react';
import { useTranslation } from 'react-i18next';
import { marked, Renderer } from 'marked';
import { FileText, ArrowRight, Loader2 } from 'lucide-react';
import { useGraphStore } from '@/store/graphStore';
import { sanitizeHtml, escapeHtml } from '@/utils/sanitize';
import { useEditorDraft } from '@/store/editorDraft';
import { useNoteStore } from '@/store/noteStore';

interface NotePreviewPaneProps {
  noteId: string | null;
  title?: string;
  path?: string;
  targetHeading?: string;
  targetSnippet?: string;
  matchedKeywords?: string[];
  lineNumber?: number;
  semantic?: boolean;
  onOpenNote?: (noteId: string) => void;
}

const customPreviewRenderer = new Renderer();
customPreviewRenderer.table = function (token: any) {
  let headerHtml = '';
  let bodyHtml = '';

  if (typeof token === 'object' && token.header && token.rows) {
    headerHtml = `<thead><tr>${token.header
      .map(
        (cell: any) =>
          `<th class="px-3 py-2 text-left text-[11px] font-bold text-gray-900 dark:text-gray-100 bg-black/5 dark:bg-white/5 border-b border-gray-200 dark:border-zinc-700 whitespace-nowrap">${escapeHtml(cell.text || '')}</th>`
      )
      .join('')}</tr></thead>`;

    bodyHtml = `<tbody>${token.rows
      .map(
        (row: any) =>
          `<tr class="border-b border-gray-100 dark:border-zinc-800/60 hover:bg-black/5 dark:hover:bg-white/5 transition-colors">${row
            .map(
              (cell: any) =>
                `<td class="px-3 py-2 text-left text-[11px] text-gray-800 dark:text-gray-200 whitespace-normal min-w-[90px] max-w-[200px] break-words">${escapeHtml(cell.text || '')}</td>`
            )
            .join('')}</tr>`
      )
      .join('')}</tbody>`;
  }

  const tableInner = headerHtml ? `${headerHtml}${bodyHtml}` : '';
  return `<div class="my-2.5 max-w-full overflow-x-auto rounded-xl border border-gray-200 dark:border-zinc-700/80 bg-white/60 dark:bg-zinc-900/60 shadow-2xs"><table class="w-full text-xs text-left border-collapse min-w-full">${tableInner}</table></div>`;
};

function plain(text: string) {
  return fold(text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'))
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export const NotePreviewPane: React.FC<NotePreviewPaneProps> = memo(({
  noteId,
  title,
  path,
  targetHeading,
  targetSnippet,
  matchedKeywords,
  semantic,
  lineNumber,
  onOpenNote,
}) => {
  const { t } = useTranslation();
  const contentContainerRef = useRef<HTMLDivElement>(null);

  const draft = useEditorDraft(s => s.pending?.id === noteId ? s.pending.text : undefined);
  const active = useNoteStore(s => s.currentNoteId === noteId ? s.currentNoteContent : undefined);
  const cached = useGraphStore(s => noteId ? s.noteContentsCache.get(noteId) : undefined);
  const isLoading = useGraphStore(s => s.isLoading) && cached === undefined && active === undefined;
  const notes = useNoteStore(s => s.notes);
  const [preview, setPreview] = React.useState<{ noteId: string; text: string; notes: typeof notes }>();
  const current = draft ?? active ?? cached;
  useEffect(() => {
    if (!noteId || current !== undefined) return;
    let valid = true;
    storage.readNote(noteId).then(text => {
      if (valid) setPreview({ noteId, text, notes });
    }).catch(() => { if (valid) setPreview(undefined); });
    return () => { valid = false; };
  }, [noteId, current, notes]);
  const content = current ?? (preview?.notes === notes && preview.noteId === noteId ? preview.text : '') ?? '';

  const html = useMemo(() => {
    if (!content) return '';
    try {
      const parsed = sanitizeHtml(
        marked.parse(content, {
          renderer: customPreviewRenderer,
          gfm: true,
          breaks: true,
        }) as string
      );

      return parsed;
    } catch {
      return escapeHtml(content);
    }
  }, [content]);

  // Preserve decorated nodes when late semantic results rerender the parent.
  const renderedNote = useMemo(() => (
    <div
      dangerouslySetInnerHTML={{ __html: html }}
      className="prose prose-xs dark:prose-invert max-w-none
        prose-headings:font-bold prose-headings:text-gray-900 dark:prose-headings:text-gray-100 prose-headings:my-2
        prose-h1:text-sm prose-h2:text-xs prose-h3:text-xs
        prose-p:my-1.5 prose-p:leading-relaxed
        prose-ul:my-1.5 prose-ul:pl-4 prose-ul:list-disc
        prose-ol:my-1.5 prose-ol:pl-4 prose-ol:list-decimal
        prose-li:my-0.5
        prose-blockquote:border-l-2 prose-blockquote:border-mac-accent/60 prose-blockquote:pl-3 prose-blockquote:my-2 prose-blockquote:italic prose-blockquote:text-gray-600 dark:prose-blockquote:text-gray-300
        prose-strong:font-bold prose-strong:text-gray-900 dark:prose-strong:text-gray-100
        prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded-md prose-code:bg-black/5 dark:prose-code:bg-white/10 prose-code:font-mono prose-code:text-[11px] prose-code:before:content-none prose-code:after:content-none
        prose-pre:p-3 prose-pre:rounded-xl prose-pre:bg-zinc-900 dark:prose-pre:bg-black/80 prose-pre:text-zinc-100 prose-pre:font-mono prose-pre:text-[11px] prose-pre:my-2 prose-pre:max-w-full prose-pre:overflow-x-auto"
    />
  ), [html]);

  // Decorate only rendered text nodes. Never rewrite Markdown, links or attributes.
  useEffect(() => {
    const root = contentContainerRef.current;
    if (!root || !html || isLoading || (!semantic && !matchedKeywords?.length)) return;
    const terms = matchedKeywords ?? [];
    const sample = plain(targetSnippet || '');
    const source = lineNumber === undefined ? '' : plain(content.split('\n')[lineNumber] || '');
    const heading = plain(targetHeading?.split(' / ').pop() || '');
    const blocks = root.querySelectorAll<HTMLElement>('p,li,pre,h1,h2,h3,h4,h5,h6,td,th');
    let target: HTMLElement | undefined;
    let best = 0;
    for (const block of blocks) {
      const text = block.textContent || '';
      const value = plain(text);
      if (!value) continue;
      const hit = terms.length && matchRanges(text, terms).length;
      let score = hit ? 1 : 0;
      if (heading && value === heading) score += 2;
      if (source && value === source) score += 10;
      if (sample && value.includes(sample)) score += 8;
      else if (value.length >= 12 && sample.includes(value)) score += 5;
      else if (sample.length >= 24 && value.includes(sample.slice(0, 24))) score += 4;
      if (score > best) { best = score; target = block; }
    }
    if (!target) return;
    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    const marks: HTMLElement[] = [];
    if (!semantic) for (const node of nodes) {
      for (const { from, to } of matchRanges(node.data, terms).reverse()) {
        const range = document.createRange();
        range.setStart(node, from);
        range.setEnd(node, to);
        const mark = document.createElement('mark');
        mark.className = 'han-match';
        range.surroundContents(mark);
        marks.push(mark);
      }
    }
    const style = semantic ? 'han-passage' : 'han-match';
    if (!marks.length) target.classList.add(style);
    const focus = target.querySelector('mark.han-match') ?? target;
    const frame = requestAnimationFrame(() => {
      const rect = focus.getBoundingClientRect();
      root.scrollTop += rect.top - root.getBoundingClientRect().top - (root.clientHeight - Math.min(rect.height, root.clientHeight)) / 2;
    });
    return () => {
      cancelAnimationFrame(frame);
      target.classList.remove(style);
      for (const mark of marks) mark.replaceWith(...mark.childNodes);
      target.normalize();
    };
  }, [noteId, content, lineNumber, semantic, targetHeading, targetSnippet, matchedKeywords, html, isLoading]);

  if (!noteId) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-center p-8 text-gray-400">
        <FileText size={24} className="mb-2 opacity-50" />
        <p className="text-xs">{t('searchPreviewPrompt')}</p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden select-text">
      {/* Header */}
      <div className="flex items-center justify-between pb-3 border-b border-mac-borderLight dark:border-mac-borderDark shrink-0">
        <div className="flex flex-col min-w-0 pr-2">
          <h3 className="font-bold text-sm text-gray-900 dark:text-gray-100 truncate">
            {title || noteId.split('/').pop() || noteId}
          </h3>
          <span className="text-[10px] text-gray-400 font-mono truncate">
            {path || noteId}
          </span>
        </div>

        {onOpenNote && (
          <button
            onClick={() => onOpenNote(noteId)}
            className="px-3 py-1.5 rounded-xl bg-mac-accent hover:opacity-90 active:scale-95 text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs transition-all cursor-pointer shrink-0"
          >
            <span>{t('searchHintOpen')}</span>
            <ArrowRight size={13} />
          </button>
        )}
      </div>

      {/* Content */}
      <div ref={contentContainerRef} className="flex-1 overflow-y-auto pt-3 pr-1 scroll-smooth">
        {isLoading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-gray-400">
            <Loader2 size={14} className="animate-spin text-mac-accent" />
            <span className="text-xs">{t('loading')}</span>
          </div>
        ) : (
          renderedNote
        )}
      </div>
    </div>
  );
});

NotePreviewPane.displayName = 'NotePreviewPane';
