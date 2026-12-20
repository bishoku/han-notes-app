import { House, Star } from 'lucide-react';
import { useLabel, useCards } from './hooks';
import { useNavigate } from 'react-router-dom';
import { useWorkspaceStore } from '@/store/workspaceStore';
import { useNoteStore } from '@/store/noteStore';

import { requireSavedDraft } from '@/store/editorDraft';
import { hasEditorDialog } from '@/hooks/useDialogDraft';
import { homeKey, mutate, optional } from './cache';
import { refreshHome } from './activity';

import { showToast } from '@/store/toastStore';

export function HomeButton({ compact = false }: { compact?: boolean }) {
  const l = useLabel(),
    go = useNavigate(),
    id = useWorkspaceStore((s) => s.activeWorkspaceId),
    note = useNoteStore((s) => s.currentNoteId);
  const s = useCards(id ?? undefined).data.find((x) => x.id === id);
  const star = s?.favorites?.some((f) => f.id === note);
  async function home() {
    if (hasEditorDialog()) return;
    try {
      await requireSavedDraft();
      optional(refreshHome());
      go('/home');
    } catch {
      showToast(l('Not kaydedilemedi', 'Could not save note'), { type: 'error' });
    }
  }
  return (
    <div className={'flex items-center gap-1 ' + (compact ? 'flex-col' : 'px-3')}>
      <button className="flex gap-2 items-center py-1 text-sm" onClick={home} title={l('Başlangıç', 'Home')}>
        <House size={16} />
        {!compact && l('Başlangıç', 'Home')}
      </button>
      {id && note && !s?.private && (
        <button
          className={compact ? '' : 'ml-auto'}
          title={l('Favori', 'Favorite')}
          aria-pressed={!!star}
          onClick={() =>
            optional(
              mutate(id, (x) => {
                const list = x.favorites ?? [];
                return {
                  ...x,
                  favorites: list.some((r) => r.id === note)
                    ? list.filter((r) => r.id !== note)
                    : [...list, { id: note, title: note.split('/').at(-1)!, time: Date.now() }],
                };
              }),
            )
          }
        >
          <Star size={16} fill={star ? 'currentColor' : 'none'} />
        </button>
      )}
    </div>
  );
}
export function StartChoice({ home = false }: { home?: boolean }) {
  const value = localStorage.getItem(homeKey) ?? 'auto';
  const list = useWorkspaceStore((s) => s.workspaces),
    l = useLabel();
  return (
    <label className="flex flex-wrap justify-between items-center gap-2 text-xs font-semibold text-gray-700 dark:text-gray-200">
      {l('Açılış', 'On launch')}
      <select
        className="max-w-full truncate rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs dark:bg-zinc-800 dark:border-zinc-700"
        defaultValue={value}
        onChange={(e) => localStorage.setItem(homeKey, e.target.value)}
      >
        <option value="auto">{l('Otomatik', 'Automatic')}</option>
        <option value="home">{l('Başlangıç', 'Home')}</option>
        <option value="last">{l('Son not', 'Last note')}</option>
        {home && value.startsWith('ws:') && (
          <option value={value}>{l('Editörde seçilen alan', 'Workspace set in editor')}</option>
        )}
        {!home &&
          list.map((w) => (
            <option key={w.id} value={'ws:' + w.id}>
              {w.name}
            </option>
          ))}
      </select>
    </label>
  );
}
