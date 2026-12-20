// Web storage: IndexedDB in the browser. Videos never leave the device.
import type { SwingAnalysis, SwingRecord, SwingSetup } from '@/analysis/types';
import type { VideoInput, VideoSource } from './types';

export type { VideoInput, VideoSource } from './types';

const DB = 'swing-corrector';
const STORES = ['swings', 'videos', 'analyses', 'settings'] as const;
type Store = (typeof STORES)[number];

let dbPromise: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function run<T>(store: Store, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const get = <T>(store: Store, key: string) => run<T | undefined>(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
const put = (store: Store, key: string, value: unknown) => run(store, 'readwrite', (s) => s.put(value, key));
const del = (store: Store, key: string) => run(store, 'readwrite', (s) => s.delete(key));

export async function listSwings(): Promise<SwingRecord[]> {
  const all = await run<SwingRecord[]>('swings', 'readonly', (s) => s.getAll() as IDBRequest<SwingRecord[]>);
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export async function getSwing(id: string): Promise<SwingRecord | null> {
  return (await get<SwingRecord>('swings', id)) ?? null;
}

export async function saveSwing(rec: SwingRecord) {
  await put('swings', rec.id, rec);
}

export async function deleteSwing(id: string) {
  const rec = await getSwing(id);
  await del('swings', id);
  await del('analyses', id);
  if (rec) {
    const rest = await listSwings();
    if (!rest.some((s) => s.videoKey === rec.videoKey)) await deleteVideo(rec.videoKey);
  }
}

export async function deleteVideo(key: string) {
  await del('videos', key);
  const url = urls.get(key);
  if (url) URL.revokeObjectURL(url);
  urls.delete(key);
}

/** Removes every swing of a session and its videos. */
export async function deleteSession(sessionId: string) {
  const all = await listSwings();
  const gone = all.filter((s) => s.sessionId === sessionId);
  const rest = all.filter((s) => s.sessionId !== sessionId);
  for (const rec of gone) {
    await del('swings', rec.id);
    await del('analyses', rec.id);
    if (!rest.some((s) => s.videoKey === rec.videoKey)) await deleteVideo(rec.videoKey);
  }
}

export async function saveVideo(input: VideoInput): Promise<string> {
  let blob = input.blob;
  if (!blob && input.uri) blob = await (await fetch(input.uri)).blob();
  if (!blob) throw new Error('No video to save.');
  const key = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  await put('videos', key, blob);
  return key;
}

const urls = new Map<string, string>();
export async function getVideoSource(key: string): Promise<VideoSource> {
  const blob = await get<Blob>('videos', key);
  if (!blob) throw new Error('This video is no longer saved in this browser.');
  let uri = urls.get(key);
  if (!uri) {
    uri = URL.createObjectURL(blob);
    urls.set(key, uri);
  }
  return { uri, mime: blob.type || 'video/mp4', blob };
}

export async function readVideoBase64(_key: string): Promise<string> {
  throw new Error('Not used on web.');
}

export async function saveAnalysis(id: string, a: SwingAnalysis) {
  await put('analyses', id, a);
}

export async function loadAnalysis(id: string): Promise<SwingAnalysis | null> {
  return (await get<SwingAnalysis>('analyses', id)) ?? null;
}

export async function loadSetup(): Promise<SwingSetup | null> {
  return (await get<SwingSetup>('settings', 'setup')) ?? null;
}

export async function saveSetup(s: SwingSetup) {
  await put('settings', 'setup', s);
}
