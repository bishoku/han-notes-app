import { matchRanges } from '../highlight';
import { describe, expect, it } from 'vitest';
import { TextIndex } from '../textIndex';
import { chunkMarkdownNote } from '../../ai/chunker';
import { pack, scan } from '../../ai/vectorScan';

const note = { id: 'work/a', title: 'Gezi', tags: ['İş'], body:
  'İstanbul IĞDIR Şifre\nC++ foo_bar PR-142\n- [x] Kitap al\n- [D] Kitap seç\n## Toplantı' };

describe('local text search', () => {
  function create() {
    const index = new TextIndex();
    index.update([note, { ...note, id: 'works/b', tags: [], body: 'diğer' }], []);
    return index;
  }
  it.each(['istanbul', 'ığdır', 'igdir', 'sifre', 'C++', 'foo_bar', 'PR-142', 'istnbul', 'toplan'])('%s', q => {
    expect(create().search(q, 'all').map(h => h.id)).toEqual([note.id]);
  });
  it('does not return obsolete text or removed notes', () => {
    const index = create();
    index.update([{ ...note, body: 'yenilendi' }], ['works/b']);
    expect(index.search('istanbul', 'all')).toEqual([]);
    expect(index.search('diğer', 'all')).toEqual([]);
    expect(index.search('yenilendi', 'all')).toHaveLength(1);
  });
  it('keeps line, folder, phrase and tag constraints', () => {
    const index = create();
    expect(index.search('kitap', 'tasks')[0]).toMatchObject({ lineNumber: 2, isCompletedTask: true });
    expect(index.search('kitap', 'decisions')[0].lineNumber).toBe(3);
    expect(index.search('gezi', 'notes', { folder: 'work' })).toHaveLength(1);
    expect(index.search('gezi', 'notes', { tag: 'İş' })).toHaveLength(1);
    expect(index.search('gezi', 'tags')).toEqual([]);
    expect(index.search('#iş', 'tags')).toHaveLength(1);
    expect(index.search('"istanbul şifre"', 'all')).toEqual([]);
  });
});

describe('semantic index', () => {
  it('keeps short notes, heading context, source lines and bounded overlapping blocks', () => {
    expect(chunkMarkdownNote('id', 't', 'kısa')).toHaveLength(1);
    const chunks = chunkMarkdownNote('id', 't', '---\ntags: []\n---\n# A\n## B\n~~~\n# C\n~~~\n' + '🌵'.repeat(2200));
    expect(chunks[0].lineNumber).toBe(3);
    expect(chunks.at(-1)?.heading).toBe('A / B');
    expect(chunks.length).toBeGreaterThan(5);
    for (const c of chunks) {
      expect(c.content.length).toBeLessThanOrEqual(900);
      expect(c.content).not.toMatch(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/);
    }
  });
  it('applies model and note restrictions before top-k, stable ties and cutoffs', () => {
    const base = chunkMarkdownNote('id', 't', 'test')[0];
    const data = pack([1, .7, .9, .8, .8, .6].map((v, i) => ({
      ...base, id: String(i), noteId: i === 2 ? 'outside' : 'id', vector: [v, 0], modelKey: i ? 'new' : undefined,
    })));
    const options = { modelKey: 'new', allowed: new Set(['id']) };
    expect(scan(data, [1, 0], 2, .65, options).map(h => h.chunk.id)).toEqual(['3', '4']);
    expect(scan(data, [1, 0], 6, .65, options)).toHaveLength(3);
    expect(scan(data, [1, 0], 2, .65, { ...options, exclude: new Set(['id']) })).toEqual([]);
    expect(scan(data, [1], 5, .1)).toEqual([]);
  });
});

describe('search highlighting', () => {
  it('keeps original Turkish accents and UTF-16 offsets', () => {
    const text = '🌵 IĞDIR I\u0307stanbul Şifre';
    expect(matchRanges(text, ['igdir', 'istanbul', 'sifre']).map(r => text.slice(r.from, r.to)))
      .toEqual(['IĞDIR', 'I\u0307stanbul', 'Şifre']);
  });
  it('highlights real matched terms for fuzzy queries and avoids overlapping marks', () => {
    const index = new TextIndex();
    index.update([note], []);
    const hit = index.search('istnbul', 'all')[0];
    expect(matchRanges(hit.snippet, hit.matchedKeywords)).toEqual([{ from: 0, to: 8 }]);
    expect(matchRanges('C++ C++', ['C', 'C++', '++'])).toEqual([{ from: 0, to: 3 }, { from: 4, to: 7 }]);
  });
});

it('restores full-text postings without persisting raw previews', () => {
  const initial = new TextIndex();
  initial.update([note], []);
  const json = initial.serialize();
  expect(json).not.toContain(note.body);
  const restored = new TextIndex();
  restored.restore(json, [{ ...note, body: '' }]);
  expect(restored.missing('İstanbul', 'all', {}, new Set())).toEqual([note.id]);
  restored.hydrate(note.id, note.body);
  expect(restored.search('İstanbul', 'all')).toEqual(initial.search('İstanbul', 'all'));
  restored.update([{ ...note, body: 'yenilendi' }], []);
  expect(restored.search('İstanbul', 'all')).toEqual([]);
});
