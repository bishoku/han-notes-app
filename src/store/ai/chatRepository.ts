import { getActiveStorageProvider, TauriStorage } from '@/services/storage';
import { openDB, type DBSchema } from 'idb';
import type { ChatSession } from '@/services/ai/types';

interface ChatDb extends DBSchema {
  sessions: { key: [string, string]; value: ChatSession; indexes: { workspace: string } };
  active: { key: string; value: Record<string, string> };
}

const browserDb = 'han_assistant_v3';

// Desktop can change the underlying vault without changing the workspace ID.
// Capture the database name once so queued writes cannot follow a folder switch.
async function databaseName() {
  const provider = getActiveStorageProvider();
  if (!(provider instanceof TauriStorage)) return browserDb;
  const path = await provider.getVaultPath();
  if (!path) throw new Error('Vault unavailable');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(path));
  return (
    browserDb + '_' + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  );
}

async function open(name: string) {
  return openDB<ChatDb>(name, 1, {
    upgrade(db) {
      db.createObjectStore('sessions', { keyPath: ['workspaceId', 'id'] }).createIndex(
        'workspace',
        'workspaceId',
      );
      db.createObjectStore('active');
    },
  });
}

// Keep writes ordered across rapid A → B → A transitions.
let writes = Promise.resolve();
export function saveChats(
  workspace: string,
  changed: ChatSession[],
  removed: string[],
  active: Record<string, string>,
  name: string,
) {
  const next = writes.then(async () => {
    const db = await open(name);
    try {
      const tx = db.transaction(['sessions', 'active'], 'readwrite');
      const sessions = tx.objectStore('sessions');
      await Promise.all([
        ...changed
          .filter((s) => s.workspaceId === workspace)
          .map((s) =>
            sessions.put({
              ...s,
              messages: s.messages.map((m) => ({ ...m, reasoning: undefined, isThinking: false })),
            }),
          ),
        ...removed.map((id) => sessions.delete([workspace, id])),
        tx.objectStore('active').put(active, workspace),
        tx.done,
      ]);
    } finally {
      db.close();
    }
  });
  writes = next.catch(() => {});
  return next;
}

export async function loadChats(workspace: string) {
  await writes;
  const chatDb = await databaseName();
  const db = await open(chatDb);
  try {
    const tx = db.transaction(['sessions', 'active']);
    const [sessions, active] = await Promise.all([
      tx.objectStore('sessions').index('workspace').getAll(workspace),
      tx.objectStore('active').get(workspace),
    ]);
    return {
      chatDb,
      sessions: sessions.sort((a, b) => b.updatedAt - a.updatedAt),
      activeSessionIdByNote: active ?? {},
    };
  } finally {
    db.close();
  }
}
