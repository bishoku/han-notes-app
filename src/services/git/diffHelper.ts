import { diffArrays } from 'diff';
import type { GitDiffResult, GitDiffLine } from './types';

export function computeLineDiff(filePath: string, oldContent: string, newContent: string): GitDiffResult {
  const lines: GitDiffLine[] = [];
  let old = 0,
    next = 0,
    additions = 0,
    deletions = 0;
  if (oldContent !== newContent) {
    const a = oldContent.split('\n'),
      b = newContent.split('\n');
    const chunks = diffArrays(a, b, { timeout: 800, maxEditLength: 2000 }) ?? [
      { removed: true, added: false, value: a },
      { added: true, removed: false, value: b },
    ];
    for (const part of chunks)
      for (const content of part.value) {
        if (part.added) additions++;
        if (part.removed) deletions++;
        lines.push({
          content,
          type: part.added ? 'add' : part.removed ? 'delete' : 'context',
          oldLineNumber: part.added ? undefined : ++old,
          newLineNumber: part.removed ? undefined : ++next,
        });
      }
  }
  return { filePath, oldContent, newContent, lines, additions, deletions };
}
