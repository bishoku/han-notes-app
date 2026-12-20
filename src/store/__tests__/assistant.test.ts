import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { useAiStore } from '../aiStore';
import { ragService } from '@/services/ai/ragService';
import { sourceVersion } from '@/services/ai/chunker';
import { DEFAULT_SETTINGS, STORAGE_KEY_SESSIONS } from '../ai/types';

const f = vi.hoisted(() => ({
  workspace: 'A',
  pending: null as { id: string; text: string } | null,
  notes: {
    currentNoteId: 'Plan',
    currentNoteContent: 'A_BODY',
    notes: ['Plan', 'Extra', 'Atlas', 'Else'].map((id) => ({ id, title: id })),
  },
  read: vi.fn(async (id: string): Promise<string> =>
    id === 'Atlas' ? '# Atlas\n- [D] Confirmed' : 'extra_' + f.workspace,
  ),
  chat: vi.fn(async (_settings: unknown, _messages: { role: string; content: string }[]) => ({
    content: 'reply_' + f.workspace,
  })),
  lexical: vi.fn(async (..._args: unknown[]): Promise<unknown[]> => []),
  vectors: vi.fn(async (): Promise<unknown[]> => []),
  load: vi.fn(async (_id: string) => ({ sessions: [], activeSessionIdByNote: {} })),
}));
vi.mock('../ai/chatRepository', () => ({ loadChats: f.load, saveChats: async () => {} }));
vi.mock('@/store/noteStore', () => ({ useNoteStore: { getState: () => f.notes } }));
vi.mock('@/store/editorDraft', () => ({ useEditorDraft: { getState: () => ({ pending: f.pending }) } }));
vi.mock('@/store/uiStore', () => ({ useUiStore: { getState: () => ({ language: 'en' }) } }));
vi.mock('@/services/storage', () => ({
  storage: {
    readNote: f.read,
    getGlobalTasks: async () => [
      { note_id: 'Atlas', line_number: 1, completed: false },
      { note_id: 'Else', line_number: 1, completed: true },
      { note_id: 'Absent', line_number: 0, completed: false },
    ],
  },
}));
vi.mock('@/services/search/hybridSearchService', () => ({ hybridSearchService: { lexical: f.lexical } }));
vi.mock('@/services/ai/embeddingService', () => ({ embeddingService: { embedQuery: async () => [1] } }));
vi.mock('@/services/ai/vectorStore', () => ({
  vectorStore: { getActiveWorkspaceId: () => f.workspace, searchSimilar: f.vectors },
}));
vi.mock('@/services/ai/indexingCoordinator', () => ({ indexingCoordinator: { modelKey: 'model' } }));
vi.mock('@/services/ai/llmClient', () => ({ llmClient: { streamChat: f.chat } }));

const ai = useAiStore.getState;
const payload = () => JSON.stringify(f.chat.mock.calls.at(-1)?.[1]);
const settings = { ...DEFAULT_SETTINGS, enabled: true, semanticEnabled: true, includeRelatedNotes: true };
beforeEach(async () => {
  vi.clearAllMocks();
  f.workspace = 'A';
  f.notes.currentNoteContent = 'A_BODY';
  f.pending = null;
  useAiStore.setState({ settings: { ...DEFAULT_SETTINGS, enabled: true } });
  await ai().bindChats('A');
});
afterEach(() => vi.unstubAllGlobals());

it('isolates identical paths, history, attachments and late events', async () => {
  ai().attachNoteToSession(ai().currentSessionId!, 'Extra');
  await ai().sendMessage('A_question');
  expect(payload()).toContain('extra_A');
  f.workspace = 'B';
  f.notes.currentNoteContent = 'B_BODY';
  await ai().bindChats('B');
  await ai().sendMessage('B_question');
  expect(payload()).toContain('B_BODY');
  expect(payload()).not.toMatch(/A_question|A_BODY|reply_A|extra_/);
});

it('does not send after a delayed read across A → B → A', async () => {
  const wait = Promise.withResolvers<string>();
  f.read.mockReturnValueOnce(wait.promise);
  ai().attachNoteToSession(ai().currentSessionId!, 'Extra');
  const turn = ai().sendMessage('late');
  await ai().bindChats('B');
  await ai().bindChats('A');
  wait.resolve('stale');
  await turn;
  expect(f.chat).not.toHaveBeenCalled();
  expect(ai().sessions[0].messages).toEqual([]);
});

