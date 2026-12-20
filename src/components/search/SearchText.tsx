import { Fragment } from 'react';
import { matchRanges } from '@/services/search/highlight';

export function SearchText({ text, terms, semantic }: { text: string; terms: string[]; semantic?: boolean }) {
  if (semantic) return <mark className="han-passage">{text}</mark>;
  const hits = matchRanges(text, terms);
  if (!hits.length) return text;
  return <>{hits.map(({ from, to }, i) => (
    <Fragment key={from}>
      {text.slice(i ? hits[i - 1].to : 0, from)}
      <mark className="han-match">{text.slice(from, to)}</mark>
    </Fragment>
  ))}{text.slice(hits[hits.length - 1].to)}</>;
}
