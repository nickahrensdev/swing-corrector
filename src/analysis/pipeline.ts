import { analyzeSwing, findSwingWindows } from './analyze';
import { trackShaft, type Exclusion } from './club';
import type { AnalyzerClient } from './client';
import { club } from './clubs';
import { poseAt } from './geometry';
import { LM, type BallDetection, type SwingAnalysis, type SwingRecord, type SwingSetup } from './types';
import * as store from '@/storage/storage';
import type { VideoInput } from '@/storage/types';

export type Status = (text: string, progress?: number) => void;

const BALL_RADIUS_M = 0.02134;
const DENSE_FPS = 60;
/** Below this the golfer is under about 270 pixels tall and the shaft is too thin to find. */
export const MIN_PX_PER_M_FOR_CLUB = 150;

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
  status('Starting the analyzer');
  await client.ready();
  status('Opening video');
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
    status('Starting the analyzer');
    await client.ready();
    status('Opening video');
    const info = await client.load(source, rec.videoKey);
    // The first run downloads the pose model (about 20 MB), so the first swing takes longer.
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

    // The shaft is only a pixel or two wide when the golfer is small in the frame, so don't guess.
    if (analysis.pxPerM < MIN_PX_PER_M_FOR_CLUB) {
      analysis = { ...analysis, clubSkipped: 'too-small' };
    } else {
      status('Looking for the club', 0);
      try {
        const shaft = await trackClub(client, analysis, rec.setup, (p) => status('Looking for the club', p), ball?.address ?? null);
        if (shaft === 'not-found') analysis = { ...analysis, clubSkipped: 'not-found' };
        else if (shaft) analysis = analyzeSwing({ ...base, ball, shaft });
      } catch {
        // Club tracking is a bonus; keep the analysis without it.
      }
    }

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

/**
 * Samples the shaft around the hands: every frame the video has between the top and just after
 * impact (up to 240 per second, so slow-motion clips help), and 30 per second elsewhere.
 */
async function trackClub(
  client: AnalyzerClient,
  a: SwingAnalysis,
  setup: SwingSetup,
  onProgress: (p: number) => void,
  ballAt: { x: number; y: number } | null,
) {
  const { address, top, impact, finish } = a.phases;
  const fastStart = top - 0.05;
  const fastEnd = impact + 0.08;
  const times: { t: number; unique: boolean }[] = [];
  for (let t = address; t < fastStart; t += 1 / 30) times.push({ t, unique: false });
  for (let t = fastStart; t <= fastEnd; t += 1 / 240) times.push({ t, unique: true });
  for (let t = fastEnd + 1 / 30; t <= finish; t += 1 / 30) times.push({ t, unique: false });

  const samples: { t: number; hx: number; hy: number; fx: number; fy: number; unique: boolean; exclude: Exclusion[] }[] = [];
  for (const { t, unique } of times) {
    const lm = poseAt(a.frames, t);
    if (!lm) continue;
    const lw = lm[LM.leftWrist];
    const rw = lm[LM.rightWrist];
    const hx = (lw.x + rw.x) / 2;
    const hy = (lw.y + rw.y) / 2;
    // Ignore directions toward the arms, body and legs, which also look like lines.
    const reachPx = (club(setup.club).lengthM - 0.15) * a.pxPerM * 1.3;
    // Legs get a narrow gap: face-on, the shaft hangs straight down between them at address.
    const parts: [number, number][] = [
      [LM.leftElbow, 15], [LM.rightElbow, 15], [LM.leftShoulder, 15], [LM.rightShoulder, 15],
      [LM.leftHip, 10], [LM.rightHip, 10], [LM.leftKnee, 5], [LM.rightKnee, 5], [LM.leftAnkle, 5], [LM.rightAnkle, 5],
    ];
    const exclude: Exclusion[] = parts
      .filter(([k]) => lm[k].v > 0.3 && Math.hypot((lm[k].x - hx) * a.width, (lm[k].y - hy) * a.height) < reachPx)
      .map(([k, deg]) => ({ a: Math.atan2((lm[k].y - hy) * a.height, (lm[k].x - hx) * a.width), deg }));
    // Feet midpoint: the ball keeps its place relative to the feet even when a handheld camera moves.
    const fx = (lm[LM.leftAnkle].x + lm[LM.rightAnkle].x) / 2;
    const fy = (lm[LM.leftAnkle].y + lm[LM.rightAnkle].y) / 2;
    samples.push({ t, hx, hy, fx, fy, unique, exclude });
  }
  if (samples.length < 10) return null;
  const lengthPx = Math.max(10, (club(setup.club).lengthM - 0.15) * a.pxPerM);
  const res = await client.shaft({ frames: samples.map(({ t, hx, hy, unique }) => ({ t, hx, hy, unique })), lengthPx }, onProgress);
  const byT = new Map(samples.map((s) => [s.t, s]));
  // At address and at impact the club head sits at the ball, below the hands. With the ball found,
  // the shaft must point at it (within 15 degrees); otherwise it must at least point downward.
  const deg = Math.PI / 180;
  const feetAtAddress = poseAt(a.frames, a.phases.address);
  const f0 = feetAtAddress
    ? { x: (feetAtAddress[LM.leftAnkle].x + feetAtAddress[LM.rightAnkle].x) / 2, y: (feetAtAddress[LM.leftAnkle].y + feetAtAddress[LM.rightAnkle].y) / 2 }
    : null;
  const anchored = (t: number): [number, number] | null => {
    const s = byT.get(t);
    if (!s) return null;
    if (!(t <= a.phases.takeaway + 0.03 || Math.abs(t - a.phases.impact) <= 0.04)) return null;
    if (!ballAt || !f0) return [40 * deg, 140 * deg];
    const bx = ballAt.x + (s.fx - f0.x);
    const by = ballAt.y + (s.fy - f0.y);
    const dir = Math.atan2((by - s.hy) * a.height, (bx - s.hx) * a.width);
    const wrap = (v: number) => ((v % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    return [wrap(dir - 15 * deg), wrap(dir + 15 * deg)];
  };
  const track = trackShaft(
    res,
    res.map((r) => byT.get(r.t)?.exclude ?? []),
    res.map((r) => anchored(r.t)),
  );
  // If the shaft wasn't clearly seen hanging down at address, the rest can't be trusted either.
  const setupFrames = track.frames.filter((f) => f.t <= a.phases.takeaway + 0.03);
  const seenAtSetup = setupFrames.filter((f) => f.angle !== null).length / Math.max(1, setupFrames.length);
  if (setupFrames.length >= 3 && seenAtSetup < 0.5) return 'not-found' as const;
  const fastCount = res.filter((r) => r.t >= fastStart && r.t <= fastEnd).length;
  const fps = fastCount / Math.max(0.01, fastEnd - fastStart);
  return { track, lengthPx, fps };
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
      // Wide enough for a camera that is not quite square to the golfer; shoes are ruled out by size.
      roi = {
        x0: Math.min(la.x, ra.x) - nx(0.8),
        x1: Math.max(la.x, ra.x) + nx(0.8),
        y0: ground - ny(0.3),
        y1: ground + ny(0.25),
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
