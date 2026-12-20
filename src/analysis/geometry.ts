import type { Point, PoseFrame } from './types';

export type Vec = { x: number; y: number };

/** Converts normalized landmarks to pixels so angles are not distorted by the aspect ratio. */
export function toPx(p: Point, w: number, h: number): Vec {
  return { x: p.x * w, y: p.y * h };
}

export const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
export const mid = (a: Vec, b: Vec): Vec => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

/** Interior angle at b, in degrees, for the chain a-b-c. */
export function angleAt(a: Vec, b: Vec, c: Vec): number {
  const u = sub(a, b);
  const v = sub(c, b);
  const d = Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y);
  if (d === 0) return 0;
  const cos = Math.max(-1, Math.min(1, (u.x * v.x + u.y * v.y) / d));
  return (Math.acos(cos) * 180) / Math.PI;
}

/** Angle of the vector from `from` to `to`, measured from straight up, in degrees (positive = leaning right in the image). */
export function tiltFromVertical(from: Vec, to: Vec): number {
  const d = sub(to, from);
  return (Math.atan2(d.x, -d.y) * 180) / Math.PI;
}

export function median(values: number[]): number {
  const v = values.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!v.length) return NaN;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

export function percentile(values: number[], p: number): number {
  const v = values.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!v.length) return NaN;
  const i = Math.min(v.length - 1, Math.max(0, Math.round((p / 100) * (v.length - 1))));
  return v[i];
}

/** Centered moving average that skips NaN values. */
export function smooth(values: number[], radius: number): number[] {
  return values.map((_, i) => {
    let s = 0;
    let n = 0;
    for (let j = i - radius; j <= i + radius; j++) {
      const x = values[j];
      if (j >= 0 && j < values.length && Number.isFinite(x)) {
        s += x;
        n++;
      }
    }
    return n ? s / n : NaN;
  });
}

/** Fills NaN gaps by linear interpolation (and holds the ends). */
export function fillGaps(values: number[]): number[] {
  const out = values.slice();
  let last = -1;
  for (let i = 0; i < out.length; i++) {
    if (Number.isFinite(out[i])) {
      if (last >= 0 && i - last > 1) {
        for (let k = last + 1; k < i; k++) {
          out[k] = out[last] + ((out[i] - out[last]) * (k - last)) / (i - last);
        }
      } else if (last < 0) {
        for (let k = 0; k < i; k++) out[k] = out[i];
      }
      last = i;
    }
  }
  if (last >= 0) for (let k = last + 1; k < out.length; k++) out[k] = out[last];
  return out;
}

/** A landmark track in pixels, with gaps filled and light smoothing. */
export function track(
  frames: PoseFrame[],
  pick: (lm: Point[]) => Vec | null,
  w: number,
  h: number,
  smoothRadius = 1,
): Vec[] {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const f of frames) {
    const p = f.lm ? pick(f.lm) : null;
    xs.push(p ? p.x * w : NaN);
    ys.push(p ? p.y * h : NaN);
  }
  const sx = smooth(fillGaps(xs), smoothRadius);
  const sy = smooth(fillGaps(ys), smoothRadius);
  return sx.map((x, i) => ({ x, y: sy[i] }));
}

/** Midpoint of two landmarks if both are reasonably visible. */
export function midOf(a: number, b: number, minVis = 0.3) {
  return (lm: Point[]): Vec | null => {
    const p = lm[a];
    const q = lm[b];
    if (!p || !q || p.v < minVis || q.v < minVis) return null;
    return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  };
}

export function one(a: number, minVis = 0.3) {
  return (lm: Point[]): Vec | null => {
    const p = lm[a];
    if (!p || p.v < minVis) return null;
    return { x: p.x, y: p.y };
  };
}

/** Interpolates a pose at time t (used for smooth overlay playback). */
export function poseAt(frames: PoseFrame[], t: number): Point[] | null {
  if (!frames.length) return null;
  let lo = 0;
  let hi = frames.length - 1;
  if (t <= frames[0].t) return frames[0].lm;
  if (t >= frames[hi].t) return frames[hi].lm;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (frames[m].t <= t) lo = m;
    else hi = m;
  }
  const a = frames[lo];
  const b = frames[hi];
  if (!a.lm || !b.lm) return a.lm ?? b.lm;
  const f = (t - a.t) / Math.max(1e-6, b.t - a.t);
  return a.lm.map((p, i) => {
    const q = b.lm![i];
    return { x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f, v: Math.min(p.v, q.v) };
  });
}
