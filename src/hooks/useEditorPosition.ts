import {savePosition,position as getPosition} from '@/home/cache';
import {sourceVersion} from '@/services/ai/chunker';
import {useUiStore} from '@/store/uiStore';
import { useLayoutEffect, useRef } from 'react';
import { matchRanges } from '@/services/search/highlight';
import type { SearchMatchItem } from '@/services/search/hybridSearchService';
import { searchMark, setSearchMark } from '@/editor/searchMark';
import { Decoration, EditorView } from '@codemirror/view';
import type { Text } from '@codemirror/state';
import { useWorkspaceStore } from '@/store/workspaceStore';

function point(doc: Text, pos: number) {
  const line = doc.lineAt(pos);
  return { number: line.number, column: pos - line.from };
}

function headerLines(doc: Text) {
  if (doc.line(1).text !== '---') return 0;
  for (let i = 2; i <= Math.min(100, doc.lines); i++) {
    if (doc.line(i).text === '---') return i;
  }
  return 0;
}

function capture(view: EditorView, viewport: HTMLElement) {
  const { doc, selection: { main } } = view.state;
  const top = viewport.getBoundingClientRect().top - view.documentTop;
  const first = view.lineBlockAtHeight(Math.max(0, top));
  const cursor = view.lineBlockAt(main.head);
  const visible = cursor.top >= top && cursor.bottom <= top + viewport.clientHeight;
  return {
    visible,
    cursorOffset: cursor.top - top,
    header: headerLines(doc),
    anchor: point(doc, main.anchor),
    head: point(doc, main.head),
    first: point(doc, first.from),
    offset: first.top - top,
    atStart: viewport.scrollTop === 0,
  };
}

const positions = new Map<string, ReturnType<typeof capture>&{version:string}>();
let destination: { key: string; line: number; terms: string[]; passage?: string; verify?: (text:string)=>boolean } | undefined;
export function requestSearchLine(item: Pick<SearchMatchItem,'noteId'|'lineNumber'|'matchedKeywords'|'matchType'|'snippet'>, verify?: (text:string)=>boolean) {
  const key = JSON.stringify([useWorkspaceStore.getState().activeWorkspaceId, item.noteId]);
  const target = item.lineNumber === undefined ? undefined : {
    key, verify, line: item.lineNumber, terms: item.matchedKeywords,
    passage: item.matchType === 'semantic' ? item.snippet : undefined,
  };
  destination = target;
  if (!target) return;
  setTimeout(() => { if (destination === target) destination = undefined; }, 5000);
  requestAnimationFrame(() => window.dispatchEvent(new Event('han-search-line')));
}

function jump(key: string, view: EditorView) {
  if (destination?.key !== key) return false;
  const { line, terms, passage, verify } = destination;
  destination = undefined;
  const doc = view.state.doc;
  if (verify && !verify(doc.toString())) return false;
  const row = doc.line(Math.min(doc.lines, line + 1));
  const start = passage ? row.text.indexOf(passage.split('\n')[0]) : -1;
  const ranges = start >= 0 && passage
    ? [{ from: start, to: Math.min(doc.length - row.from, start + passage.length) }]
    : matchRanges(row.text, terms);
  const anchor = row.from + (ranges[0]?.from ?? 0);
  const mark = Decoration.mark({ class: passage ? 'han-passage' : 'han-match' });
  const marks = Decoration.set(ranges.map(r => mark.range(row.from + r.from, row.from + r.to)));
  view.dispatch({ selection: { anchor }, effects: [
    setSearchMark.of(marks), EditorView.scrollIntoView(anchor, { y: 'center' }),
  ] });
  setTimeout(() => {
    if (view.dom.isConnected && view.state.field(searchMark, false) === marks) {
      view.dispatch({ effects: setSearchMark.of(Decoration.none) });
    }
  }, 4000);
  view.focus();
  return true;
}

export function useEditorPosition(noteId: string) {
  const workspace = useWorkspaceStore(s => s.activeWorkspaceId);
  const key = JSON.stringify([workspace, noteId]);
  const viewport = useRef<HTMLDivElement>(null);
  const active = useRef<EditorView | null>(null);

  useLayoutEffect(() => {
    const listener = () => { if (active.current) jump(key, active.current); };
    window.addEventListener('han-search-line', listener);
    return () => window.removeEventListener('han-search-line', listener);
  }, [key]);

  useLayoutEffect(()=>{
    function save(){
      if(!workspace||!active.current||!viewport.current)return;
      const version=sourceVersion(active.current.state.doc.toString());
      const value={...capture(active.current,viewport.current),version};
      positions.delete(key);
      positions.set(key,value);
      if(positions.size>100)positions.delete(positions.keys().next().value!);
      savePosition(workspace,{...value,id:noteId,mode:useUiStore.getState().editorMode});
    }
    const hide=()=>{if(document.hidden)save()};
    document.addEventListener('visibilitychange',hide);
    window.addEventListener('pagehide',save);
    return ()=>{
      document.removeEventListener('visibilitychange',hide);
      window.removeEventListener('pagehide',save);
      save();active.current=null;
    };
  },[key,workspace,noteId]);

  function restore(view: EditorView) {
    active.current = view;
    if (jump(key, view)) return;
    const saved = positions.get(key)??(workspace?getPosition(workspace,noteId):undefined);
    const container = viewport.current;
    if (!saved || !container || saved.version!==sourceVersion(view.state.doc.toString())) return;
    const doc = view.state.doc;
    const shift = headerLines(doc) - saved.header;
    const position = ({ number, column }: ReturnType<typeof point>) => {
      const target = number > saved.header ? number + shift : number;
      const line = doc.line(Math.max(1, Math.min(target, doc.lines)));
      return Math.min(line.to, line.from + column);
    };
    view.dispatch({ selection: { anchor: position(saved.anchor), head: position(saved.head) } });
    // A native focus on a newly mounted contenteditable can otherwise
    // replace CodeMirror's selection with a caret at the first DOM node.
    if (window.matchMedia('(pointer: fine)').matches &&
        !document.activeElement?.matches('input, textarea, [contenteditable=true]')) {
      view.focus();
    }
    if (saved.atStart) return;
    const first = position(saved.visible ? saved.head : saved.first);
    const offset = saved.visible
      ? Math.min(saved.cursorOffset, container.clientHeight - view.defaultLineHeight - 8)
      : saved.offset;
    // The second measurement accounts for virtualized lines becoming visible.
    const measure = (again: boolean) => {
      view.requestMeasure({
        read: v => v.documentTop + v.lineBlockAt(first).top - container.getBoundingClientRect().top - offset,
        write: delta => {
          if (active.current !== view || doc !== view.state.doc) return;
          container.scrollTop += delta;
          if (again) requestAnimationFrame(() => { if (active.current === view) measure(false); });
        },
      });
    };
    measure(true);
  }
  return { viewport, restore };
}
