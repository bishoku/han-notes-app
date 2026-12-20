import { Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAiStore } from '@/store/aiStore';
import type { Workspace } from '@/services/workspace';
import { week, day, shift, type Summary } from './summary';
import { analyze, ready, missingSetup, type Answer } from './analysis';
import { useLabel, useCards } from './hooks';
import { privacyKey } from './cache';
import { useWorkspaceStore } from '@/store/workspaceStore';
import { Sheet, type Open } from './Forms';
import { folder } from './sources';
type Props = { list: Workspace[]; lost: string[]; card: (w: Workspace) => Summary; open: Open };
export function ReviewAI(props: Props) {
  const settings = useAiStore((s) => s.settings);
  const available = props.list.filter((w) => !props.lost.includes(w.id) && ready(settings, props.card(w)));
  if (!available.length) return null;
  return (
    <Picker
      {...props}
      key={available.map((w) => w.id).join() + settings.model + settings.baseUrl + settings.embeddingModel}
    />
  );
}
function Picker({ list, card, open, lost }: Props) {
  const l = useLabel(),
    settings = useAiStore((s) => s.settings);
  const [show, toggle] = useState(false),
    [selected, set] = useState<string[]>([]),
    [mode, type] = useState(0),
    [period, choose] = useState(0);
  const [answers, update] = useState<Record<string, Answer | 'failed' | 'loading'>>({}),
    [busy, wait] = useState(false);
  const epoch = useRef(0),
    request = useRef<AbortController | null>(null);
  const selectedWs = list.filter((w) => selected.includes(w.id));
  const stamp = period ? new Date(+shift(week().start, 7 - period * 7) - 1) : new Date();
  function abort() {
    epoch.current++;
    request.current?.abort();
  }
  function clear() {
    abort();
    update({});
    wait(false);
  }
  function close() {
    clear();
    set([]);
    toggle(false);
  }
  useEffect(() => {
    const invalidate = (e: StorageEvent) => {
      if (e.key === 'han_ai_settings_v1' || e.key === null) {
        close();
        void useAiStore.getState().initAiStore(true);
      }
      if (e.key === 'han_home_hidden') close();
    };
    window.addEventListener('storage', invalidate);
    const timer = setInterval(() => {
      for (const ws of list)
        if (selected.includes(ws.id) && ws.storageType === 'browser') folder(ws).catch(close);
    }, 2500);
    return () => {
      clearInterval(timer);
      window.removeEventListener('storage', invalidate);
      abort();
    };
  }, [settings, selected, list]);
  async function run(batch: Workspace[]) {
    if (busy || !batch.length || batch.length > 3) return;
    const token = ++epoch.current;
    wait(true);
    for (const ws of batch) {
      if (token !== epoch.current) break;
      const controller = new AbortController();
      request.current = controller;
      const timeout = setTimeout(() => controller.abort(), 90000);
      const put = (a: Answer | 'failed' | 'loading') => {
        if (token === epoch.current) update((old) => ({ ...old, [ws.id]: a }));
      };
      put('loading');
      try {
        const answer = await analyze(ws, card(ws), settings, mode, stamp, l('tr', 'en'), controller.signal);
        controller.signal.throwIfAborted();
        put(answer);
      } catch {
        put('failed');
      } finally {
        clearTimeout(timeout);
      }
    }
    if (token === epoch.current) wait(false);
  }
  return (
    <>
      <button className="hh-ai" data-ai-review onClick={() => toggle(true)}>
        <Sparkles size={16} />
        {l('AI ile haftayı incele', 'Review week with AI')}
      </button>
      {show && (
        <Sheet title={l('Kaynaklarla incele', 'Review with sources')} close={close}>
          <select
            aria-label={l('İnceleme', 'Review')}
            value={mode}
            onChange={(e) => {
              clear();
              type(+e.target.value);
            }}
          >
            {[
              l('Haftamı özetle', 'Summarize week'),
              l('Kararları takip et', 'Track decisions'),
              l('Gelecek haftayı planla', 'Plan next week'),
              l('Geçen haftayla karşılaştır', 'Compare weeks'),
            ].map((t, i) => (
              <option key={i} value={i}>
                {t}
              </option>
            ))}
          </select>
          <select
            aria-label={l('Hafta', 'Week')}
            value={period}
            onChange={(e) => {
              clear();
              choose(+e.target.value);
            }}
          >
            {Array.from({ length: 8 }, (_, i) => (
              <option value={i} key={i}>
                {day(shift(week().start, -7 * i))}
              </option>
            ))}
          </select>
          {list.map((w) => {
            const ok = !lost.includes(w.id) && ready(settings, card(w));
            return (
              <label key={w.id}>
                <input
                  type="checkbox"
                  disabled={!ok || (!selected.includes(w.id) && selected.length >= 3)}
                  checked={selected.includes(w.id)}
                  onChange={(e) => {
                    clear();
                    set(e.target.checked ? [...selected, w.id] : selected.filter((id) => id !== w.id));
                  }}
                />
                {w.name} ·{' '}
                {ok
                  ? l(
                      'Not pasajları ve yerel sayılar, kapsam eksik olabilir',
                      'Note passages and local counts, coverage may be partial',
                    )
                  : l('İndeks hazır değil', 'Index unavailable')}
              </label>
            );
          })}
          <p>
            {week(stamp).from} — {day(stamp)} ·{' '}
            {l('En fazla 5 pasaj / alan', 'Up to 5 passages per workspace')}
          </p>
          <p>
            {settings.provider} · {settings.model} · {settings.baseUrl}
          </p>
          <p>
            {l('Her alan ayrı incelenir. En fazla', 'Separate analysis per workspace. At most')}{' '}
            {selected.length}{' '}
            {l(
              'istek. Sonuçlar HAN’da saklanmaz. Sağlayıcı verileri saklayabilir.',
              'requests. HAN does not save results. Your provider may retain data.',
            )}
          </p>
          {!busy && !Object.keys(answers).length && (
            <button className="primary" disabled={!selected.length} onClick={() => run(selectedWs)}>
              {l('İncelemeyi başlat', 'Start review')}
            </button>
          )}
          {busy && <button onClick={clear}>{l('İptal', 'Cancel')}</button>}
          <div className="hh-results" aria-live="polite">
            {selectedWs.map((w) => {
              const a = answers[w.id];
              return (
                <article key={w.id}>
                  <h3>{w.name}</h3>
                  {a === 'failed' ? (
                    <button disabled={busy} onClick={() => run([w])}>
                      {l('Başarısız · Tekrar dene', 'Failed · Retry')}
                    </button>
                  ) : a === 'loading' ? (
                    <button onClick={() => request.current?.abort()}>
                      {l('İnceleniyor · Durdur', 'Reviewing · Stop')}
                    </button>
                  ) : (
                    a && (
                      <>
                        <p style={{ whiteSpace: 'pre-wrap' }}>
                          {a.text || l('Yeterli kaynak yok', 'Insufficient evidence')}
                        </p>
                        {a.limited && <small>{l('Kısmi kapsam', 'Partial coverage')}</small>}
                        {a.refs.map((r, i) => (
                          <button
                            key={i}
                            onClick={() => {
                              close();
                              void open(w, r);
                            }}
                          >
                            [{i + 1}] {r.title}
                          </button>
                        ))}
                      </>
                    )
                  )}
                </article>
              );
            })}
          </div>
        </Sheet>
      )}
    </>
  );
}

