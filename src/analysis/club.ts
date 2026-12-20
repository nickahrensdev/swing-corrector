// Club shaft tracking: picks the most likely shaft direction in each frame from the
// analyzer page's direction scores, keeping the motion smooth from frame to frame.

export const SHAFT_BINS = 120; // 3 degrees per bin
const BIN = (Math.PI * 2) / SHAFT_BINS;
/** Fastest the shaft turns, degrees per second (around impact for strong players). */
const MAX_RATE_DEG = 3000;

export type ShaftFrame = { t: number; scores: number[] };

export type ShaftTrack = {
  /** Shaft direction from the hands toward the club head, radians in image coordinates (y down), or null if not seen. */
  frames: { t: number; angle: number | null; conf: number }[];
  /** Share of frames where the shaft was seen. */
  coverage: number;
};

const circ = (a: number, b: number) => {
  const d = Math.abs(a - b) % SHAFT_BINS;
  return Math.min(d, SHAFT_BINS - d);
};

/**
 * @param exclude per frame, directions (radians) to ignore, such as along the forearms.
 */
export function trackShaft(frames: ShaftFrame[], exclude: number[][]): ShaftTrack {
  const n = frames.length;
  if (!n) return { frames: [], coverage: 0 };
  // Normalize each frame's scores: 0 at the median direction, 1 at the best one.
  const norm: number[][] = frames.map((f, i) => {
    const s = f.scores.slice();
    for (const a of exclude[i] ?? []) {
      const c = Math.round((((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) / BIN);
      for (let k = -5; k <= 5; k++) s[(c + k + SHAFT_BINS) % SHAFT_BINS] = 0;
    }
    const sorted = s.slice().sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)];
    const max = sorted[sorted.length - 1];
    const span = Math.max(1e-6, max - med);
    return s.map((v) => (max < 4 ? 0 : Math.max(0, (v - med) / span)));
  });

  // Viterbi: maximize score minus a penalty for turning faster than a club can.
  const cost: number[][] = [norm[0].map((v) => -v)];
  const back: number[][] = [new Array(SHAFT_BINS).fill(0)];
  for (let f = 1; f < n; f++) {
    const dt = Math.max(1e-3, frames[f].t - frames[f - 1].t);
    const allowed = (MAX_RATE_DEG * dt) / 3;
    const prev = cost[f - 1];
    const c = new Array(SHAFT_BINS);
    const bk = new Array(SHAFT_BINS);
    for (let b = 0; b < SHAFT_BINS; b++) {
      let best = Infinity;
      let arg = 0;
      for (let p = 0; p < SHAFT_BINS; p++) {
        const d = circ(b, p);
        const pen = 0.004 * d + (d > allowed ? 0.08 * (d - allowed) : 0);
        const v = prev[p] + pen;
        if (v < best) {
          best = v;
          arg = p;
        }
      }
      c[b] = best - norm[f][b];
      bk[b] = arg;
    }
    cost.push(c);
    back.push(bk);
  }
  let b = 0;
  for (let k = 1; k < SHAFT_BINS; k++) if (cost[n - 1][k] < cost[n - 1][b]) b = k;
  const path = new Array<number>(n);
  for (let f = n - 1; f >= 0; f--) {
    path[f] = b;
    b = back[f][b];
  }

  const out = frames.map((fr, i) => {
    const conf = norm[i][path[i]];
    // Refine to a sub-bin angle from the neighbors.
    const l = norm[i][(path[i] + SHAFT_BINS - 1) % SHAFT_BINS];
    const r = norm[i][(path[i] + 1) % SHAFT_BINS];
    const denom = l - 2 * conf + r;
    const shift = denom < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (l - r)) / denom)) : 0;
    return { t: fr.t, angle: conf >= 0.55 ? (path[i] + shift) * BIN : null, conf };
  });
  return { frames: out, coverage: out.filter((f) => f.angle !== null).length / n };
}

/** Angle of a line from horizontal, 0..90 degrees, ignoring which end is which. */
export function steepness(angle: number): number {
  const deg = Math.abs(((angle * 180) / Math.PI) % 180);
  const a = deg > 90 ? 180 - deg : deg;
  return a;
}
