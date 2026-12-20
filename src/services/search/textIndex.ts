import { fold, lower } from './highlight';
import MiniSearch from 'minisearch';
import type { SearchFilterType, SearchMatchItem } from './hybridSearchService';

export type Document = { id: string; title: string; tags: string[]; body: string };
export type Scope = { folder?: string | null; tag?: string | null };
export function inScope(note: Pick<Document, 'id' | 'tags'>, scope: Scope) {
  return (!scope.folder || note.id.startsWith(scope.folder + '/')) &&
    (!scope.tag || note.tags?.some(t => t.replace(/^#/, '') === scope.tag));
}

const tokenize = (text: string) => text.split(/[^\p{L}\p{N}\p{M}_+#-]+/u).filter(Boolean);

const options = { fields: ['title', 'id', 'labels', 'body'], tokenize, processTerm: fold };

export class TextIndex {
  private docs = new Map<string, Document>();
  private index = new MiniSearch(options);

  serialize() { return JSON.stringify(this.index); }

  restore(json: string, docs: Document[]) {
    const index = MiniSearch.loadJSON(json, options);
    if (docs.length !== index.documentCount || docs.some(doc => !index.has(doc.id))) throw new Error('Stale text index');
    this.index = index;
    this.docs = new Map(docs.map(d => [d.id, d]));
  }

  metadata(docs: Document[]) {
    for (const doc of docs) {
      const existing = this.docs.get(doc.id);
      if (existing) this.docs.set(doc.id, { ...doc, body: existing.body });
    }
  }

  hydrate(id: string, body: string) {
    const doc = this.docs.get(id);
    if (doc) doc.body = body;
  }

  update(changes: Document[], removed: string[]) {
    for (const id of removed) {
      if (this.docs.delete(id)) this.index.discard(id);
    }
    for (const doc of changes) {
      const entry = { ...doc, labels: doc.tags.map(t => t.replace(/^#/, '')).join(' ') };
      if (this.docs.has(doc.id)) this.index.replace(entry);
      else this.index.add(entry);
      this.docs.set(doc.id, doc);
    }
  }

  private candidates(query: string, filter: SearchFilterType, scope: Scope = {}) {
    const quoted = /^".+"$/.test(query);
    const raw = quoted ? query.slice(1, -1) : query;
    const q = fold(raw);
    const original = lower(raw);
    if (!q || filter === 'semantic') return undefined;
    const special = filter === 'tasks' || filter === 'decisions';
    const tagOnly = filter === 'tags' || (!special && raw.startsWith('#'));
    const hits = this.index.search(tagOnly ? raw.replace(/^#/, '') : raw, {
      boost: { title: 5, labels: 3, id: 2 }, combineWith: 'AND',
      prefix: !quoted, fuzzy: term => !quoted && /^[a-z]{5,}$/.test(term) ? 1 : false,
      filter: hit => !!inScope(this.docs.get(String(hit.id))!, scope),
    });
    return { hits, q, raw, quoted, original, special, tagOnly };
  }

  missing(query: string, filter: SearchFilterType, scope: Scope, loaded: Set<string>) {
    return this.candidates(query, filter, scope)?.hits.map(h => String(h.id)).filter(id => !loaded.has(id)) ?? [];
  }

  search(query: string, filter: SearchFilterType, scope: Scope = {}): SearchMatchItem[] {
    const candidates = this.candidates(query, filter, scope);
    if (!candidates) return [];
    const { hits, q, raw, quoted, original, special, tagOnly } = candidates;
    const results: SearchMatchItem[] = [];
    for (const hit of hits) {
      const { id, title, tags, body } = this.docs.get(hit.id)!;
      const tag = tags.find(t => fold(t.replace(/^#/, '')).includes(q.replace(/^#/, '')));
      if (tagOnly && !tag) continue;
      const titleMatch = fold(title).includes(q);
      const exact = fold(title) === q;
      const terms = hit.terms;
      const base = { noteId: id, title, tags, path: id, matchedKeywords: quoted || titleMatch || tag ? [raw] : terms };
      if (!special && (tagOnly || titleMatch || tag)) {
        const label = !tagOnly && titleMatch;
        results.push({ ...base, id, matchType: label ? 'title' : 'tag', snippet: label ? body.slice(0, 170) : '#' + tag!.replace(/^#/, ''),
          score: (label ? exact ? 10000 : 500 : 200) + hit.score });
        continue;
      }
      const lines = body.split('\n');
      let best: SearchMatchItem | undefined;
      let fence = '';
      for (let lineNumber = 0; lineNumber < lines.length; lineNumber++) {
        const line = lines[lineNumber];
        const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
        if (marker && !fence) fence = marker;
        else if (marker && marker.startsWith(fence) && line.trim() === marker) fence = '';
        const task = !fence ? line.match(/^\s*[-*+]\s*\[([ xX])\]/) : null;
        const decision = !fence && /^\s*[-*+]\s*\[D\]/.test(line);
        if ((filter === 'tasks' && !task) || (filter === 'decisions' && !decision)) continue;
        const text = fold(line);
        let at = text.indexOf(q);
        const phrase = at >= 0;
        if (!phrase) {
          if (quoted) continue;
          at = terms.map(term => text.indexOf(term)).find(i => i >= 0) ?? -1;
          if (at < 0 || (special && !terms.every(t => text.includes(t)))) continue;
        }
        const heading = !fence && /^#{1,6}\s/.test(line);
        const score = hit.score + (phrase ? 80 : 0) + (phrase && lower(line).includes(original) ? 25 : 0) + (heading ? 30 : 0);
        const item: SearchMatchItem = { ...base, matchedKeywords: phrase ? [raw] : terms, id: special ? id + ':' + lineNumber : id, lineNumber, score,
          matchType: task ? 'task' : decision ? 'decision' : heading ? 'heading' : 'content',
          isCompletedTask: task?.[1].toLowerCase() === 'x',
          snippet: line.slice(Math.max(0, at - 60), at + 130).trim(),
        };
        if (special) results.push(item);
        else if (!best || score > best.score) best = item;
      }
      if (best) results.push(best);
      else if (!special && (!quoted || fold(id).includes(q))) {
        results.push({ ...base, id, snippet: body.slice(0, 160), score: hit.score, matchType: 'title' });
      }
    }
    return results.sort((a, b) => b.score - a.score).slice(0, 100);
  }
}
