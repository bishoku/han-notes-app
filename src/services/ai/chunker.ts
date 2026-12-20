/**
 * chunker.ts — Semantic Markdown Chunker with Heading Hierarchy & Hash Tracking.
 */
import type { VectorChunk } from './types';

/**
 * Fast 32-bit FNV-1a non-cryptographic hash for quick chunk content diffing.
 */
export function fastHash(str: string): string {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash += (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24);
  }
  return (hash >>> 0).toString(36);
}

// Storage can stamp YAML timestamps after a save. Only the body is embedded.
export function sourceVersion(raw: string) {
  const normalized = raw.replace(/\r\n?/g, '\n');
  const end = normalized.startsWith('---\n') ? normalized.indexOf('\n---\n', 3) : -1;
  return fastHash(end < 0 ? normalized : normalized.slice(end + 5));
}

// Character budget includes overlap. Preserve source lines even across frontmatter.
export function chunkMarkdownNote(noteId: string, title: string, raw: string): VectorChunk[] {
  const chunks: VectorChunk[] = [];
  const sourceHash = sourceVersion(raw);
  const lines = raw.split('\n');
  const headings: string[] = [];
  let fence = '';
  let start = lines[0]?.trim() === '---' ? lines.findIndex((l, i) => i > 0 && l.trim() === '---') + 1 : 0;
  function emit(end: number) {
    const section = lines.slice(start, end).join('\n');
    let line = start;
    for (let i = 0; i < section.length;) {
      let stop = Math.min(i + 900, section.length);
      if (stop < section.length) {
        const boundary = section.lastIndexOf('\n', stop);
        if (boundary > i + 600) stop = boundary;
        if (/[\uDC00-\uDFFF]/.test(section[stop])) stop--;
      }
      const content = section.slice(i, stop).trim();
      if (content) chunks.push({
        id: noteId + '#chunk-' + chunks.length, noteId, title, content,
        heading: headings.filter(Boolean).join(' / '), hash: fastHash(content), sourceHash,
        lineNumber: line + (section.slice(i, stop).match(/^\s*/)?.[0].split('\n').length ?? 1) - 1,
      });
      if (stop === section.length) break;
      let next = stop - 110;
      if (/[\uDC00-\uDFFF]/.test(section[next])) next--;
      line += section.slice(i, next).split('\n').length - 1;
      i = next;
    }
  }
  for (let i = start; i < lines.length; i++) {
    const marker = lines[i].match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence) && lines[i].trim() === marker) fence = '';
      continue;
    }
    const heading = !fence && lines[i].match(/^ {0,3}(#{1,6})\s+(.+)/);
    if (heading) {
      emit(i);
      start = i;
      headings.length = heading[1].length - 1;
      headings.push(heading[2].trim());
    }
  }
  emit(lines.length);
  return chunks;
}
