import { hasEditorDialog } from '@/hooks/useDialogDraft';
import { panelLayout } from './panelLayout';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useDraftLifecycle } from '@/hooks/useDraftLifecycle';
import React, { useEffect, useState, Suspense } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Sidebar } from '@/components/Sidebar';
import { RightPanel } from '@/components/RightPanel';
import { AppStatusBar } from '@/components/statusbar/AppStatusBar';
import { useUiStore } from '@/store/uiStore';
import { useNoteStore } from '@/store/noteStore';
import { useAiStore } from '@/store/aiStore';
import { useWorkspaceStore } from '@/store/workspaceStore';
import { sourceVersion } from '@/services/ai/chunker';
import { cards,homeKey,position } from '@/home/cache';
import { pickStart,type Ref } from '@/home/summary';
import { markAuto } from '@/home/activity';
import { requestSearchLine } from '@/hooks/useEditorPosition';
import type {Workspace} from '@/services/workspace/types';
import { workspaceManager } from '@/services/workspace/workspaceManager';
const Home=React.lazy(()=>import('@/home/Home'));
import { useGitStore } from '@/store/gitStore';
import { useSyncStore } from '@/store/syncStore';
import { eventBus } from '@/lib/eventBus';
import { applyAppTheme } from '@/utils/theme';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { ToastContainer } from '@/components/ui/ToastContainer';
import { showToast } from '@/store/toastStore';

