import type { VectorChunk, SearchResult } from './types';

export interface ScanOptions { modelKey?: string; allowed?: Set<string>; exclude?: Set<string> }

export function pack(rows: VectorChunk[], width = rows.find(r => r.vector?.length)?.vector?.length ?? 0) {
  const matrix = new Float32Array(rows.length * width);
  const chunks: VectorChunk[] = [];
  for (const { vector, ...chunk } of rows) {
    if (!width || vector?.length !== width) continue;
    matrix.set(vector, chunks.length * width);
    chunks.push(chunk);
  }
  return { width, matrix, chunks };
}

export function scan({ width, matrix, chunks }: ReturnType<typeof pack>, query: number[], k: number, min: number,
  { modelKey, allowed, exclude }: ScanOptions = {}): SearchResult[] {
  if (!width || width !== query.length || k <= 0) return [];
  const scores = new Float64Array(k);
  const ids = new Uint32Array(k);
  let size = 0;
  for (let i = 0, offset = 0; i < chunks.length; i++, offset += width) {
    if (modelKey && modelKey !== chunks[i].modelKey) continue;
    if (exclude?.has(chunks[i].noteId)) continue;
    if (allowed && !allowed.has(chunks[i].noteId)) continue;
    let dot = 0;
    for (let j = 0; j < width; j++) dot += matrix[offset + j] * query[j];
    if (!(dot >= min) || (size === k && dot <= scores[k - 1])) continue;
    let pos = Math.min(size, k - 1);
    while (pos && scores[pos - 1] < dot) {
      scores[pos] = scores[pos - 1];
      ids[pos] = ids[pos - 1];
      pos--;
    }
    scores[pos] = dot;
    ids[pos] = i;
    if (size < k) size++;
  }
  return Array.from({ length: size }, (_, i) => ({ chunk: chunks[ids[i]], similarity: scores[i] }));
}
