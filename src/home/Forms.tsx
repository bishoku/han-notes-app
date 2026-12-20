import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X, Database, FolderOpen, Check } from 'lucide-react';
import { useWorkspaceStore } from '@/store/workspaceStore';
import { useNoteStore } from '@/store/noteStore';
import { workspaceManager, type Workspace } from '@/services/workspace';
import {
  getActiveStorageProvider,
  isTauriEnvironment,
  isWorkspaceStorageReady,
  TauriStorage,
  isFileSystemAccessSupported,
} from '@/services/storage';
import { requireSavedDraft } from '@/store/editorDraft';
import { created } from './activity';
import { useLabel } from './hooks';
import { optional, patch } from './cache';
import { summarize, type Ref } from './summary';
import { verified, folder } from './sources';

export type Open = (ws: Workspace, note?: Ref) => Promise<void>;
export function Sheet({
  title,
  children,
  close,
  dirty = false,
  busy = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  dirty?: boolean;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    l = useLabel();
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    if (!dirty && !busy) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    const url = location.href,
      state = history.state;
    function back(e: Event) {
      if (url === location.href) return;
      e.stopImmediatePropagation();
      history.replaceState(state, '', url);
      if (!busy) ref.current?.dispatchEvent(new Event('cancel', { cancelable: true }));
    }
    window.addEventListener('popstate', back, true);
    window.addEventListener('hashchange', back, true);
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      window.removeEventListener('popstate', back, true);
      window.removeEventListener('hashchange', back, true);
    };
  }, [dirty, busy]);
  function cancel() {
    if (
      !busy &&
      (!dirty || confirm(l('Kaydedilmemiş değişiklikler silinsin mi?', 'Discard unsaved changes?')))
    )
      close();
  }
  return (
    <dialog
      className="hh-sheet"
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
    >
      <div className="hh-row">
        <h2>{title}</h2>
        <button disabled={busy} aria-label={l('Kapat', 'Close')} onClick={cancel}>
          <X size={18} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function Setup({ done }: { done: () => void }) {
  const l = useLabel(),
    native = isTauriEnvironment();
  const [name, set] = useState(''),
    [disk, choose] = useState(native),
    [handle, pick] = useState<FileSystemDirectoryHandle>(),
    [error, fail] = useState(''),
    [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [vault, display] = useState('');
  useEffect(() => {
    if (native)
      void import('@tauri-apps/api/path').then(async (api) =>
        display(await api.join(await api.appLocalDataDir(), 'vault')),
      );
  }, [native]);
  async function select() {
    try {
      const dir: FileSystemDirectoryHandle = await (window as any).showDirectoryPicker({ mode: 'readwrite' });
      pick(dir);
      if (!name) set(dir.name);
      fail('');
    } catch {
      fail(l('Klasör seçilmedi.', 'No folder selected.'));
    }
  }
  async function create() {
    if (lock.current || !name.trim() || (disk && !native && !handle)) return;
    lock.current = true;
    setBusy(true);
    fail('');
    try {
      const list = await workspaceManager.listWorkspaces(true);
      const directory = disk ? handle : undefined;
      if (directory) {
        if ((await (directory as any).queryPermission({ mode: 'readwrite' })) !== 'granted') throw Error();
        for (const other of list.filter((w) => w.storageType === 'browser')) {
          const existing = await workspaceManager.getDirectoryHandle(other.id);
          if (existing && (await directory.isSameEntry(existing))) {
            fail(l('Zaten bağlı · ', 'Already linked · ') + other.name);
            return;
          }
        }
      }
      const id = list.length ? 'ws_' + crypto.randomUUID() : 'default';
      const now = Date.now();
      const ws: Workspace = {
        id,
        name: name.trim(),
        storageType: native ? 'tauri' : directory ? 'browser' : 'indexeddb',
        color: '#5861de',
        icon: disk ? 'Folder' : 'Book',
        createdAt: now,
        updatedAt: now,
        isDefault: !list.length,
        handleName: directory?.name,
        folderPath: native ? await new TauriStorage().getVaultPath() : undefined,
      };
      await workspaceManager.register(ws, directory);
      if (!list.length) workspaceManager.setActiveWorkspaceId(id);
      useWorkspaceStore.setState({
        workspaces: [ws, ...list],
        activeWorkspaceId: useWorkspaceStore.getState().activeWorkspaceId ?? id,
      });
      if (!disk) optional(patch(id, summarize([])));
      else if (directory)
        optional(
          (async () => {
            const { ensureWasmLoaded } = await import('@/services/storage/BrowserStorage');
            await ensureWasmLoaded();
            const { WorkspaceIndexService } = await import('@/services/workspace/WorkspaceIndexService');
            await new WorkspaceIndexService('dir:' + id, directory).load();
          })(),
        );
      else
        optional(
          new TauriStorage()
            .getVaultFiles()
            .then((files) => patch(id, { count: files.length, checked: Date.now() })),
        );
      done();
    } catch {
      fail(l('Alan eklenemedi. İzinleri kontrol et.', 'Could not add workspace. Check permissions.'));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <h2>{l('Notlarını nerede saklamak istersin?', 'Where would you like to keep your notes?')}</h2>
      {!native && (
        <button type="button" aria-pressed={!disk} onClick={() => choose(false)}>
          <Database size={17} />
          {l('Bu tarayıcıda', 'In this browser')}
          {!disk && <Check size={15} className="ml-auto" />}
        </button>
      )}
      {!native && isFileSystemAccessSupported() && (
        <button type="button" aria-pressed={disk} onClick={() => choose(true)}>
          <FolderOpen size={17} />
          {l('Bilgisayarımdaki klasörde', 'In a local folder')}
          {disk && <Check size={15} className="ml-auto" />}
        </button>
      )}
      {native ? (
        <p>
          {l('Yerel HAN kasası', 'Local HAN vault')} · {vault}
        </p>
      ) : disk ? (
        <button type="button" onClick={select}>
          {handle?.name || l('Klasör seç', 'Choose folder')}
        </button>
      ) : (
        <p>
          {l(
            'Veriler bu tarayıcı profiline bağlıdır. Site verilerini silersen notlarını kaybedebilirsin.',
            'Data belongs to this browser profile. Clearing site data can remove your notes.',
          )}
        </p>
      )}
      <label>
        {l('Çalışma alanı adı', 'Workspace name')}
        <input data-home-name maxLength={80} value={name} onChange={(e) => set(e.target.value)} required />
      </label>
      {error && <p role="alert">{error}</p>}
      <button
        data-home-create
        className="primary"
        disabled={busy || !name.trim() || (disk && !native && !handle)}
      >
        {disk ? l('Klasörü bağla', 'Link folder') : l('Çalışma alanı oluştur', 'Create workspace')}
      </button>
    </form>
  );
}
export type Draft = { ws: Workspace; body?: string; title?: string; sources?: Ref[] };
export function Composer({ draft, close, open }: { draft: Draft; close: () => void; open: Open }) {
  const l = useLabel(),
    list = useWorkspaceStore((s) => s.workspaces);
  const id = draft.ws.id;
  const [title, name] = useState(draft.title ?? ''),
    [text, edit] = useState(draft.body ?? ''),
    [parent, path] = useState('');
  const [busy, setBusy] = useState(false),
    lock = useRef(false),
    [error, fail] = useState('');
  const [saved, complete] = useState<Ref>();
  const ws = list.find((w) => w.id === id);
  async function submit() {
    const base = title.trim().replace(/\.md$/i, '');
    if (!ws || lock.current || saved) return;
    lock.current = true;
    setBusy(true);
    try {
      if (
        !base ||
        /\.md$/i.test(base) ||
        [...(parent ? parent.split('/') : []), base].some(
          (p) => !p.trim() || p.startsWith('.') || p !== p.trim() || /^\.+$|[\\:*?"<>|/]/.test(p),
        )
      )
        throw Error();
      await requireSavedDraft();
      const registry = await workspaceManager.listWorkspaces(true);
      if (!registry.some((w) => w.id === ws.id && w.storageType === ws.storageType)) throw Error();
      if (ws.storageType === 'browser') await folder(ws, true);
      if (
        ws.storageType === 'tauri' &&
        ws.folderPath &&
        ws.folderPath !== (await new TauriStorage().getVaultPath())
      )
        throw Error();
      if (draft.sources) for (const ref of draft.sources) await verified(ws, ref);
      await useWorkspaceStore.getState().switchWorkspace(id, null);
      if (!isWorkspaceStorageReady(ws) || useWorkspaceStore.getState().activeWorkspaceId !== id)
        throw Error();
      const noteId = parent ? parent + '/' + base : base;
      if (parent) {
        let children = useNoteStore.getState().fileTree;
        for (const name of parent.split('/')) {
          const child = children.find((entry) => entry.is_dir && entry.name === name);
          if (!child) throw Error('Unknown folder');
          children = child.children;
        }
      }
      if (useNoteStore.getState().notes.some((n) => n.id.toLowerCase() === noteId.toLowerCase()))
        throw Error();
      await getActiveStorageProvider().createNoteInFolder(parent, base, text || undefined);
      const ref = { id: noteId, title: base, time: Date.now() };
      complete(ref);
      created(noteId);
      try {
        await useNoteStore.getState().loadVault(noteId);
        await open(ws, ref);
        close();
      } catch {
        fail(l('Kaydedildi. Açmak için alanı yeniden yükle.', 'Saved. Reload workspace to open.'));
      }
    } catch {
      fail(
        l(
          'Kaydedilemedi. Adı, klasörü, kaynakları ve yazma iznini kontrol et.',
          'Could not save. Check name, folder, sources and write permission.',
        ),
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <Sheet
      title={
        draft.sources
          ? l('Haftalık not önizlemesi', 'Weekly note preview')
          : l('İlk notunu oluştur', 'Create your first note')
      }
      busy={busy}
      dirty={!saved && !!(title || text || parent)}
      close={close}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 's') {
            e.preventDefault();
            void submit();
          }
        }}
      >
        <fieldset disabled={busy || !!saved}>
          <p>
            {l('Çalışma alanı', 'Workspace')} · <strong>{ws?.name}</strong>
          </p>
          <label>
            {l('Mevcut klasör (boş bırakırsan kök)', 'Existing folder (blank for root)')}
            <input value={parent} placeholder="/" onChange={(e) => path(e.target.value)} />
          </label>
          <label>
            {l('Başlık', 'Title')}
            <input data-title required value={title} onChange={(e) => name(e.target.value)} />
          </label>
          <label>
            Markdown
            <textarea rows={draft.sources ? 12 : 6} value={text} onChange={(e) => edit(e.target.value)} />
          </label>
          <button data-save className="primary" disabled={!title.trim()}>
            {l('Yeni not oluştur', 'Create new note')}
          </button>
        </fieldset>
        {error && <p role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
