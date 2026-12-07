import type { MediaAsset, Project } from '../types';

const DB_NAME = 'vibe-jianying';
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const req = fn(s);
    t.oncomplete = () => resolve(req ? (req as IDBRequest<T>).result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export async function saveBlob(id: string, blob: Blob) {
  try {
    await tx('blobs', 'readwrite', (s) => s.put(blob, id));
  } catch (e) {
    console.warn('saveBlob failed', e);
  }
}

export async function deleteBlob(id: string) {
  try {
    await tx('blobs', 'readwrite', (s) => s.delete(id));
  } catch {
    /* ignore */
  }
}

export async function getBlob(id: string): Promise<Blob | undefined> {
  return tx<Blob>('blobs', 'readonly', (s) => s.get(id) as IDBRequest<Blob>);
}

export interface SavedState {
  project: Project;
  assets: Omit<MediaAsset, 'url'>[];
  savedAt: number;
}

export async function saveState(project: Project, assets: MediaAsset[]) {
  const data: SavedState = {
    project,
    assets: assets.map(({ url: _url, ...rest }) => rest),
    savedAt: Date.now(),
  };
  await tx('kv', 'readwrite', (s) => s.put(data, 'current'));
}

export async function loadState(): Promise<SavedState | undefined> {
  try {
    return await tx<SavedState>('kv', 'readonly', (s) => s.get('current') as IDBRequest<SavedState>);
  } catch {
    return undefined;
  }
}

export async function clearAll() {
  await tx('kv', 'readwrite', (s) => s.clear());
  await tx('blobs', 'readwrite', (s) => s.clear());
}
