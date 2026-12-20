export const lower = (text: string) => text.normalize('NFC').toLocaleLowerCase('tr');
export const fold = (text: string) => lower(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');

export function matchRanges(text: string, keywords: string[]) {
  const ranges: { from: number; to: number }[] = [];
  if (!keywords.length || !text) return ranges;
  const normalized = fold(text);
  // Keep offsets in the original UTF-16 text, including decomposed accents.
  const offsets: number[] = [];
  if (normalized.length !== text.length) {
    for (const m of text.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
      for (let i = 0; i < fold(m[0]).length; i++) offsets.push(m.index);
    }
    offsets.push(text.length);
  }
  for (const word of new Set(keywords.map(fold))) {
    if (!word) continue;
    let at = normalized.indexOf(word);
    while (at >= 0) {
      const end = at + word.length;
      ranges.push({ from: offsets[at] ?? at, to: offsets[end] ?? end });
      at = normalized.indexOf(word, end);
    }
  }
  ranges.sort((a, b) => a.from - b.from || b.to - a.to);
  let end = 0;
  return ranges.filter(range => {
    if (range.from < end || range.to <= range.from) return false;
    end = range.to;
    return true;
  });
}