export function ReviewStatus() {
  const settings = useAiStore((s) => s.settings);
  const list = useWorkspaceStore((s) => s.workspaces);
  const { data } = useCards();
  const l = useLabel();
  const missing = missingSetup(settings);
  const messages = {
    disabled: l('HAN Asistanı’nı aç.', 'Enable HAN Assistant.'),
    model: l('Sağlayıcı adresini ve sohbet modelini gir.', 'Enter a provider URL and chat model.'),
    key: l('Seçtiğin sağlayıcı için API anahtarını gir.', 'Enter an API key for your provider.'),
    semantic: l(
      'Anlamsal arama için aşağıdan bir embedding modeli etkinleştir.',
      'Enable an embedding model below for semantic search.',
    ),
    sharing: l('İlgili notları paylaşma seçeneğini aç.', 'Enable sharing related notes.'),
  };
  const count = data.filter((s) => list.some((w) => w.id === s.id) && ready(settings, s)).length;
  const hint = missing
    ? messages[missing]
    : localStorage.getItem(privacyKey) === '1'
      ? l('Başlangıç ekranında başlıkları görünür yap.', 'Show titles on Home.')
      : !count
        ? l(
            'Not içeren bir alanı aç. İndeksleme tamamlandığında Başlangıç’a dön.',
            'Open a workspace containing notes and return to Home after indexing.',
          )
        : l(
            'Başlangıç’ta “AI ile haftayı incele” seçeneğini kullan.',
            'Choose “Review week with AI” on Home.',
          );
  return (
    <div
      data-review-status
      role="status"
      className="rounded-xl border border-purple-200 bg-purple-50/60 p-3 dark:border-purple-400/25 dark:bg-purple-400/10"
    >
      <strong className="flex items-center gap-2 text-purple-700 dark:text-purple-300">
        <Sparkles size={15} />
        {l('AI ile haftalık inceleme', 'Weekly AI review')}
      </strong>
      <p className="mt-1 leading-relaxed">{hint}</p>
    </div>
  );
}
