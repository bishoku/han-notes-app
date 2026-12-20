import { activity, observeIndex, optional, patch, visit } from './cache';
import { cachedEntries, remember } from './sources';
import { parseEntry, type IndexEntry } from '@/services/workspace/WorkspaceIndexService';
import { useWorkspaceStore } from '@/store/workspaceStore';
import { useNoteStore } from '@/store/noteStore';
import { useAiStore } from '@/store/aiStore';
import { getActiveStorageProvider, TauriStorage } from '@/services/storage';

export function viewed(id: string) {
  const { activeWorkspaceId: ws, isSwitching } = useWorkspaceStore.getState();
  if (!ws || isSwitching) return;
  visit(ws, { id, title: id.split('/').at(-1)!, time: Date.now() });
}
export function saved(id: string, text: string, previous: string) {
  const ws = useWorkspaceStore.getState().activeWorkspaceId;
  if (!ws || useWorkspaceStore.getState().isSwitching) return;
  const title = id.split('/').at(-1)!;
  visit(ws, { id, title, time: Date.now() }, true);
  const notes = cachedEntries(ws);
  if (!notes) return;
  const row = { id, path: id + '.md', title, tags: [], updatedAt: Date.now(), deleted: false };
  // Never mutate the workspace index or the objects consumed by search.
  try {
    const before = parseEntry({ ...row, content: previous });
    const after = parseEntry({ ...row, content: text });
    const diff = (after.decisions?.length ?? 0) - (before.decisions?.length ?? 0);
    if (diff > 0) activity(ws, 'decided', diff);
    const closed = after.tasks?.filter(
      (t) =>
        t.completed &&
        before.tasks?.some(
          (old) => !old.completed && old.line_number === t.line_number && old.content === t.content,
        ),
    ).length;
    if (closed) activity(ws, 'closed', closed);
    const all = notes.map((n) => (n.id === id ? after : n));
    remember(ws, all);
    observeIndex(ws, all);
  } catch {
    /* summary failures cannot change a successful note write */
  }
}

export async function refreshHome() {
  const { activeWorkspaceId: id, isSwitching } = useWorkspaceStore.getState();
  if (!id || isSwitching) return;
  const { vectorStats, settings, workspaceId } = useAiStore.getState();
  if (workspaceId === id)
    optional(
      patch(id, {
        model: settings.semanticEnabled && vectorStats.totalChunks ? settings.embeddingModel : undefined,
      }),
    );
  if (getActiveStorageProvider() instanceof TauriStorage) {
    const store = getActiveStorageProvider();
    const [tasks, decisions] = await Promise.all([store.getGlobalTasks(), store.getGlobalDecisions()]);
    if (id !== useWorkspaceStore.getState().activeWorkspaceId) return;
    const entries: IndexEntry[] = useNoteStore.getState().notes.map((n) => ({
      ...n,
      hash: '',
      size: 0,
      stamp: Date.parse(n.updated_at ?? '') || 0,
      tasks: [],
      decisions: [],
    }));
    const byId = new Map(entries.map((e) => [e.id, e]));
    tasks.forEach((t) => byId.get(t.note_id)?.tasks?.push(t));
    decisions.forEach((d) => byId.get(d.note_id)?.decisions?.push(d));
    remember(id, entries);
    observeIndex(id, entries);
  }
}

let autoNote: string | undefined;
export function markAuto(id?: string) {
  autoNote = id;
}
export function consumeAuto(id: string) {
  const auto = autoNote === id;
  autoNote = undefined;
  return auto;
}
export function created(id: string) {
  const ws = useWorkspaceStore.getState().activeWorkspaceId;
  if (!ws) return;
  activity(ws, 'created');
  visit(ws, { id, title: id.split('/').at(-1)!, time: Date.now() }, true);
}
