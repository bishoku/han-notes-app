import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Eye,
  EyeOff,
  Folder,
  Pin,
  Plus,
  Settings,
  FileText,
  Ellipsis,
  Star,
} from 'lucide-react';
import { useWorkspaceStore } from '@/store/workspaceStore';
import type { Workspace } from '@/services/workspace';
import { isTauriEnvironment } from '@/services/storage';
import { useUiStore } from '@/store/uiStore';
import { requireSavedDraft } from '@/store/editorDraft';

import { useCards, useLabel } from './hooks';
import { clearHome, optional, patch, privacyKey } from './cache';
import { day, metrics, type Summary } from './summary';
import { folder, verified } from './sources';
import { Composer, Setup, Sheet, type Draft, type Open } from './Forms';
import { Weekly } from './Weekly';
import { ReviewAI } from './ReviewAI';
import './home.css';

export default function Home({
  open,
  notice,
  importing,
  cancelLink,
}: {
  open: Open;
  notice: boolean;
  importing: boolean;
  cancelLink?: () => void;
}) {
  const l = useLabel(),
    list = useWorkspaceStore((s) => s.workspaces),
    active = useWorkspaceStore((s) => s.activeWorkspaceId);
  const { language, setSettingsModalOpen } = useUiStore();
  const { data, error } = useCards();
  const [hide, mask] = useState(() => localStorage.getItem(privacyKey) === '1'),
    [shown, reveal] = useState<string[]>([]),
    [lost, deny] = useState<string[]>([]);
  const [all, expand] = useState(false),
    [query, search] = useState(''),
    [sheet, setSheet] = useState<string>(),
    [draft, compose] = useState<Draft>(),
    [problem, fail] = useState(notice),
    [busy, setBusy] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    function privacy(e: StorageEvent) {
      if (e.key === privacyKey) {
        mask(e.newValue === '1');
        reveal([]);
      }
    }
    window.addEventListener('storage', privacy);
    return () => window.removeEventListener('storage', privacy);
  }, []);
  const [today, tick] = useState(day());
  useEffect(() => {
    const timer = setInterval(() => tick(day()), 30000);
    return () => clearInterval(timer);
  }, []);
  const byId = new Map(data.map((s) => [s.id, s]));
  const card = (w: Workspace): Summary => byId.get(w.id) ?? { id: w.id };
  const current = list.find((w) => w.id === active) ?? list[0];
  useEffect(() => {
    if (current?.storageType !== 'browser') return;
    const check = () => {
      if (!document.hidden)
        void folder(current).catch(() =>
          deny((ids) => (ids.includes(current.id) ? ids : [...ids, current.id])),
        );
    };
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, [current]);
  const config = list.find((w) => w.id === sheet);
  const known = list.filter((w) => card(w).count !== undefined);
  const total = known.reduce((n, w) => n + card(w).count!, 0);
  const ordered = [...list].sort(
    (a, b) =>
      Number(!!card(b).pin) - Number(!!card(a).pin) ||
      Number(b.id === active) - Number(a.id === active) ||
      (card(b).recent?.[0]?.time ?? b.updatedAt) - (card(a).recent?.[0]?.time ?? a.updatedAt),
  );
  const access = async (w: Workspace, ask = false) => {
    if (w.storageType !== 'browser') return;
    try {
      await folder(w, ask);
      deny((old) => old.filter((id) => id !== w.id));
    } catch {
      deny((old) => [...new Set([...old, w.id])]);
      throw Error();
    }
  };
  const [checked, allow] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    if (current?.storageType === 'browser')
      void folder(current).then(
        () => {
          if (live) allow((ids) => [...ids, current.id]);
        },
        () => {
          if (live) deny((ids) => [...ids, current.id]);
        },
      );
    return () => {
      live = false;
    };
  }, [current]);
  const visible = (w: Workspace) =>
    !hide &&
    !lost.includes(w.id) &&
    (shown.includes(w.id) || (w.id === active && (w.storageType !== 'browser' || checked.includes(w.id))));
  const recent = (w: Workspace) =>
    visible(w) && !card(w).private ? (card(w).edited ?? card(w).recent?.[0]) : undefined;
  const last = current && recent(current);
  const stamp = (n?: number) =>
    n
      ? new Date(n).toLocaleString(language, { dateStyle: 'short', timeStyle: 'short' })
      : l('Bilinmiyor', 'Unknown');
  const close = () => setSheet(undefined);
  async function run(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    fail(false);
    try {
      await fn();
    } catch {
      fail(true);
      document.querySelector('.han-home')?.scrollTo(0, 0);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const enter: Open = async (w, r) =>
    run(async () => {
      await requireSavedDraft();
      await access(w, true);
      if (r) await verified(w, r);
      await open(w, r);
    });
  function details(w: Workspace) {
    void run(async () => {
      await access(w, true);
      reveal((ids) => [...ids, w.id]);
    });
  }

  const sample = (
    <button onClick={() => setSheet('sample')}>
      {l('Örnek toplantıyı incele', 'Preview a sample meeting')}
    </button>
  );
  return (
    <div className="han-home" aria-busy={busy}>
      <header>
        <div className="hh-row">
          <div className="hh-brand">
            <img src={import.meta.env.BASE_URL + 'icon-192.png'} alt="" width="32" height="32" />
            <strong>H.A.N.</strong>
            <span>{l('Başlangıç', 'Home')}</span>
          </div>
          <div className="hh-tools">
            {current && (
              <button
                title={hide ? l('Başlıkları göster', 'Show titles') : l('Başlıkları gizle', 'Hide titles')}
                aria-pressed={hide}
                onClick={() => {
                  mask(!hide);
                  reveal([]);
                  localStorage.setItem(privacyKey, hide ? '0' : '1');
                }}
              >
                {hide ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            )}
            <button
              data-home-settings
              aria-label={l('Ayarlar', 'Settings')}
              title={l('Ayarlar', 'Settings')}
              onClick={() => setSettingsModalOpen(true)}
            >
              <Settings size={18} />
            </button>
          </div>
        </div>
      </header>
      <main>
        {importing && (
          <p role="status">
            {cancelLink ? (
              <>
                {l(
                  'Not bağlantısını hangi alanda açmak istiyorsun?',
                  'Which workspace should open this note link?',
                )}{' '}
                <button onClick={cancelLink}>{l('Vazgeç', 'Cancel')}</button>
              </>
            ) : (
              l('Web Clipper için hedef alanı aç.', 'Open the destination workspace for Web Clipper.')
            )}
          </p>
        )}
        {problem && (
          <p role="alert">
            {l(
              'Hedefe erişilemedi veya içerik değişti. İlgili alanı açıp notu seç.',
              'Target unavailable or changed. Open the workspace and select a note.',
            )}
          </p>
        )}
        {error && (
          <p role="alert">
            {l(
              'Özet kullanılamıyor. Alanları açabilirsin.',
              'Summary unavailable. Workspaces can still be opened.',
            )}
          </p>
        )}
        {!current ? (
          <section className="hh-first">
            <h1>{l("HAN'a hoş geldin", 'Welcome to HAN')}</h1>
            <Setup done={close} />
            {sample}
          </section>
        ) : (
          <>
            <div className="hh-row">
              <div>
                <h1>{l('Hoş geldin', 'Welcome back')}</h1>
                <p>
                  {list.length} {l('alan', 'workspaces')} ·{' '}
                  {known.length ? total.toLocaleString(language) : '—'} {l('bilinen not', 'known notes')} ·{' '}
                  {known.length}/{list.length} {l('özet hazır', 'summaries ready')}
                </p>
              </div>
              {!hide && !importing && (
                <ReviewAI key={lost.join()} list={list} lost={lost} card={card} open={enter} />
              )}
            </div>
            {!importing && last && (
              <section className="hh-resume">
                <div className="hh-doc">
                  <FileText size={21} />
                </div>
                <div className="hh-resume-text">
                  <small>
                    {l('Kaldığın yerden', 'Continue')} · {current.name}
                  </small>
                  <h2>{last.title}</h2>
                  {card(current).recent?.[0] && card(current).recent![0].id !== last.id && (
                    <button className="hh-link" onClick={() => enter(current, card(current).recent![0])}>
                      {l('Son görüntülenen', 'Last viewed')} · {card(current).recent![0].title}
                    </button>
                  )}
                </div>
                <button className="primary" onClick={() => enter(current, last)}>
                  {l('Nota devam et', 'Resume note')}
                  <ArrowRight size={15} />
                </button>
              </section>
            )}
            <div className="hh-row">
              <h2>{l('Çalışma alanların', 'Your workspaces')}</h2>
              <div>
                {list.length > 4 && (
                  <button
                    onClick={() => {
                      expand(!all);
                      search('');
                    }}
                  >
                    {all ? l('Daha az', 'Less') : l('Tümünü gör', 'See all')}
                  </button>
                )}
                {!isTauriEnvironment() && (
                  <button onClick={() => setSheet('add')}>
                    <Plus size={15} />
                    {l('Alan ekle', 'Add workspace')}
                  </button>
                )}
              </div>
            </div>
            {all && (
              <input
                placeholder={l('Alan ara', 'Search workspaces')}
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            )}
            <div className="hh-grid hh-cards">
              {ordered
                .filter((w) => w.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
                .slice(0, all ? undefined : 4)
                .map((w) => {
                  const s = card(w),
                    m = metrics(s),
                    r = importing ? undefined : recent(w),
                    Icon = w.storageType === 'indexeddb' ? BookOpen : Folder;
                  return (
                    <article key={w.id} data-card className={w.id === active ? 'active' : ''}>
                      <div className="hh-row">
                        <div className="hh-identity">
                          <Icon size={18} color={w.color} />
                          <h3>{w.name}</h3>
                        </div>
                        <div>
                          <button
                            title={l('Sabitle', 'Pin')}
                            aria-pressed={!!s.pin}
                            onClick={() => optional(patch(w.id, { pin: !s.pin }))}
                          >
                            <Pin size={15} />
                          </button>
                          <button
                            title={l('Alan ayarları', 'Workspace settings')}
                            onClick={() => setSheet(w.id)}
                          >
                            <Ellipsis size={16} />
                          </button>
                        </div>
                      </div>

                      <p>
                        {w.storageType === 'indexeddb' ? 'IndexedDB' : l('Yerel klasör', 'Local folder')}{' '}
                        {s.group && ' · ' + s.group}
                      </p>
                      <strong>
                        {s.count === undefined
                          ? l('Henüz hesaplanmadı', 'Not calculated yet')
                          : s.count + ' ' + l('not', 'notes')}
                      </strong>
                      {m && (
                        <p className="hh-totals">
                          {m[0]} {l('geciken', 'overdue')} · {m[2]} {l('bekleyen karar', 'pending decisions')}
                        </p>
                      )}
                      {s.checked && (
                        <small>
                          {l('Son kontrol', 'Last checked')} · {stamp(s.checked)}
                        </small>
                      )}
                      {s.backupFailed && <p role="alert">{l('Yedekleme başarısız', 'Backup failed')}</p>}
                      {r && w.id !== active && (
                        <button className="hh-link" onClick={() => enter(w, r)}>
                          {r.title}
                        </button>
                      )}
                      {visible(w) && !!(s.recent?.length || s.favorites?.length) && (
                        <details>
                          <summary>{l('Son notlar ve favoriler', 'Recent and favorites')}</summary>
                          {[...(s.favorites ?? []), ...(s.recent ?? [])].map((f, i) => (
                            <button key={i} onClick={() => enter(w, f)}>
                              {i < (s.favorites?.length ?? 0) && <Star size={13} />}
                              {f.title}
                            </button>
                          ))}
                        </details>
                      )}
                      {!visible(w) && !hide && !lost.includes(w.id) && !!s.count && (
                        <button onClick={() => details(w)}>{l('Ayrıntıları göster', 'Show details')}</button>
                      )}
                      <div className="hh-row">
                        <button data-open onClick={() => enter(w)}>
                          {lost.includes(w.id) ? l('Erişimi yenile', 'Restore access') : l('Aç', 'Open')}
                          <ArrowRight size={14} />
                        </button>
                        {!importing && s.count === 0 && (
                          <button data-first-note onClick={() => compose({ ws: w })}>
                            {l('İlk notunu oluştur', 'Create your first note')}
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
            </div>
            {!importing && card(current).count === 0 && <div>{sample}</div>}
            {!importing && known.some((w) => card(w).count! > 0) && (
              <>
                <section>
                  <Weekly
                    key={JSON.stringify([today, hide, active, lost])}
                    hidden={hide}
                    list={list}
                    card={card}
                    visible={visible}
                    details={details}
                    open={enter}
                    compose={compose}
                  />
                </section>
              </>
            )}
          </>
        )}
      </main>
      {sheet === 'add' && (
        <Sheet title={l('Alan ekle', 'Add workspace')} close={close}>
          <Setup done={close} />
        </Sheet>
      )}
      {sheet === 'sample' && (
        <Sheet title={l('Örnek toplantı · Salt okunur', 'Sample meeting · Read only')} close={close}>
          <h3>{l('Ürün toplantısı', 'Product meeting')}</h3>
          <p>
            {l('Karar · İlk deneme çevrimdışı yapılacak.', 'Decision · The first trial will be offline.')}
          </p>
          <p>☐ {l('Test sonuçlarını paylaş', 'Share test results')}</p>
        </Sheet>
      )}
      {config && (
        <Sheet title={config.name} close={close}>
          <p>
            {l('Son kullanım', 'Last use')} · {stamp(card(config).recent?.[0]?.time)}
            <br />
            {l('Yedek', 'Backup')} · {stamp(card(config).backup)}
          </p>
          <label>
            {l('Grup', 'Group')}
            <input
              maxLength={50}
              defaultValue={card(config).group}
              onBlur={(e) => optional(patch(config.id, { group: e.target.value.trim() }))}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={!!card(config).private}
              onChange={(e) => optional(patch(config.id, { private: e.target.checked }))}
            />
            {l(
              'Son not bağlantılarını, konumları ve favorileri temizle ve saklama',
              'Clear and stop retaining recent links, positions and favorites',
            )}
          </label>
          <button
            onClick={() => {
              if (confirm(l('Yerel özeti ve favorileri temizle?', 'Clear local summary and favorites?')))
                optional(clearHome(config.id, card(config).private));
            }}
          >
            {l('Yerel özeti temizle', 'Clear local summary')}
          </button>
        </Sheet>
      )}
      {draft && <Composer draft={draft} close={() => compose(undefined)} open={open} />}
    </div>
  );
}
