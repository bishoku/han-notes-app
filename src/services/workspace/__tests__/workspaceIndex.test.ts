import { describe, expect, it, vi } from 'vitest';
import { wasm_parse_yaml_frontmatter } from '@/wasm/han-core/han_core';
import { backlinks, indexedEntry, parseEntry, validSnapshot, WorkspaceIndexService } from '../WorkspaceIndexService';

vi.mock('@/wasm/han-core/han_core', () => ({
  wasm_parse_tasks_from_content: () => [],
  wasm_parse_decisions_from_content: () => [],
  wasm_parse_yaml_frontmatter: vi.fn(() => [{ tags: ['work'], type: 'meeting' }]),
}));

function folder() {
  const files = new Map<string, { name: string; kind: string; getFile: () => Promise<unknown> }>();
  const dir = {
    async *values() { yield* files.values(); },
    async getFileHandle(path: string) { return files.get(path); },
  } as unknown as FileSystemDirectoryHandle;
  function put(name: string, content: string, lastModified = 1) {
    const text = vi.fn(async () => content);
    files.set(name, { name, kind: 'file', getFile: async () => ({ lastModified, size: content.length, text }) });
    return text;
  }
  return { index: new WorkspaceIndexService('dir:test', dir), put, files };
}

describe('workspace index', () => {
  it('only rereads added or modified files and shares concurrent refreshes', async () => {
    const { index, put, files } = folder();
    const first = put('a.md', 'first');
    const stable = put('b.md', 'stable');
    put('removed.md', 'old');
    const [initial, duplicate] = await Promise.all([index.load(), index.load()]);
    expect(initial).toBe(duplicate);
    expect(indexedEntry(initial[0])?.stamp).toBe(1);
    files.delete('removed.md');
    const resized = put('a.md', 'resized');
    const added = put('c.md', 'new');
    expect((await index.load()).map(n => n.id)).toEqual(['a','b','c']);
    expect([first, stable, resized, added].map(f => f.mock.calls.length)).toEqual([1,1,1,1]);
    const replaced = put('a.md', 'changed', 2);
    await index.load();
    expect(replaced).toHaveBeenCalledOnce();
    expect(stable).toHaveBeenCalledOnce();
  });

  it('does not publish an incomplete scan or trust a dirty path with equal size and timestamp', async () => {
    const { index, put, files } = folder();
    put('a.md', 'first');
    const old = await index.load();
    const file = files.get('a.md')!;
    file.getFile = async () => { throw new Error('permission'); };
    await expect(index.load()).rejects.toThrow('permission');
    put('a.md', 'other');
    index.invalidate('a.md');
    expect((await index.load())[0].hash).not.toBe(old[0].hash);
  });

  it('reads tags and type from a WASM metadata Map in a local folder', async () => {
    const { index, put } = folder();
    put('guide.md', '---\ntype: guide\ntags: [han, ocr]\n---\n# OCR');
    vi.mocked(wasm_parse_yaml_frontmatter).mockReturnValueOnce([
      new Map<string, unknown>([['tags', ['han', 'ocr']], ['type', 'guide']]),
      '# OCR',
    ]);
    expect((await index.load())[0]).toMatchObject({ tags: ['han', 'ocr'], note_type: 'guide' });
  });

  it('preserves links, aliases, line offsets, metadata and task relations', () => {
    const content = '---\n---\n[[a|one]] [[a]]\n[[test/a]]\n<!-- task:{"related_notes":["b"]} -->';
    const row = parseEntry({ content, id: 'z', path: 'z.md', title: 'Z', updatedAt: 1, tags: [], deleted: false });
    expect(row.tags).toEqual(['work']);
    expect(row.relations).toEqual([{ target: 'b', type: 'task-ref' }]);
    expect(backlinks([row], 'test/a').map(link => link.line_number)).toEqual([2,3]);
    expect(row).not.toHaveProperty('content');
  });

  it('rejects stale, incompatible, malformed or future snapshots', () => {
    const state = { version: 2, checked: 100, verified: 100, entries: [], deleted: [] };
    expect(validSnapshot(state, 101)).toBe(true);
    expect(validSnapshot(state, 99)).toBe(false);
    expect(validSnapshot(state, 86400200)).toBe(false);
    expect(validSnapshot({ ...state, version: 1 }, 101)).toBe(false);
    expect(validSnapshot({ ...state, entries: [{} as never] }, 101)).toBe(false);
  });
});
