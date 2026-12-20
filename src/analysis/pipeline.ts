import { analyzeSwing, findSwingWindows } from './analyze';
import type { AnalyzerClient } from './client';
import { club } from './clubs';
import { LM, type BallDetection, type SwingAnalysis, type SwingRecord, type SwingSetup } from './types';
import * as store from '@/storage/storage';
import type { VideoInput } from '@/storage/types';

export type Status = (text: string, progress?: number) => void;

const BALL_RADIUS_M = 0.02134;
const DENSE_FPS = 60;

function newId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Saves a new video, splits it into separate swings and returns one record per swing.
 * Each swing is then analyzed on its own.
 */
export async function importVideo(
  client: AnalyzerClient,
  input: VideoInput,
  setup: SwingSetup,
  status: Status,
  session?: { id: string; startedAt: number; firstNumber: number },
): Promise<SwingRecord[]> {
  status('Saving video');
  const videoKey = await store.saveVideo(input);
  const source = await store.getVideoSource(videoKey);
  status('Loading pose model');
  const info = await client.load(source, videoKey);

  let windows = [{ start: 0, end: info.duration, peak: info.duration / 2 }];
  // A session piece may hold no swing at all, so always look; a single clip falls back to the whole video.
  if (info.duration > 7 || session) {
    status('Finding swings', 0);
    const coarse = await client.pose({ start: 0, end: info.duration, fps: 8, mode: 'coarse' }, (p) =>
      status('Finding swings', p),
    );
    windows = findSwingWindows(coarse.frames, 8, info.width, info.height, setup.heightM, info.duration, !session);
  }
  if (!windows.length) {
    await store.deleteVideo(videoKey);
    return [];
  }

  const now = Date.now();
  const records: SwingRecord[] = windows.map((w, i) => ({
    id: newId(),
    createdAt: now + i,
    title: session
      ? `${club(setup.club).name} · swing ${session.firstNumber + i}`
      : club(setup.club).name + (windows.length > 1 ? ` (swing ${i + 1} of ${windows.length})` : ''),
    setup,
    clip: { start: w.start, end: w.end },
    videoKey,
    status: 'pending',
    sessionId: session?.id,
    sessionStartedAt: session?.startedAt,
  }));
  for (const r of records) await store.saveSwing(r);
  return records;
}

/** Runs pose tracking and ball detection on one swing, saves and returns the analysis. */
export async function analyzeRecord(client: AnalyzerClient, rec: SwingRecord, status: Status): Promise<SwingAnalysis> {
  try {
    const source = await store.getVideoSource(rec.videoKey);
    status('Loading pose model');
    const info = await client.load(source, rec.videoKey);
    status('Tracking your body', 0);
    const { frames, fps } = await client.pose(
      { start: rec.clip.start, end: rec.clip.end, fps: DENSE_FPS, mode: 'dense' },
      (p) => status('Tracking your body', p),
    );
    status('Measuring your swing');
    const base = { frames, fps, width: info.width, height: info.height, setup: rec.setup };
    let analysis = analyzeSwing(base);

    status('Looking for the ball');
    let ball: BallDetection | undefined;
    try {
      ball = await client.ball(ballRequest(analysis, rec.setup));
    } catch {
      ball = undefined;
    }
    if (ball) analysis = analyzeSwing({ ...base, ball });

    await store.saveAnalysis(rec.id, analysis);
    const m = (k: string) => [...analysis.swingMetrics, ...analysis.ballMetrics].find((x) => x.key === k)?.value ?? null;
    const updated: SwingRecord = {
      ...rec,
      status: 'analyzed',
      error: undefined,
      summary: { tempo: m('tempo'), clubSpeedMph: m('clubSpeed'), carryYd: m('carry'), noBall: analysis.ballDetected === false },
    };
    await store.saveSwing(updated);
    return analysis;
  } catch (e) {
    await store.saveSwing({ ...rec, status: 'failed', error: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}

function ballRequest(a: SwingAnalysis, setup: SwingSetup) {
  const i = a.frames.findIndex((f) => f.t >= a.phases.address);
  const lm = a.frames[Math.max(0, i)]?.lm ?? a.frames.find((f) => f.lm)?.lm;
  const faceOn = setup.view === 'face-on';
  const m = a.pxPerM;
  const nx = (meters: number) => (meters * m) / a.width;
  const ny = (meters: number) => (meters * m) / a.height;
  let roi = { x0: 0, y0: 0.5, x1: 1, y1: 1 };
  let targetSign = 1;
  if (lm) {
    const la = lm[LM.leftAnkle];
    const ra = lm[LM.rightAnkle];
    const ground = Math.max(la.y, ra.y);
    const lead = setup.handedness === 'right' ? lm[LM.leftShoulder] : lm[LM.rightShoulder];
    const trail = setup.handedness === 'right' ? lm[LM.rightShoulder] : lm[LM.leftShoulder];
    targetSign = Math.sign(lead.x - trail.x) || 1;
    if (faceOn) {
      roi = {
        x0: Math.min(la.x, ra.x) - nx(0.35),
        x1: Math.max(la.x, ra.x) + nx(0.35),
        y0: ground - ny(0.3),
        y1: ground + ny(0.2),
      };
    } else {
      const hands = { x: (lm[LM.leftWrist].x + lm[LM.rightWrist].x) / 2 };
      roi = { x0: hands.x - nx(0.5), x1: hands.x + nx(0.5), y0: ground - ny(0.25), y1: ground + ny(0.4) };
    }
  }
  return {
    address: a.phases.address,
    impact: a.phases.impact,
    fps: a.fps,
    roi: { x0: Math.max(0, roi.x0), y0: Math.max(0, roi.y0), x1: Math.min(1, roi.x1), y1: Math.min(1, roi.y1) },
    expectedR: BALL_RADIUS_M * m * (faceOn ? 1 : 1.25),
    faceOn,
    targetSign,
  };
}
