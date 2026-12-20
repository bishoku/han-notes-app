export const searchModels = [
  { id: 'Xenova/all-MiniLM-L6-v2', name: 'MiniLM L6', mb: 23, downloadMB: 24, width: 384, e5: false, hint: 'modelEnglish' },
  { id: 'Xenova/multilingual-e5-small', name: 'Multilingual E5 Small', mb: 118, downloadMB: 135, width: 384, e5: true, hint: 'modelBalanced' },
  { id: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2', name: 'Multilingual MiniLM L12', mb: 118, downloadMB: 135, width: 384, e5: false, hint: 'modelShort' },
  { id: 'Xenova/multilingual-e5-base', name: 'Multilingual E5 Base', mb: 278, downloadMB: 296, width: 768, e5: true, hint: 'modelLarge' },
] as const;

export function searchModel(id: string) {
  return searchModels.find(model => model.id === id);
}
