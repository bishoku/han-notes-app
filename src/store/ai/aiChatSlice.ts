import { ragService, modeFor } from '@/services/ai/ragService';
import type { Passage } from '@/services/ai/assistantSearch';
import { vectorStore } from '@/services/ai/vectorStore';
import { storage } from '@/services/storage';
import { useNoteStore } from '@/store/noteStore';
import { useEditorDraft } from '@/store/editorDraft';
import type { ChatMessage } from '@/services/ai/types';
import type { AiState } from './types';

export const createChatSlice = (
  set: (partial: Partial<AiState> | ((state: AiState) => Partial<AiState>)) => void,
  get: () => AiState,
) => ({
  sendMessage: async (text: string) => {
    const { settings, sessions, currentSessionId, workspaceId, epoch, isStreaming } = get();
    const target = sessions.find((s) => s.id === currentSessionId);
    const note = useNoteStore.getState();
    if (
      !text.trim() ||
      !settings.enabled ||
      isStreaming ||
      !workspaceId ||
      !target ||
      target.workspaceId !== workspaceId ||
      target.noteId !== note.currentNoteId ||
      workspaceId !== vectorStore.getActiveWorkspaceId()
    )
      return;

    const controller = new AbortController();
    const { signal } = controller;
    const mode = modeFor(settings, target.mode);
    const ids = mode === 'none' ? [] : target.attachedNoteIds;
    // Never copy endpoint credentials or signed URLs into the conversation log.
    const base = settings.baseUrl;
    const privateEndpoint = /[?#@]/.test(base);
    const scope = JSON.stringify([
      settings.provider,
      privateEndpoint ? crypto.randomUUID() : base,
      settings.model,
      mode,
      ids,
    ]);
    const pending = useEditorDraft.getState().pending;
    const current = note.notes.find((n) => n.id === target.noteId);
    const active =
      mode !== 'none' && current
        ? {
            id: current.id,
            title: current.title,
            content: pending?.id === current.id ? pending.text : note.currentNoteContent,
          }
        : undefined;
    const check = () => {
      const state = get();
      const session = state.sessions.find((s) => s.id === target.id);
      if (
        state.epoch !== epoch ||
        state.workspaceId !== workspaceId ||
        state.settings !== settings ||
        state.abortController !== controller ||
        state.currentSessionId !== target.id ||
        !session ||
        session.attachedNoteIds !== target.attachedNoteIds ||
        target.noteId !== useNoteStore.getState().currentNoteId ||
        workspaceId !== vectorStore.getActiveWorkspaceId()
      )
        controller.abort();
      signal.throwIfAborted();
    };
    const now = Date.now();
    const user: ChatMessage = {
      id: 'u_' + crypto.randomUUID(),
      sessionId: target.id,
      role: 'user',
      content: text.trim(),
      timestamp: now,
      scope,
    };
    const answer: ChatMessage = { ...user, id: 'a_' + crypto.randomUUID(), role: 'assistant', content: '' };
    const messages = [...target.messages, user, answer];
    const update = (patch: Partial<ChatMessage>, done = false) => {
      if (get().abortController !== controller) return;
      set((state) => ({
        sessions: state.sessions.map((s) =>
          s.id !== target.id
            ? s
            : { ...s, messages: s.messages.map((m) => (m.id === answer.id ? { ...m, ...patch } : m)) },
        ),
        ...(done ? { isStreaming: false, abortController: null } : {}),
      }));
    };
    set({
      sessions: sessions.map((s) =>
        s !== target
          ? s
          : {
              ...s,
              messages,
              updatedAt: now,
              title:
                !s.messages.length && /Yeni Sohbet|New Conversation/.test(s.title)
                  ? user.content.slice(0, 40)
                  : s.title,
            },
      ),
      isStreaming: true,
      abortController: controller,
    });
    let frame: number | undefined;
    let buffer = '';
    try {
      const history: ChatMessage[] = [];
      for (const message of target.messages.slice(-10).reverse()) {
        if (message.scope !== scope) break;
        if (message.error || !message.content) break;
        history.unshift(message);
      }
      const extra: Passage[] = [];
      for (const id of ids.slice(0, 12)) {
        check();
        const item = note.notes.find((n) => n.id === id);
        if (!item || id === current?.id) continue;
        const content = await storage.readNote(id).catch(() => undefined);
        check();
        if (content?.trim()) extra.push({ id, title: item.title, content });
      }
      const result = await ragService.query(
        user.content,
        settings,
        history,
        active,
        extra,
        (chunk) => {
          if (signal.aborted) return;
          buffer += chunk;
          frame ??= requestAnimationFrame(() => {
            frame = undefined;
            if (!signal.aborted) update({ content: buffer });
          });
        },
        undefined,
        signal,
        { mode, check, missing: ids.length - extra.length },
      );
      check();
      update(
        {
          content: result.response || buffer,
          citations: result.citations,
          notice: result.notice,
          inputTokens: result.inputTokens,
        },
        true,
      );
    } catch (error) {
      update({ error: true, content: signal.aborted ? buffer : String(error) }, true);
    } finally {
      if (frame !== undefined) cancelAnimationFrame(frame);
    }
  },

  stopStreaming: () => {
    if (!get().abortController) return;
    get().abortController?.abort();
    set((state) => ({
      abortController: null,
      isStreaming: false,
      sessions: state.sessions.map((s) =>
        s.id !== state.currentSessionId
          ? s
          : {
              ...s,
              messages: s.messages.map((m, i) => (i === s.messages.length - 1 ? { ...m, error: true } : m)),
            },
      ),
    }));
  },

  clearChat: () => {
    get().stopStreaming();
    set((state) => ({
      sessions: state.sessions.map((s) =>
        s.id === state.currentSessionId ? { ...s, messages: [], updatedAt: Date.now() } : s,
      ),
    }));
  },
});
