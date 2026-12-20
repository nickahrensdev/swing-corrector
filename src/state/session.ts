import { useSyncExternalStore } from 'react';

import type { AnalyzerClient } from '@/analysis/client';
import { analyzeRecord, importVideo } from '@/analysis/pipeline';
import type { SwingSetup } from '@/analysis/types';
import { deleteSwing } from '@/storage/storage';
import type { VideoInput } from '@/storage/types';

/** Peak hand speed below this is not a swing (a gentle chip still reaches about 10 mph). */
const MIN_SWING_HAND_MPH = 7;

/** How long each recorded piece of a session is, in seconds. */
// Shorter pieces mean each swing shows up sooner; each break between pieces is a fraction of a second.
export const SESSION_PIECE_SECONDS = 30;

export type SessionState = {
  id: string;
  startedAt: number;
  setup: SwingSetup;
  recording: boolean;
  piecesRecorded: number;
  piecesDone: number;
  swingsFound: number;
  swingsAnalyzed: number;
  swingsFailed: number;
  status: string;
  error: string | null;
  /** The most recently analyzed swing, shown live on the recording screen. */
  lastSwing: {
    id: string;
    title: string;
    tempo: number | null;
    clubSpeedMph: number | null;
    carryYd: number | null;
    noBall: boolean;
    tip: string | null;
  } | null;
};

let state: SessionState | null = null;
const listeners = new Set<() => void>();
const queue: VideoInput[] = [];
let client: AnalyzerClient | null = null;
let working = false;

function emit(patch: Partial<SessionState>) {
  if (!state) return;
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

/**
 * A practice session: the camera records continuously in short pieces, and each piece is
 * searched for swings and every swing analyzed on its own while recording goes on.
 */
export function startSession(analyzer: AnalyzerClient, setup: SwingSetup): SessionState {
  client = analyzer;
  queue.length = 0;
  const now = Date.now();
  state = {
    id: `s${now.toString(36)}`,
    startedAt: now,
    setup,
    recording: true,
    piecesRecorded: 0,
    piecesDone: 0,
    swingsFound: 0,
    swingsAnalyzed: 0,
    swingsFailed: 0,
    status: 'Recording',
    error: null,
    lastSwing: null,
  };
  listeners.forEach((l) => l());
  return state;
}

/** Hands a finished piece of video to the background queue. */
export function addSessionPiece(input: VideoInput) {
  if (!state) return;
  queue.push(input);
  emit({ piecesRecorded: state.piecesRecorded + 1 });
  void work();
}

export function stopSessionRecording() {
  if (!state) return;
  emit({ recording: false, status: working || queue.length ? state.status : 'Done' });
}

/** Clears a finished session from the banner. */
export function dismissSession() {
  if (state && !state.recording && !working && !queue.length) {
    state = null;
    listeners.forEach((l) => l());
  }
}

async function work() {
  if (working || !client) return;
  working = true;
  try {
    while (queue.length && state) {
      const input = queue.shift()!;
      const s = state;
      const piece = s.piecesDone + 1;
      try {
        const records = await importVideo(
          client,
          input,
          s.setup,
          (t) => emit({ status: `Piece ${piece}: ${t.toLowerCase()}` }),
          { id: s.id, startedAt: s.startedAt, firstNumber: s.swingsFound + 1 },
        );
        emit({ swingsFound: (state?.swingsFound ?? 0) + records.length });
        for (const rec of records) {
          try {
            const a = await analyzeRecord(client, rec, (t) => emit({ status: `${rec.title}: ${t.toLowerCase()}` }));
            const m = (k: string) => [...a.swingMetrics, ...a.ballMetrics].find((x) => x.key === k)?.value ?? null;
            // Walking or picking up a ball can look like a slow swing; drop anything too slow to be one.
            const hand = m('handSpeed');
            if (hand !== null && hand < MIN_SWING_HAND_MPH) {
              await deleteSwing(rec.id);
              emit({ swingsFound: Math.max(0, (state?.swingsFound ?? 1) - 1) });
              continue;
            }
            const top = a.faults.find((f) => f.severity === 'warn') ?? null;
            emit({
              swingsAnalyzed: (state?.swingsAnalyzed ?? 0) + 1,
              lastSwing: {
                id: rec.id,
                title: rec.title,
                tempo: m('tempo'),
                clubSpeedMph: m('clubSpeed'),
                carryYd: m('carry'),
                noBall: a.ballDetected === false,
                tip: top ? top.title : null,
              },
            });
          } catch {
            emit({ swingsFailed: (state?.swingsFailed ?? 0) + 1 });
          }
        }
      } catch (e) {
        emit({ error: e instanceof Error ? e.message : String(e) });
      }
      emit({ piecesDone: (state?.piecesDone ?? 0) + 1 });
    }
  } finally {
    working = false;
    if (state) emit({ status: state.recording ? 'Recording' : 'Done' });
  }
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The running (or just finished) session, for screens that show its progress. */
export function useSession(): SessionState | null {
  return useSyncExternalStore(subscribe, () => state, () => state);
}
