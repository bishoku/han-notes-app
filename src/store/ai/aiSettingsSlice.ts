import { optional,patch } from '@/home/cache';
import { aiScope, credential, legacyKey, saveCredential } from '@/services/backup/credentials';
import { indexingCoordinator } from '@/services/ai/indexingCoordinator';
import { searchModel } from '@/services/ai/searchModels';
import { prepareModel } from '@/services/ai/embeddingService';
import { vectorStore } from '@/services/ai/vectorStore';
import { useNoteStore } from '@/store/noteStore';
import type { AiSettings } from '@/services/ai/types';
import {
  type AiState,
  DEFAULT_SETTINGS,
  LEGACY_PROMPT,
  STORAGE_KEY_SETTINGS,
} from './types';

export const createSettingsSlice = (
  set: (partial: Partial<AiState> | ((state: AiState) => Partial<AiState>)) => void,
  get: () => AiState
) => ({
  initAiStore: async (homeOnly=false) => {
    // 1. Load Settings
    try {
      const raw = localStorage.getItem(STORAGE_KEY_SETTINGS);
      if (raw) {
        const parsed = JSON.parse(raw);
        const { encryptedKey, ...values } = parsed;
        const settings = { ...DEFAULT_SETTINGS, ...values, apiKey: '' };
        if (settings.systemPrompt === LEGACY_PROMPT) settings.systemPrompt = '';
        const scope = aiScope(settings);
        try {
          settings.apiKey = await credential(scope);
          if (encryptedKey && !settings.apiKey) {
            settings.apiKey = await legacyKey(encryptedKey);
            if(!homeOnly)await saveCredential(scope, settings.apiKey);
          }
          if (!homeOnly && encryptedKey && localStorage.getItem(STORAGE_KEY_SETTINGS) === raw)
            localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify({ ...settings, apiKey: undefined }));
        } catch {
          // Preserve an unreadable legacy ciphertext for recovery. Never send it as a key.
          if (!homeOnly && encryptedKey) localStorage.setItem(STORAGE_KEY_SETTINGS + '_recovery', raw);
          set({ credentialError: true });
        }
        if(localStorage.getItem(STORAGE_KEY_SETTINGS)===raw)set({ settings });
      }else if(homeOnly)set({settings:DEFAULT_SETTINGS});
    } catch (e) {
      if(homeOnly)set({settings:DEFAULT_SETTINGS});
      console.warn('Failed to load AI settings:', e);
    }

    if(homeOnly)return;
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

  updateSettings: async (partial: Partial<AiSettings>,deferIndexing=false) => {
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
      set({deferredIndex: deferIndexing && next.semanticEnabled});
      if (next.semanticEnabled&&!deferIndexing) void indexingCoordinator.startVaultIndexing(useNoteStore.getState().notes);
    }
    // Chat settings may have changed while the model downloaded.
    const updated = { ...get().settings, ...partial };
    if (partial.indexingMode) indexingCoordinator.setMode(partial.indexingMode);
    const scope = aiScope(updated);
    const changed = scope !== aiScope(get().settings);
    if (changed) updated.apiKey = '';
    get().stopStreaming();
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
      const {settings,workspaceId}=get();
      if(workspace===workspaceId&&settings.semanticEnabled)optional(patch(workspace,{model:stats.totalChunks?settings.embeddingModel:undefined}));
    } catch (e) {
      console.warn('[AI] refreshStats failed, resetting stats:', e);
      set({ vectorStats: { totalChunks: 0, totalNotes: 0 } });
    }
  },
});
