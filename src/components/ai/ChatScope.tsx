import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAiStore } from '@/store/aiStore';
import { useWorkspaceStore } from '@/store/workspaceStore';
import { STORAGE_KEY_SESSIONS } from '@/store/ai/types';
import type { ChatSession, ContextMode } from '@/services/ai/types';
import { supportsTools } from '@/services/ai/assistantTools';

export function ChatScope({ mode }: { mode: ContextMode }) {
  const { i18n } = useTranslation();
  const en = i18n.language === 'en';
  const {
    settings,
    workspaceId,
    chatError,
    setMode,
    importChat,
    isStreaming,
    sessions,
    isIndexing,
    vectorStats,
  } = useAiStore();
  const name = useWorkspaceStore((s) => s.workspaces.find((w) => w.id === workspaceId)?.name);
  const [archive, setArchive] = useState<ChatSession[]>();
  const [selected, setSelected] = useState<ChatSession>();
  const allowed = settings.semanticEnabled && settings.includeRelatedNotes;
  function open() {
    try {
      const old = JSON.parse(localStorage.getItem(STORAGE_KEY_SESSIONS) ?? '[]');
      setArchive(old.filter((s: ChatSession) => Array.isArray(s.messages) && s.messages.length));
    } catch {
      window.alert(en ? 'Could not read archive' : 'Arşiv okunamadı');
    }
  }
  function download() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(archive ?? sessions, (key, value) => (key === 'scope' ? undefined : value))], {
        type: 'application/json',
      }),
    );
    a.download = archive ? 'han-legacy.json' : 'han-chats.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  return (
    <div className="space-y-1 text-[11px]">
      <div className="flex gap-2 text-gray-500">
        <span className="truncate flex-1">
          {name} · {settings.provider} / {settings.model}
        </span>
        <button onClick={download}>{en ? 'Export' : 'Dışa aktar'}</button>
        <button className="text-mac-accent" onClick={open}>
          {en ? 'Legacy chats' : 'Önceki sohbetler'}
        </button>
      </div>
      <select
        aria-label={en ? 'Note sharing' : 'Not paylaşımı'}
        value={mode}
        disabled={!workspaceId || isStreaming}
        className="w-full border border-gray-400/30 rounded-lg p-1.5 bg-white dark:bg-zinc-900"
        onChange={(e) => setMode(e.target.value as ContextMode)}
      >
        <option value="none">{en ? 'General · no notes' : 'Genel · not paylaşma'}</option>
        <option value="note">{en ? 'Open note and attachments' : 'Açık not ve ekler'}</option>
        <option disabled={!allowed} value="workspace">
          {en ? 'Search this workspace' : 'Bu çalışma alanında ara'}
        </option>
        <option disabled={!allowed || !supportsTools(settings.provider)} value="tools">
          {en ? 'Model tools · search and read' : 'Model araçları · ara ve oku'}
        </option>
      </select>
      {!allowed && (
        <p className="text-gray-500">
          {en
            ? 'Workspace search requires semantic search and related note sharing in Settings.'
            : 'Alan araması için ayarlarda semantik aramayı ve ilgili not paylaşımını açın.'}
        </p>
      )}
      {(mode === 'workspace' || mode === 'tools') && (
        <p>
          {isIndexing
            ? en
              ? 'Indexing · results may be incomplete'
              : 'İndeksleme sürüyor · sonuçlar eksik olabilir'
            : !vectorStats.totalChunks
              ? en
                ? 'No vectors yet · text search available'
                : 'Vektör yok · metin araması kullanılabilir'
              : null}
        </p>
      )}
      {mode === 'tools' && (
        <p>
          {en
            ? 'Up to two additional requests with the question and excerpts.'
            : 'Soru ve alıntılarla en fazla iki ek istek yapılır.'}
        </p>
      )}
      {chatError && (
        <p role="alert" className="text-red-500">
          {en
            ? 'Chat storage unavailable. Export before leaving.'
            : 'Sohbet deposuna erişilemedi. Ayrılmadan dışa aktarın.'}
        </p>
      )}
      {archive && (
        <div
          role="dialog"
          aria-modal="true"
          className="absolute inset-0 z-50 overflow-auto bg-white dark:bg-zinc-900 p-4 text-xs space-y-3"
        >
          <div className="flex justify-between">
            <button
              onClick={() => {
                setArchive(undefined);
                setSelected(undefined);
              }}
            >
              {en ? 'Close' : 'Kapat'}
            </button>
            <button onClick={download}>{en ? 'Export archive' : 'Arşivi dışa aktar'}</button>
          </div>
          <p>
            {en
              ? 'Unassigned chats from all workspaces. Copying keeps the original. Old messages and attachments will not be sent.'
              : 'Tüm alanlardan eşleştirilmemiş sohbetler. Kopyalama özgün kaydı korur. Eski mesajlar ve ekler modele gönderilmez.'}
          </p>
          {!archive.length && <p>{en ? 'Archive empty' : 'Arşiv boş'}</p>}
          {archive.map((s) => (
            <button key={s.id} className="block text-left text-mac-accent" onClick={() => setSelected(s)}>
              {s.title} · {new Date(s.updatedAt).toLocaleDateString()}
            </button>
          ))}
          {selected && (
            <>
              <button
                disabled={!workspaceId || isStreaming}
                className="p-2 rounded-lg bg-mac-accent text-white"
                onClick={() => {
                  importChat(selected);
                  setArchive(undefined);
                }}
              >
                {en ? 'Copy to current context' : 'Geçerli bağlama kopyala'} · {name}
              </button>
              {selected.messages.map((m) => (
                <p key={m.id} className="whitespace-pre-wrap break-words">
                  <b>{m.role}</b> {m.content}
                </p>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
