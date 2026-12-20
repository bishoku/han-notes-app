import { hybridSearchService } from '@/services/search/hybridSearchService';
import { storage } from '@/services/storage';
import { useNoteStore } from '@/store/noteStore';
import { embeddingService } from './embeddingService';
import { vectorStore } from './vectorStore';
import { indexingCoordinator } from './indexingCoordinator';
import { chunkMarkdownNote } from './chunker';

export interface Passage {
  id: string;
  title: string;
  content: string;
  heading?: string;
  lineNumber?: number;
  sourceHash?: string;
}

export function cleanBody(raw: string) {
  return raw
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
    .replace(/data:[^\s,]{1,100};base64,[\w+/=]+/gi, '[media]');
}

export async function searchPassages(query: string, excluded: Set<string>, check: () => void) {
  check();
  const key = indexingCoordinator.modelKey;
  const notes = new Map(
    useNoteStore
      .getState()
      .notes.filter((n) => !excluded.has(n.id))
      .map((n) => [n.id, n]),
  );
  const allowed = new Set(notes.keys());
  const terms = query
    .replace(/[?.,!]/g, ' ')
    .trim()
    .slice(0, 400);
  const special = /görev|task|todo/i.test(terms)
    ? 'tasks'
    : /karar|decision/i.test(terms)
      ? 'decisions'
      : null;
  const focus = terms
    .replace(/\b(tasks?|decisions?|todo|what|are|the|open)\b|görev\S*|karar\S*|açık|nelerdir|neler/gi, ' ')
    .trim();
  const keywords = focus
    .replace(
      /\b(why|how|when|did|was|about|who|the|is|and|for|in)\b|neden|nasıl|hangi|hakkında|kim|zaman/gi,
      ' ',
    )
    .trim();
  const lexical = hybridSearchService.lexical(keywords || terms, 'notes', {});
  const openOnly = /açık|bekleyen|\bopen\b/i.test(terms);
  async function structuredHits() {
    if (!special) return [];
    if (keywords) {
      const matches = await hybridSearchService.lexical(keywords, special, {});
      return matches.filter((m) => !openOnly || !m.isCompletedTask);
    }
    // A query like “açık görevler” has no search term left for the lexical index.
    // Use only coordinates from the workspace registry and re-read the actual note below.
    const rows =
      special === 'tasks'
        ? (await storage.getGlobalTasks()).filter((t) => !openOnly || !t.completed)
        : await storage.getGlobalDecisions();
    check();
    return rows
      .filter((r) => allowed.has(r.note_id))
      .slice(0, 20)
      .map((r) => ({ noteId: r.note_id, lineNumber: r.line_number }));
  }
  const records = structuredHits();
  let degraded = !key;
  const semantic = async () => {
    if (!key) return [];
    const vector = await embeddingService.embedQuery(query);
    check();
    if (key !== indexingCoordinator.modelKey) throw new Error('Model changed');
    return vectorStore.searchSimilar(vector, 20, 0.18, { modelKey: key, allowed });
  };
  const [hits, structured, vectors] = await Promise.all([
    lexical,
    records,
    semantic().catch(() => {
      check();
      degraded = true;
      return [];
    }),
  ]);
  check();
  if (key !== indexingCoordinator.modelKey) throw new Error('Model changed');
  // Reciprocal rank fusion by passage. Different sections of a note can contribute.
  const candidates = new Map<
    string,
    { id: string; line: number; score: number; hash?: string; snippet?: string }
  >();
  function rank(id: string, line: number, i: number, hash?: string, snippet?: string) {
    if (!allowed.has(id)) return;
    const k = JSON.stringify([id, line]);
    const prior = candidates.get(k);
    candidates.set(k, { id, line, score: (prior?.score ?? 0) + 1 / (61 + i), hash, snippet });
  }
  for (const group of [structured, hits])
    group
      .filter((h) => allowed.has(h.noteId))
      .slice(0, 20)
      .forEach((h, i) => rank(h.noteId, h.lineNumber ?? 0, i));
  vectors.forEach(({ chunk }, i) =>
    rank(chunk.noteId, chunk.lineNumber ?? 0, i, chunk.sourceHash, chunk.content),
  );
  const passages: Passage[] = [];
  const documents = new Map<string, ReturnType<typeof chunkMarkdownNote>>();
  for (const candidate of [...candidates.values()].sort((a, b) => b.score - a.score).slice(0, 20)) {
    const { id, line, hash, snippet } = candidate;
    if (passages.filter((p) => p.id === id).length >= 2) continue;
    check();
    const title = notes.get(id)!.title;
    let chunks = documents.get(id);
    if (!chunks) {
      const body = await storage.readNote(id).catch(() => undefined);
      check();
      if (body === undefined || !useNoteStore.getState().notes.some((n) => n.id === id)) continue;
      chunks = chunkMarkdownNote(id, title, body);
      documents.set(id, chunks);
    }
    if (snippet && (!hash || hash !== chunks[0]?.sourceHash)) continue;
    const chunk = snippet
      ? chunks.find((c) => c.content === snippet && c.lineNumber === line)
      : (chunks.filter((c) => (c.lineNumber ?? 0) <= line).at(-1) ?? chunks[0]);
    if (!chunk || passages.some((p) => p.id === id && p.content === cleanBody(chunk.content))) continue;
    passages.push({
      id,
      title,
      content: cleanBody(chunk.content),
      heading: chunk.heading,
      lineNumber: chunk.lineNumber,
      sourceHash: chunk.sourceHash,
    });
    if (passages.length === 6) break;
  }
  return { passages, degraded };
}