it('ignores an old provider response after a workspace switch', async () => {
  const wait = Promise.withResolvers<{ content: string }>();
  f.chat.mockReturnValueOnce(wait.promise);
  const turn = ai().sendMessage('late');
  const controller = ai().abortController;
  await ai().bindChats('B');
  expect(controller?.signal.aborted).toBe(true);
  wait.resolve({ content: 'late reply' });
  await turn;
  expect(ai().sessions[0].messages).toEqual([]);
});

it('never overwrites v2 or sends imported messages or old attachment paths', async () => {
  const raw = JSON.stringify([
    { ...ai().sessions[0], attachedNoteIds: ['Extra'], messages: [{ role: 'user', content: 'OLD' }] },
  ]);
  localStorage.setItem(STORAGE_KEY_SESSIONS, raw);
  ai().importChat(JSON.parse(raw)[0]);
  await ai().sendMessage('new');
  expect(payload()).not.toMatch(/OLD|extra_/);
  expect(localStorage.getItem(STORAGE_KEY_SESSIONS)).toBe(raw);
});

it('uses latest draft including empty text and never promotes it to system', async () => {
  f.pending = { id: 'Plan', text: 'DRAFT' };
  await ai().sendMessage('q');
  expect(payload()).toContain('DRAFT');
  expect(f.chat.mock.calls[0][1][0].content).not.toContain('DRAFT');
  f.pending.text = '';
  await ai().sendMessage('next');
  expect(payload()).not.toMatch(/DRAFT|A_BODY/);
});

it('does not forward conversation after a provider or sharing change', async () => {
  await ai().sendMessage('private');
  useAiStore.setState({ settings: { ...ai().settings, baseUrl: 'https://example.org' } });
  await ai().sendMessage('second');
  expect(payload()).not.toMatch(/private/);
  ai().setMode('none');
  await ai().sendMessage('public');
  expect(payload()).not.toMatch(/A_BODY|second|reply_A/);
});

it('limits very long input and isolates data from instructions', async () => {
  const result = await ragService.query('summary', DEFAULT_SETTINGS, [], {
    id: 'secret/path',
    title: 'note',
    content: 'x'.repeat(90000),
  });
  expect(result.inputTokens).toBeLessThan(6144);
  expect(result.notice).toContain('shortened');
  expect(payload()).not.toContain('secret/path');
  expect(f.lexical).not.toHaveBeenCalled();
});

it('requires both permissions, handles structured hits and stale vector versions', async () => {
  await ragService.query('Atlas', { ...settings, includeRelatedNotes: false });
  await ragService.query('Atlas', { ...settings, semanticEnabled: false });
  expect(f.lexical).not.toHaveBeenCalled();
  f.lexical.mockResolvedValueOnce([]).mockResolvedValueOnce([{ noteId: 'Atlas', lineNumber: 1 }]);
  f.vectors.mockResolvedValueOnce([
    { chunk: { noteId: 'Else', lineNumber: 0, sourceHash: 'stale', content: 'stale' } },
  ]);
  const result = await ragService.query('Atlas decisions', settings);
  expect(f.lexical).toHaveBeenCalledWith('Atlas', 'decisions', {});
  expect(result.citations.map((c) => c.noteId)).toEqual(['Atlas']);
  expect(payload()).not.toContain('stale');
});

it('merges lexical and semantic passage hits without duplicates', async () => {
  f.lexical.mockResolvedValueOnce([{ noteId: 'Atlas', lineNumber: 1 }]);
  const content = '# Atlas\n- [D] Confirmed';
  f.vectors.mockResolvedValueOnce([
    { chunk: { noteId: 'Atlas', lineNumber: 0, sourceHash: sourceVersion(content), content } },
  ]);
  const result = await ragService.query('Atlas', settings);
  expect(result.citations).toHaveLength(1);
  expect(result.citations[0].lineNumber).toBe(0);
});

it('bounds tool calls and refuses arbitrary source identifiers', async () => {
  const call = (name: string, args: object) =>
    new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              tool_calls: [
                { id: 'call', type: 'function', function: { name, arguments: JSON.stringify(args) } },
              ],
            },
          },
        ],
      }),
    );
  const request = vi
    .fn()
    .mockResolvedValueOnce(call('search_notes', { query: 'Atlas' }))
    .mockResolvedValueOnce(call('read_passage', { sourceId: 'Else' }));
  vi.stubGlobal('fetch', request);
  f.lexical.mockResolvedValueOnce([{ noteId: 'Atlas', lineNumber: 1 }]);
  await ragService.query('q', settings, [], undefined, [], undefined, undefined, undefined, {
    mode: 'tools',
  });
  expect(request).toHaveBeenCalledTimes(2);
  expect(f.read.mock.calls).toEqual([['Atlas']]);
  expect(payload()).not.toContain('Else');
});

