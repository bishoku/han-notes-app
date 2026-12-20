export type IndexingMode = 'eco' | 'balanced' | 'performance';

export function indexingPolicy(mode: IndexingMode, cores: number, memoryGB: number | undefined,
  modelMB: number, busy: boolean, hidden: boolean) {
  const eco = mode === 'eco' || hidden;
  const fast = mode === 'performance';
  // Unknown RAM is common on Safari. Avoid duplicating large models there.
  const enoughMemory = memoryGB === undefined ? modelMB <= 120 : memoryGB >= (modelMB > 120 ? 8 : 4);
  return {
    parallel: !busy && !eco && enoughMemory && cores >= (fast ? 4 : 8),
    threshold: fast ? 4 : 12,
    batch: busy || eco ? 1 : fast ? 4 : 2,
    budget: busy ? 4 : eco ? 8 : fast ? 32 : 16,
    rest: busy ? 120 : eco ? 24 : 0,
  };
}
