import { CalendarDays } from 'lucide-react';
import { useState } from 'react';
import type { Workspace } from '@/services/workspace';
import { comparison, metrics, week, shift, day, type Summary, type Ref } from './summary';
import { entriesFor, reviewRows, weeklyText, cachedEntries } from './sources';
import { useLabel } from './hooks';
import { Sheet, type Open, type Draft } from './Forms';

type Props = {
  list: Workspace[];
  hidden: boolean;
  card: (ws: Workspace) => Summary;
  visible: (ws: Workspace) => boolean;
  details: (ws: Workspace) => void;
  open: Open;
  compose: (d: Draft) => void;
};
export function Weekly({ list, card, visible, details, open, compose, hidden }: Props) {
  const l = useLabel();
  const labels = [
    l('Geciken', 'Overdue'),
    l('Bu hafta kalan', 'Due this week'),
    l('Bekleyen karar', 'Pending decisions'),
    l('Değişen not', 'Changed notes'),
    l('Tarihsiz', 'Undated'),
    l('Ertelenen', 'Deferred'),
    l('Bağlantılı işler', 'Linked tasks'),
    l('Öncelikler', 'Priorities'),
  ];
  const [filter, set] = useState(''),
    [metric, choose] = useState(0),
    [step, next] = useState(-1),
    [priority, edit] = useState(''),
    [error, fail] = useState(''),
    [history, period] = useState(0);
  const [data, load] = useState<Record<string, Ref[][]>>(() => {
    const result: Record<string, Ref[][]> = {};
    for (const ws of list) {
      const entries = visible(ws) && cachedEntries(ws.id);
      if (entries) result[ws.id] = reviewRows(entries);
    }
    return result;
  });
  const scope = list.filter(
    (w) => !filter || filter === w.id || (!!card(w).group && filter === 'group:' + card(w).group),
  );
  const single = scope.length === 1 ? scope[0] : undefined;
  const counts = scope.map((w) => metrics(card(w))).filter((m) => m !== null);
  const rows = (w: Workspace) => (visible(w) ? data[w.id] : undefined);
  const w = week();
  const date = history ? new Date(+shift(w.start, 7 - history * 7) - 1) : new Date();
  const stats = scope.map((s) => comparison(card(s), date));
  const full = stats.length > 0 && stats.every((s) => s && !s.partial);
  const compared = full && stats.every((s) => s?.previous);
  async function inspect(start = false) {
    fail('');
    const result: Record<string, Ref[][]> = {};
    for (const ws of scope.filter(visible)) {
      try {
        result[ws.id] = reviewRows(await entriesFor(ws));
      } catch {
        fail(l('Ayrıntılar için alanı açıp tekrar dene.', 'Open workspace and try again for details.'));
        return;
      }
    }
    load(result);
    if (start) next(0);
  }
  function items(i: number, max?: number) {
    return scope
      .flatMap((ws) => {
        const count = metrics(card(ws))?.[i];
        const group = rows(ws)?.[i];
        if (group)
          return group.slice(0, max).map((ref, j) => (
            <li key={ws.id + '-' + i + '-' + j}>
              <button
                onClick={() => {
                  if (
                    priority &&
                    !confirm(l('Önceliklerden vazgeçip notu aç?', 'Discard priorities and open this note?'))
                  )
                    return;
                  next(-1);
                  edit('');
                  void open(ws, ref);
                }}
              >
                {ws.name} · {ref.title}
              </button>
            </li>
          ));
        if (!count && i !== 6) return [];
        if (step >= 0 || hidden)
          return [
            <li key={ws.id}>
              {ws.name} · {count ?? '—'} {labels[i]}
            </li>,
          ];
        return [
          <li key={ws.id}>
            <button onClick={() => (visible(ws) ? void inspect() : details(ws))}>
              {ws.name} · {count} {labels[i]} · {l('Ayrıntıları göster', 'Show details')}
            </button>
          </li>,
        ];
      })
      .slice(0, max);
  }
  const groups = [[0, 1, 4], [2, 5], [6], [3]];
  const names = [l('Açık işler', 'Open tasks'), l('Kararlar', 'Decisions'), labels[6], labels[7]];
  return (
    <>
      <div className="hh-row">
        <div>
          <h2>
            <CalendarDays size={18} />
            {l('Haftalık gözden geçirme', 'Weekly review')}
          </h2>
          <p className="hh-dates">
            {new Intl.DateTimeFormat(l('tr-TR', 'en-US'), {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            }).formatRange(w.start, shift(w.start, 6))}
            {counts.length < scope.length && (
              <>
                {' '}
                · {counts.length}/{scope.length} {l('özet', 'summaries')}
              </>
            )}
          </p>
        </div>
        <select
          aria-label={l('Kapsam', 'Scope')}
          value={filter}
          onChange={(e) => {
            set(e.target.value);
            edit('');
            load({});
            fail('');
          }}
        >
          <option value="">{l('Tüm alanlar', 'All workspaces')}</option>
          {[...new Set(list.map((s) => card(s).group))].map(
            (g) =>
              g && (
                <option key={g} value={'group:' + g}>
                  # {g}
                </option>
              ),
          )}
          {list.map((s) => (
            <option value={s.id} key={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
      <div className="hh-grid">
        {labels.slice(0, 4).map((label, i) => (
          <button
            key={i}
            aria-pressed={metric === i}
            onClick={() => {
              choose(i);
              void inspect();
            }}
          >
            <b>{counts.length ? counts.reduce((sum, m) => sum + m[i], 0) : '—'}</b>
            {label}
          </button>
        ))}
      </div>
      <ul>{items(metric, 5)}</ul>
      {single && !visible(single) && !hidden && (
        <button onClick={() => details(single)}>
          {single.name} · {l('Ayrıntıları göster', 'Show details')}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="hh-row">
        <button className="primary" disabled={!scope.some(visible)} onClick={() => inspect(true)}>
          {l('Haftayı gözden geçir', 'Review week')}
        </button>
        <select
          aria-label={l('Aktivite', 'Activity')}
          value={history}
          onChange={(e) => period(+e.target.value)}
        >
          {Array.from({ length: 8 }, (_, i) => (
            <option key={i} value={i}>
              {i ? day(shift(w.start, -i * 7)) : l('Bu hafta', 'This week')}
            </option>
          ))}
        </select>
      </div>
      <p>
        {full ? l('Doğrulanan', 'Recorded') : l('Eksik geçmiş', 'Partial history')} ·{' '}
        {(['created', 'closed', 'decided'] as const)
          .map((k, i) => {
            const total = stats.reduce((n, s) => n + (s?.current[k] ?? 0), 0);
            const prev = stats.reduce((n, s) => n + (s?.previous?.[k] ?? 0), 0);
            return (
              [l('Yeni not', 'New notes'), l('Kapanan iş', 'Closed tasks'), l('Yeni karar', 'New decisions')][
                i
              ] +
              ' ' +
              (full || total ? total : '—') +
              (compared ? ' (' + l('önceki', 'previous') + ' ' + prev + ')' : '')
            );
          })
          .join(' · ')}
      </p>
      {step >= 0 && (
        <Sheet
          title={step + 1 + '/4 · ' + names[step]}
          close={() => {
            next(-1);
            edit('');
          }}
          dirty={!!priority}
        >
          {groups[step].map((i) => {
            const rows = items(i);
            return (
              <div key={i}>
                <h3>{labels[i]}</h3>
                <ul>{rows.length ? rows : '—'}</ul>
              </div>
            );
          })}
          {step === 3 && (
            <textarea
              rows={4}
              placeholder={l('Gelecek haftanın öncelikleri', 'Next week’s priorities')}
              value={priority}
              onChange={(e) => edit(e.target.value)}
            />
          )}
          <div className="hh-row">
            <button disabled={!step} onClick={() => next(step - 1)}>
              {l('Geri', 'Back')}
            </button>
            {step < 3 ? (
              <button className="primary" onClick={() => next(step + 1)}>
                {l('İleri', 'Next')}
              </button>
            ) : single && rows(single) ? (
              <button
                className="primary"
                onClick={() => {
                  const all = rows(single)!;
                  compose({
                    ws: single,
                    title: l('Hafta ', 'Week ') + w.from,
                    body: weeklyText(single.name, all, labels, priority),
                    sources: [...new Map(all.flat().map((r) => [r.id, r])).values()],
                  });
                  next(-1);
                  edit('');
                }}
              >
                {l('Haftalık not hazırla', 'Prepare weekly note')}
              </button>
            ) : (
              <button
                onClick={() => {
                  next(-1);
                  edit('');
                }}
              >
                {l('Bitir', 'Finish')}
              </button>
            )}
          </div>
        </Sheet>
      )}
    </>
  );
}