it('falls back to automatic retrieval on unsupported tools', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('', { status: 400 })),
  );
  await ragService.query('Atlas', settings, [], undefined, [], undefined, undefined, undefined, {
    mode: 'tools',
  });
  expect(f.lexical).toHaveBeenCalledOnce();
  expect(f.chat).toHaveBeenCalledOnce();
});

it('stops retrieval before the provider when sharing is revoked during search', async () => {
  const wait = Promise.withResolvers<unknown[]>();
  f.lexical.mockReturnValueOnce(wait.promise);
  useAiStore.setState({ settings });
  const turn = ai().sendMessage('Atlas');
  await ai().updateSettings({ includeRelatedNotes: false });
  wait.resolve([{ noteId: 'Atlas', lineNumber: 0 }]);
  await turn;
  expect(f.chat).not.toHaveBeenCalled();
  expect(f.read).not.toHaveBeenCalled();
  expect(ai().isStreaming).toBe(false);
});

it('does not use native tools on Gemini or Anthropic', async () => {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  for (const provider of ['gemini', 'anthropic'] as const) {
    await ragService.query(
      'Atlas',
      { ...settings, provider },
      [],
      undefined,
      [],
      undefined,
      undefined,
      undefined,
      { mode: 'tools' },
    );
  }
  expect(request).not.toHaveBeenCalled();
  expect(f.lexical).toHaveBeenCalledTimes(2);
  expect(f.chat).toHaveBeenCalledTimes(2);
});

it('includes structured task hits after an embedding failure', async () => {
  f.vectors.mockRejectedValueOnce(new Error('offline'));
  f.lexical.mockResolvedValueOnce([]).mockResolvedValueOnce([{ noteId: 'Atlas', lineNumber: 1 }]);
  f.read.mockResolvedValueOnce('# Atlas\n- [ ] Atlas deploy');
  const result = await ragService.query('Atlas tasks', settings);
  expect(f.lexical).toHaveBeenCalledWith('Atlas', 'tasks', {});
  expect(payload()).toContain('Atlas deploy');
  expect(result.notice).toContain('Text search only');
});

it('handles Ollama object arguments and expands only the selected passage', async () => {
  const call = (name: string, args: object) =>
    new Response(JSON.stringify({ message: { tool_calls: [{ function: { name, arguments: args } }] } }));
  const request = vi
    .fn()
    .mockResolvedValueOnce(call('search_notes', { query: 'Atlas' }))
    .mockResolvedValueOnce(call('read_passage', { sourceId: 's1' }));
  vi.stubGlobal('fetch', request);
  f.lexical.mockResolvedValueOnce([
    { noteId: 'Atlas', lineNumber: 0 },
    { noteId: 'Else', lineNumber: 0 },
  ]);
  f.read
    .mockResolvedValueOnce('A'.repeat(250) + 'UNSELECTED')
    .mockResolvedValueOnce('B'.repeat(250) + 'EXPANDED');
  await ragService.query(
    'q',
    { ...settings, provider: 'ollama' },
    [],
    undefined,
    [],
    undefined,
    undefined,
    undefined,
    { mode: 'tools' },
  );
  expect(request).toHaveBeenCalledTimes(2);
  const lookup = JSON.parse(request.mock.calls[1][1].body);
  expect(lookup.messages.at(-1).tool_name).toBe('search_notes');
  expect(lookup.messages.at(-1).content).not.toMatch(/UNSELECTED|EXPANDED/);
  expect(payload()).toContain('EXPANDED');
  expect(payload()).not.toContain('UNSELECTED');
});

it('does not let a late database load overwrite a newer workspace', async () => {
  const wait = Promise.withResolvers<{ sessions: never[]; activeSessionIdByNote: {} }>();
  f.load.mockReturnValueOnce(wait.promise);
  const first = ai().bindChats('A');
  await ai().bindChats('B');
  wait.resolve({ sessions: [], activeSessionIdByNote: {} });
  await first;
  expect(ai().workspaceId).toBe('B');
  expect(ai().sessions[0].workspaceId).toBe('B');
});

it('uses workspace task coordinates for an open-task question with no keywords', async () => {
  f.read.mockResolvedValueOnce('# Atlas\n- [ ] Atlas deploy');
  const result = await ragService.query('Açık görevler neler?', settings);
  expect(result.citations.map((c) => c.noteId)).toEqual(['Atlas']);
  expect(f.read.mock.calls).toEqual([['Atlas']]);
});