const ChatDrawer = React.lazy(() =>
  import('@/components/ai/ChatDrawer').then((m) => ({ default: m.ChatDrawer }))
);
const QuickSearchModal = React.lazy(() =>
  import('@/components/search/QuickSearchModal').then((m) => ({ default: m.QuickSearchModal }))
);
const SettingsModal = React.lazy(() =>
  import('@/components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const NoteHistoryDrawer = React.lazy(() =>
  import('@/components/git/NoteHistoryDrawer').then((m) => ({ default: m.NoteHistoryDrawer }))
);
const WebClipperModal = React.lazy(() =>
  import('@/components/clipper/WebClipperModal').then((m) => ({ default: m.WebClipperModal }))
);
const P2PSyncModal = React.lazy(() =>
  import('@/components/sync/P2PSyncModal').then((m) => ({ default: m.P2PSyncModal }))
);
const WorkspaceModal = React.lazy(() =>
  import('@/components/workspace/WorkspaceModal').then((m) => ({ default: m.WorkspaceModal }))
);
const MoveItemModal = React.lazy(() =>
  import('@/components/workspace/MoveItemModal').then((m) => ({ default: m.MoveItemModal }))
);

function Launch({state='loading'}:{state?:'loading'|'slow'|'failed'}) {
  const {t}=useTranslation();
  return <div role="status" className="han-launch">
    <img src={import.meta.env.BASE_URL+'icon-192.png'} alt=""/>
    <strong>H.A.N.</strong>
    <small>Hierarchical Adaptive Notebook</small>
    {state!=='failed'&&<i aria-hidden="true"/>}
    {state==='loading'?<small>{t('initializing')}</small>:<>
      <p>{t(state==='slow'?'startupSlow':'startupFailed')}</p>
      <p>{t('startupRecovery')}</p>
      <button onClick={()=>location.reload()}>{t('startupRetry')}</button>
    </>}
  </div>
}

export const MainLayout: React.FC = () => {
  useDraftLifecycle();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const isNotesRoute = location.pathname === '/' || location.pathname.startsWith('/notes');

  // Individual Zustand selectors — prevent re-renders from unrelated store changes
  const theme = useUiStore(s => s.theme);
  const rightPanelOpen = useUiStore(s => s.rightPanelOpen);
  const initPreferences = useUiStore(s => s.initPreferences);
  const setSearchModalOpen = useUiStore(s => s.setSearchModalOpen);

  const initAiStore = useAiStore(s => s.initAiStore);
  const workspaceId = useAiStore(s => s.workspaceId);
  const chatNote = useNoteStore(s => s.currentNoteId);
  useEffect(() => {
    if (workspaceId) useAiStore.getState().syncActiveNoteSession(chatNote);
  }, [workspaceId, chatNote]);
  const [startup, setStartup] = useState<'loading' | 'slow' | 'failed' | 'home' | 'ready'>('loading');
  const activeId=useWorkspaceStore(s=>s.activeWorkspaceId);
  const wrongArea=location.state?.workspaceId&&activeId!==location.state.workspaceId;
  const homeSettings=useUiStore(s=>s.isSettingsModalOpen);
  const atHome=startup==='home'||location.pathname==='/home'||wrongArea;
  const [clipperModalOpen, setClipperModalOpen] = useState(false);

  // ── Clipper Cross-Tab Synchronization ──
  useEffect(() => {
    if (atHome||startup!=='ready'||typeof BroadcastChannel === 'undefined') return;

    const channel = new BroadcastChannel('han_clipper_channel');
    channel.onmessage = (event) => {
      // Only respond as an active main tab if we are NOT on the /import-clip route
      const isImportRoute =
        window.location.hash.includes('import-clip') ||
        window.location.pathname.includes('import-clip');

      if (event.data?.type === 'CLIPPER_PING' && !isImportRoute) {
        channel.postMessage({ type: 'CLIPPER_PONG' });
      } else if (event.data?.type === 'OPEN_IMPORTED_NOTE' && !isImportRoute) {
        const { noteId } = event.data;
        if (noteId) {
          useNoteStore.getState().loadVault().then(() => {
            useNoteStore.getState().selectNote(noteId, true);
            navigate(`/notes/${encodeURIComponent(noteId)}`);
          });
          try {
            window.focus();
          } catch {}
        }
      }
    };

    return () => {
      channel.close();
    };
  }, [navigate,atHome,startup]);

  // ── Web Clipper Modal Event Listener ──
  useEffect(() => {
    const unsub = eventBus.on('clipper:open-modal', () => {
      setClipperModalOpen(true);
    });
    return () => unsub();
  }, []);

  // ── Automatic QR Code Pairing Link Handler (#sync=...&key=...) ──
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const checkHashSync = () => {
      const hash = window.location.hash;
      if (hash.includes('sync=') && hash.includes('key=')) {
        // Opening a pairing link must not start network discovery silently.
        if (!window.confirm(t('syncNetworkNotice') + '\n' + t('syncJoinQuestion'))) return;
        useSyncStore.getState().openModal('scan');
        useSyncStore.getState().startPeerSession(hash);
      }
    };

    checkHashSync();
    window.addEventListener('hashchange', checkHashSync);
    return () => window.removeEventListener('hashchange', checkHashSync);
  }, [t]);

  // ── Global Keyboard Shortcuts (Cmd+K, Cmd+S, Cmd+N, Cmd+\, Cmd+,, Cmd+Shift+E) ──
  useEffect(() => {
    const handleGlobalKeyDown = async (e: KeyboardEvent) => {
      if (atHome || startup !== 'ready' || e.defaultPrevented || e.isComposing || hasEditorDialog() || document.querySelector('[aria-modal=true]')) return;
      const isMod = e.metaKey || e.ctrlKey;
      if (!isMod) return;

      const key = e.key.toLowerCase();

      if (key === 'k') {
        e.preventDefault();
        setSearchModalOpen(true);
        return;
      }

      if (key === 's') {
        e.preventDefault();
        const currentNoteId = useNoteStore.getState().currentNoteId;
        const note = useNoteStore.getState().notes.find((n) => n.id === currentNoteId);
        const title = note?.title || currentNoteId?.split('/').pop() || 'Manuel snapshot';
        if(!await useGitStore.getState().createSnapshot()){
          showToast(t('snapshotFailed'),{type:'error'});
          return;
        }
        showToast(t('snapshotCreated', 'Anlık görüntü kaydedildi'), {
          description: title,
          type: 'success',
        });
        return;
      }

      if (key === '\\') {
        e.preventDefault();
        const current = useUiStore.getState().sidebarOpen;
        useUiStore.getState().setSidebarOpen(!current);
        return;
      }

      if (key === ',') {
        e.preventDefault();
        useUiStore.getState().setSettingsModalOpen(true);
        return;
      }

      if (e.shiftKey && key === 'e') {
        e.preventDefault();
        const currentMode = useUiStore.getState().editorMode;
        const nextMode = currentMode === 'preview' ? 'raw' : 'preview';
        useUiStore.getState().setEditorMode(nextMode);
        showToast(
          nextMode === 'preview'
            ? t('statusEditorPreview', 'Önizleme Modu')
            : t('statusEditorRaw', 'Ham Metin Modu'),
          { type: 'info', duration: 1800 }
        );
        return;
      }

      if (key === 'n' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        const { activeFolderPath, notes, createNote } = useNoteStore.getState();
        const baseTitle = t('untitledNote', 'Yeni Not');
        let candidate = baseTitle;
        let counter = 1;
        const existingTitles = new Set(
          notes.map((n) => (n.id.split('/').pop() || n.id).replace(/\.md$/i, '').toLowerCase())
        );
        while (existingTitles.has(candidate.toLowerCase())) {
          counter += 1;
          candidate = `${baseTitle} ${counter}`;
        }
        const newNoteId = await createNote(candidate, activeFolderPath || undefined);
        if (newNoteId) {
          useUiStore.getState().setViewMode('notes');
          navigate(`/notes/${encodeURIComponent(newNoteId)}`);
          showToast(t('newNoteCreated', 'Yeni not oluşturuldu'), {
            description: candidate,
            type: 'success',
          });
        }
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [setSearchModalOpen, navigate, t, startup,atHome]);

  // ── Theme & Preferences Init ──
  useEffect(() => {
    initPreferences();

  }, [initPreferences]);

  useEffect(() => {
    applyAppTheme(theme);
  }, [theme]);

  const initial=React.useRef(location.pathname);
  const expectedArea=React.useRef(location.state?.workspaceId);
  const initialNavigate=React.useRef(navigate);
  const start=React.useRef<Promise<string|undefined>|null>(null);
  const [notice,setNotice]=useState(false);
  const [pendingNote,setPendingNote]=useState<string>();
  useEffect(()=>{
    let active=true;
    const timeout=setTimeout(()=>setStartup('slow'),10000);
    async function boot(){
      const [list,all]=await Promise.all([useWorkspaceStore.getState().initWorkspaces(),cards().catch(()=>[])]);
      const path=initial.current;
      const last=workspaceManager.getActiveWorkspaceId();
      const direct=path!=='/'&&path!=='/home';
      const ambiguous=path.startsWith('/notes/')&&(list.length===0||(!expectedArea.current&&list.length>1));
      if(ambiguous){
        try{setPendingNote(decodeURIComponent(path.slice(7)).replace(/\.md$/i,''))}catch{setNotice(true)}
        void initAiStore(true);
        return;
      }
      const target=direct?{id:last??list[0]?.id,note:undefined}:pickStart(list,last,all,path==='/home'?'home':localStorage.getItem(homeKey)??'auto');
      if((!expectedArea.current||expectedArea.current===target?.id)&&target&&list.some(w=>w.id===target.id)&&!(path==='/import-clip'&&list.length>1)){
        try{
          const id=path.startsWith('/notes/')?decodeURIComponent(path.slice(7)).replace(/\.md$/,''):target.note?.id;
          await useWorkspaceStore.getState().switchWorkspace(target.id,id,true);
          if(id&&useNoteStore.getState().currentNoteId!==id)throw Error('missing');
          if(id)useUiStore.getState().setEditorMode(position(target.id,id)?.mode??useUiStore.getState().editorMode);
          if(!direct)markAuto(id);
          return direct?path:id?'/notes/'+encodeURIComponent(id):'/notes';
        }catch{setNotice(true)}
      }
      void initAiStore(true);
    }
    start.current??=boot();
    start.current.then(path=>{
      if(!active)return;
      clearTimeout(timeout);
      if(path&&initial.current==='/')initialNavigate.current(path,{replace:true,state:{workspaceId:useWorkspaceStore.getState().activeWorkspaceId}});
      if(!path&&initial.current!=='/import-clip')initialNavigate.current('/home',{replace:true});
      setStartup(path?'ready':'home');
    },()=>{if(active){clearTimeout(timeout);setStartup('failed')}});
    return ()=>{active=false;clearTimeout(timeout)};
  },[initAiStore]);
  const deferredIndex=useAiStore(s=>s.deferredIndex);
  const initializedAI=React.useRef(false);
  useEffect(()=>{
    if(startup!=='ready'||atHome)return;
    if(deferredIndex)useAiStore.setState({deferredIndex:false});
    if(!initializedAI.current){
      initializedAI.current=true;
      void initAiStore();
    }else if(deferredIndex)void useAiStore.getState().reindexVault();
  },[startup,atHome,initAiStore,deferredIndex]);

  async function open(ws:Workspace,ref?:Ref){
    if(pendingNote)ref={id:pendingNote,title:pendingNote,time:Date.now()};
    const registered=await workspaceManager.listWorkspaces(true);
    if(!registered.some(item=>item.id===ws.id&&item.storageType===ws.storageType))throw Error('missing workspace');
    await useWorkspaceStore.getState().switchWorkspace(ws.id,ref?.id);
    if(useWorkspaceStore.getState().activeWorkspaceId!==ws.id)throw Error('missing');
    const notes=useNoteStore.getState();
    if(!ref)markAuto(useNoteStore.getState().currentNoteId??undefined);
    if(ref){
      if(!notes.notes.some(n=>n.id===ref.id))throw Error('missing');
      await notes.selectNote(ref.id,true);
      if(useNoteStore.getState().currentNoteId!==ref.id)throw Error('missing');
      useUiStore.getState().setEditorMode(position(ws.id,ref.id)?.mode??useUiStore.getState().editorMode);
      if(ref.line!==undefined)requestSearchLine({noteId:ref.id,lineNumber:ref.line,matchType:'semantic',snippet:ref.title,matchedKeywords:[]}, text=>!ref?.hash||sourceVersion(text)===ref.hash);
    }
    const importing=location.pathname==='/import-clip';
    setPendingNote(undefined);setNotice(false);setStartup('ready');
    if(!importing)navigate(ref?'/notes/'+encodeURIComponent(ref.id):'/notes',{state:{workspaceId:ws.id}});
  }
  if(atHome&&(startup==='home'||startup==='ready'))return <><Suspense fallback={<Launch/>}><Home open={open} notice={notice||!!wrongArea} importing={location.pathname==='/import-clip'||!!pendingNote} cancelLink={pendingNote?()=>setPendingNote(undefined):undefined}/></Suspense>
    {homeSettings&&<Suspense fallback={null}><SettingsModal home /></Suspense>}</>;

  if (startup !== 'ready') return <Launch state={startup}/>;

  // ── Main App Layout with Outlet and Bottom AppStatusBar ──
  return (
    <div className="flex flex-col h-full min-h-0 w-full overflow-clip antialiased text-gray-900 dark:text-gray-100 bg-mac-mainLight dark:bg-mac-mainDark selection:bg-mac-accent/30 print:h-auto print:overflow-visible print:bg-white print:block">
      {/* Workspace Body: Sidebar + Dynamic Route Outlet + RightPanel + ChatDrawer */}
      <div data-workspace className="flex-1 flex min-h-0 w-full overflow-clip print:h-auto print:overflow-visible print:block">
        <Sidebar />
        <WorkspacePanels showDetails={isNotesRoute && rightPanelOpen} />
      </div>

      {/* Global Bottom Status Bar (VS Code style) */}
      <AppStatusBar />

      {/* Global Overlays & Modals */}
      <Suspense fallback={null}>
        <QuickSearchModal />
        <SettingsModal />
        <NoteHistoryDrawer />
        {clipperModalOpen && (
          <WebClipperModal
            isOpen={clipperModalOpen}
            onClose={() => setClipperModalOpen(false)}
          />
        )}
        <P2PSyncModal />
        <WorkspaceModal />
        <MoveItemModal />
      </Suspense>
      <ToastContainer />
    </div>
  );
};

function WorkspacePanels({ showDetails }: { showDetails: boolean }) {
  const epoch = useAiStore(s => s.epoch);
  const currentSessionId = useAiStore(s => s.currentSessionId);
  const mobile = useIsMobile();
  const slot = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  React.useLayoutEffect(() => {
    const el = slot.current!;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const { dockedDetails, chatSpace } = panelLayout(width, mobile, showDetails);

  return (
    <div ref={slot} className="flex flex-1 min-w-0 min-h-0 print:block">
      <div data-editor-pane className="flex-1 flex min-w-0 h-full overflow-clip relative print:h-auto print:overflow-visible print:static print:block">
        <ErrorBoundary>
          <Outlet />
        </ErrorBoundary>
      </div>
      {showDetails && <RightPanel dockWidth={dockedDetails} />}
      <Suspense fallback={null}>
        <ChatDrawer chatSpace={chatSpace} key={JSON.stringify([epoch, currentSessionId])} />
      </Suspense>
    </div>
  );
}
