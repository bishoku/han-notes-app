import {
  type AiSettings,
  type ChatSession,
  PROVIDER_PRESETS,
} from '@/services/ai/types';

export const STORAGE_KEY_SETTINGS = 'han_ai_settings_v1';
export const STORAGE_KEY_SESSIONS = 'han_ai_sessions_v2';
export const STORAGE_KEY_ACTIVE_NOTE_MAP = 'han_ai_active_sessions_by_note_v2';

export const LEGACY_PROMPT = 'Sen HAN not defteri yapay zeka asistanısın. Notları dikkatle analiz et ve doğrudan notlardaki gerçeklere dayanarak zengin ve düzenli Markdown formatında (alt başlıklar, madde işaretleri, kalın vurgular, tablolar) net, profesyonel yanıtlar ver.';

export const DEFAULT_SETTINGS: AiSettings = {
  enabled: false,
  provider: 'openrouter',
  apiKey: '',
  baseUrl: PROVIDER_PRESETS.openrouter.defaultBaseUrl,
  model: PROVIDER_PRESETS.openrouter.defaultModel,
  temperature: 0.7,
  maxTokens: 2048,
  systemPrompt: '',
  indexingMode: 'balanced',
  semanticEnabled: false,
  includeRelatedNotes: false,
  embeddingModel: 'Xenova/all-MiniLM-L6-v2',
};

export interface AiState {
  workspaceId: string | null;
  epoch: number;
  chatError?: boolean;
  chatDb?: string;
  suspendChats: () => void;
  bindChats: (id: string) => Promise<void>;
  setMode: (mode: import('@/services/ai/types').ContextMode) => void;
  importChat: (chat: ChatSession) => void;
  credentialError?: boolean;
  settings: AiSettings;
  sessions: ChatSession[];
  currentSessionId: string | null;
  activeSessionIdByNote: Record<string, string>;

  isChatDrawerOpen: boolean;
  isStreaming: boolean;
  isIndexing: boolean;
  indexingProgress: { current: number; total: number };
  vectorStats: { totalChunks: number; totalNotes: number };
  installingModel: string | null;
  failedModel: string | null;
  modelDownloadProgress: { progress: number; file?: string } | null;
  abortController: AbortController | null;

  // Actions
  initAiStore: (homeOnly?:boolean) => Promise<void>;
  deferredIndex?:boolean;
  updateSettings: (partial: Partial<AiSettings>,deferIndexing?:boolean) => Promise<void>;
  toggleAiEnabled: (enabled: boolean) => Promise<void>;
  setChatDrawerOpen: (open: boolean) => void;

  // Session & Note Scope Actions
  createSession: (noteId?: string | null, title?: string) => string;
  switchSession: (sessionId: string) => void;
  deleteSession: (sessionId: string) => void;
  renameSession: (sessionId: string, newTitle: string) => void;
  attachNoteToSession: (sessionId: string, noteId: string) => void;
  detachNoteFromSession: (sessionId: string, noteId: string) => void;
  syncActiveNoteSession: (noteId: string | null) => void;

  // Chat Execution
  sendMessage: (text: string) => Promise<void>;
  stopStreaming: () => void;
  clearChat: () => void;
  reindexVault: () => Promise<void>;
  purgeVectors: () => Promise<void>;
  refreshStats: () => Promise<void>;
}
