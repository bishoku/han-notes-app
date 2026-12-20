import { aiScope, credential, legacyKey, saveCredential } from '@/services/backup/credentials';
import { indexingCoordinator } from '@/services/ai/indexingCoordinator';
import { searchModel } from '@/services/ai/searchModels';
import { prepareModel } from '@/services/ai/embeddingService';
import { vectorStore } from '@/services/ai/vectorStore';
import { useNoteStore } from '@/store/noteStore';
import type { AiSettings, ChatSession } from '@/services/ai/types';
import {
  type AiState,
  DEFAULT_SETTINGS,
  STORAGE_KEY_SETTINGS,
  STORAGE_KEY_SESSIONS,
  STORAGE_KEY_ACTIVE_NOTE_MAP,
  persistSessions,
} from './types';

export const createSettingsSlice = (
  set: (partial: Partial<AiState> | ((state: AiState) => Partial<AiState>)) => void,
  get: () => AiState
) => ({
  initAiStore: async () => {
    // 1. Load Settings
    try {
      const raw = localStorage.getItem(STORAGE_KEY_SETTINGS);
      if (raw) {
        const parsed = JSON.parse(raw);
        const { encryptedKey, ...values } = parsed;
        const settings = { ...DEFAULT_SETTINGS, ...values, apiKey: '' };
        const scope = aiScope(settings);
        try {
          settings.apiKey = await credential(scope);
          if (encryptedKey && !settings.apiKey) {
            settings.apiKey = await legacyKey(encryptedKey);
            await saveCredential(scope, settings.apiKey);
          }
          if (encryptedKey && localStorage.getItem(STORAGE_KEY_SETTINGS) === raw)
            localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify({ ...settings, apiKey: undefined }));
        } catch {
          // Preserve an unreadable legacy ciphertext for recovery. Never send it as a key.
          if (encryptedKey) localStorage.setItem(STORAGE_KEY_SETTINGS + '_recovery', raw);
          set({ credentialError: true });
        }
        set({ settings });
      }
    } catch (e) {
      console.warn('Failed to load AI settings:', e);
    }

    // 2. Load Sessions & Active Note Mapping
    let loadedSessions: ChatSession[] = [];
    let loadedActiveMap: Record<string, string> = {};
    try {
      const rawSessions = localStorage.getItem(STORAGE_KEY_SESSIONS);
      if (rawSessions) {
        loadedSessions = JSON.parse(rawSessions);
      }
      const rawActiveMap = localStorage.getItem(STORAGE_KEY_ACTIVE_NOTE_MAP);
      if (rawActiveMap) {
        loadedActiveMap = JSON.parse(rawActiveMap);
      }
    } catch (e) {
      console.warn('Failed to load AI sessions:', e);
    }

    // Connect to current active note in noteStore
    const currentNoteId = useNoteStore.getState().currentNoteId;
    const noteKey = currentNoteId || 'global';
    let initialSessionId = loadedActiveMap[noteKey];

    // Find session or create initial one if none exists
    const matchingSession = loadedSessions.find((s) => s.id === initialSessionId);
    if (!matchingSession) {
      const noteTitle = currentNoteId
        ? useNoteStore.getState().notes.find((n) => n.id === currentNoteId)?.title || currentNoteId
        : 'Genel Sohbet';
      const newSessionId = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const newSession: ChatSession = {
        id: newSessionId,
        noteId: currentNoteId,
        title: `${noteTitle} - Yeni Sohbet`,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        attachedNoteIds: [],
        messages: [],
      };
      loadedSessions = [newSession, ...loadedSessions];
      loadedActiveMap[noteKey] = newSessionId;
      initialSessionId = newSessionId;
      persistSessions(loadedSessions, loadedActiveMap);
    }

    set({
      sessions: loadedSessions,
      currentSessionId: initialSessionId,
      activeSessionIdByNote: loadedActiveMap,
    });

    // 3. Connect progress callbacks
    indexingCoordinator.setProgressCallback((status) => {
      set({
        isIndexing: status.isIndexing,
        indexingProgress: { current: status.current, total: status.total },
      });
      if (!status.isIndexing) {
        get().refreshStats();
      }
    });

    const settings = get().settings;
    indexingCoordinator.setMode(settings.indexingMode);
    indexingCoordinator.configure(settings.semanticEnabled ? settings.embeddingModel : '');
    if (settings.semanticEnabled) void indexingCoordinator.startVaultIndexing(useNoteStore.getState().notes);
    await get().refreshStats();
  },

  updateSettings: async (partial: Partial<AiSettings>) => {
    if (partial.semanticEnabled !== undefined || partial.embeddingModel !== undefined) {
      if (get().installingModel) return;
      const next = { ...get().settings, ...partial };
      const model = searchModel(next.embeddingModel);
      if (!model) throw new Error('Unknown model');
      set({ failedModel: null });
      if (next.semanticEnabled) {
        set({ installingModel: model.id });
        try {
          await prepareModel(model.id, model.width, (progress, file) => {
            if (get().installingModel === model.id) set({ modelDownloadProgress: { progress, file } });
          });
        } catch {
          set({ failedModel: model.id });
          return;
        } finally {
          set({ installingModel: null, modelDownloadProgress: null });
        }
      }
      indexingCoordinator.configure(next.semanticEnabled ? model.id : '');
      if (next.semanticEnabled) void indexingCoordinator.startVaultIndexing(useNoteStore.getState().notes);
    }
    // Chat settings may have changed while the model downloaded.
    const updated = { ...get().settings, ...partial };
    if (partial.indexingMode) indexingCoordinator.setMode(partial.indexingMode);
    const scope = aiScope(updated);
    const changed = scope !== aiScope(get().settings);
    if (changed) updated.apiKey = '';
    set({ settings: updated });
    try {
      localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify({ ...updated, apiKey: undefined }));
      if (changed) {
        const secret = await credential(scope);
        if (aiScope(get().settings) === scope && !get().settings.apiKey)
          set({ settings: { ...get().settings, apiKey: secret }, credentialError: false });
      } else if (partial.apiKey !== undefined) {
        await saveCredential(scope, updated.apiKey);
        set({ credentialError: false });
      }
    } catch { set({ credentialError: true }); }
  },

  toggleAiEnabled: async (enabled: boolean) => {
    await get().updateSettings({ enabled });
  },

  setChatDrawerOpen: (open: boolean) => {
    set({ isChatDrawerOpen: open });
  },

  reindexVault: async () => {
    const notes = useNoteStore.getState().notes;
    if (!get().settings.semanticEnabled) return;
    if (notes.length > 0) {
      indexingCoordinator.startVaultIndexing(notes);
    }
    await get().refreshStats();
  },

  purgeVectors: async () => {
    await indexingCoordinator.purgeAll();
    await get().refreshStats();
  },

  refreshStats: async () => {
    try {
      const workspace = vectorStore.getActiveWorkspaceId();
      const stats = await vectorStore.getStats();
      if (workspace !== vectorStore.getActiveWorkspaceId()) return;
      set({ vectorStats: stats });
    } catch (e) {
      console.warn('[AI] refreshStats failed, resetting stats:', e);
      set({ vectorStats: { totalChunks: 0, totalNotes: 0 } });
    }
  },
});
