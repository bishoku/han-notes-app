/**
 * aiStore.ts — Unified Zustand store for AI Assistant, Multi-Session Management,
 * Note-Scoped Chat History, Attached Note Context, and Background Indexing.
 *
 * Decomposed into modular slices under `src/store/ai/`.
 */
import { create } from 'zustand';
import { saveChats } from './ai/chatRepository';
import { type AiState, DEFAULT_SETTINGS } from './ai/types';
import { createSettingsSlice } from './ai/aiSettingsSlice';
import { createSessionSlice } from './ai/aiSessionSlice';
import { createChatSlice } from './ai/aiChatSlice';

export type { AiState };

export const useAiStore = create<AiState>((set, get) => ({
  workspaceId: null,
  epoch: 0,
  settings: DEFAULT_SETTINGS,
  sessions: [],
  currentSessionId: null,
  activeSessionIdByNote: {},

  isChatDrawerOpen: false,
  isStreaming: false,
  isIndexing: false,
  indexingProgress: { current: 0, total: 0 },
  vectorStats: { totalChunks: 0, totalNotes: 0 },
  installingModel: null,
  failedModel: null,
  modelDownloadProgress: null,
  abortController: null,

  ...createSettingsSlice(set, get),
  ...createSessionSlice(set, get),
  ...createChatSlice(set, get),
}));

useAiStore.subscribe((state, previous) => {
  const workspace = state.workspaceId;
  if (!workspace || !state.chatDb || previous.workspaceId !== workspace) return;
  if (state.sessions === previous.sessions && state.activeSessionIdByNote === previous.activeSessionIdByNote)
    return;
  // Stream frames stay in memory until completion or cancellation.
  if (
    state.isStreaming &&
    previous.isStreaming &&
    state.activeSessionIdByNote === previous.activeSessionIdByNote
  )
    return;
  const before = new Map(previous.sessions.map((s) => [s.id, s]));
  const changed = state.sessions.filter((s) => before.get(s.id) !== s);
  for (const s of state.sessions) before.delete(s.id);
  void saveChats(workspace, changed, [...before.keys()], state.activeSessionIdByNote, state.chatDb).catch(
    () => {
      if (state.epoch === useAiStore.getState().epoch) useAiStore.setState({ chatError: true });
    },
  );
});
