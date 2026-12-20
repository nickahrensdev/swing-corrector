// Native storage: everything lives in the app's documents folder.
import { Directory, File, Paths } from 'expo-file-system';

import type { SwingAnalysis, SwingRecord, SwingSetup } from '@/analysis/types';
import type { VideoInput, VideoSource } from './types';

export type { VideoInput, VideoSource } from './types';

const root = new Directory(Paths.document, 'swing-corrector');
const videos = new Directory(root, 'videos');
const analyses = new Directory(root, 'analyses');
const indexFile = new File(root, 'swings.json');
const settingsFile = new File(root, 'settings.json');

function ensure() {
  for (const d of [root, videos, analyses]) if (!d.exists) d.create({ intermediates: true, idempotent: true });
}

async function readJson<T>(f: File, fallback: T): Promise<T> {
  try {
    if (!f.exists) return fallback;
    return JSON.parse(await f.text()) as T;
  } catch {
    return fallback;
  }
}

async function writeJson(f: File, value: unknown) {
  ensure();
  if (!f.exists) f.create({ intermediates: true });
  await f.write(JSON.stringify(value));
}

export async function listSwings(): Promise<SwingRecord[]> {
  const list = await readJson<SwingRecord[]>(indexFile, []);
  return list.sort((a, b) => b.createdAt - a.createdAt);
}

export async function getSwing(id: string): Promise<SwingRecord | null> {
  return (await listSwings()).find((s) => s.id === id) ?? null;
}

export async function saveSwing(rec: SwingRecord) {
  const list = await readJson<SwingRecord[]>(indexFile, []);
  const i = list.findIndex((s) => s.id === rec.id);
  if (i >= 0) list[i] = rec;
  else list.push(rec);
  await writeJson(indexFile, list);
}

export async function deleteSwing(id: string) {
  const list = await readJson<SwingRecord[]>(indexFile, []);
  const rec = list.find((s) => s.id === id);
  const rest = list.filter((s) => s.id !== id);
  await writeJson(indexFile, rest);
  const a = new File(analyses, `${id}.json`);
  if (a.exists) a.delete();
  if (rec && !rest.some((s) => s.videoKey === rec.videoKey)) {
    const v = new File(videos, rec.videoKey);
    if (v.exists) v.delete();
  }
}

export async function deleteVideo(key: string) {
  const v = new File(videos, key);
  if (v.exists) v.delete();
}

/** Removes every swing of a session and its videos. */
export async function deleteSession(sessionId: string) {
  const list = await readJson<SwingRecord[]>(indexFile, []);
  const gone = list.filter((s) => s.sessionId === sessionId);
  const rest = list.filter((s) => s.sessionId !== sessionId);
  await writeJson(indexFile, rest);
  for (const rec of gone) {
    const a = new File(analyses, `${rec.id}.json`);
    if (a.exists) a.delete();
    if (!rest.some((s) => s.videoKey === rec.videoKey)) await deleteVideo(rec.videoKey);
  }
}

/** Folder that holds the app's files, so the analyzer page may read videos from it. */
export function storageRootUri() {
  ensure();
  return root.uri;
}

/** Writes the analyzer page next to the videos and returns its file URI. */
export function writeAnalyzerPage(html: string) {
  ensure();
  const f = new File(root, 'analyzer.html');
  if (!f.exists) f.create({ intermediates: true });
  f.writeSync(html);
  return f.uri;
}

export async function saveVideo(input: VideoInput): Promise<string> {
  ensure();
  if (!input.uri) throw new Error('No video to save.');
  const ext = (input.uri.split('?')[0].split('.').pop() || 'mp4').toLowerCase();
  const key = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.${ext.length <= 4 ? ext : 'mp4'}`;
  const src = new File(input.uri);
  await src.copy(new File(videos, key));
  return key;
}

export async function getVideoSource(key: string): Promise<VideoSource> {
  const f = new File(videos, key);
  return { uri: f.uri, mime: key.endsWith('.mov') ? 'video/quicktime' : 'video/mp4' };
}

/** Base64 of the stored video, used to hand it to the analyzer WebView. */
export async function readVideoBase64(key: string): Promise<string> {
  return new File(videos, key).base64();
}

export async function saveAnalysis(id: string, a: SwingAnalysis) {
  await writeJson(new File(analyses, `${id}.json`), a);
}

export async function loadAnalysis(id: string): Promise<SwingAnalysis | null> {
  return readJson<SwingAnalysis | null>(new File(analyses, `${id}.json`), null);
}

export async function loadSetup(): Promise<SwingSetup | null> {
  return readJson<SwingSetup | null>(settingsFile, null);
}

export async function saveSetup(s: SwingSetup) {
  await writeJson(settingsFile, s);
}
