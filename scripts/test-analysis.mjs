// Runs the swing analysis on a synthetic face-on driver swing and checks the results.
// Usage: npm test
import { execSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const out = '.test-build';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
execSync(
  `npx tsc --ignoreConfig src/analysis/analyze.ts src/analysis/analyzerHtml.ts --outDir ${out} --module commonjs --target es2022 --skipLibCheck --strict`,
  { stdio: 'inherit' },
);
writeFileSync(`${out}/package.json`, '{"type":"commonjs"}');
const require = createRequire(import.meta.url);
const { analyzeSwing, findSwingWindows } = require(`../${out}/analyze.js`);
const { trackShaft } = require(`../${out}/club.js`);
const { ANALYZER_HTML } = require(`../${out}/analyzerHtml.js`);

const W = 1080, H = 1920, S = 300, fps = 60, dur = 5;
const sc = { x: 540, y: 800 };
const pt = (x, y) => ({ x: x / W, y: y / H, v: 0.99 });
// Hand angle around the shoulders: 0 = hanging down, positive = toward the trail side.
function handAngle(t) {
  const a0 = 1.0, top = 1.9, imp = 2.2, fin = 3.0;
  if (t < a0) return 0;
  if (t < top) return (Math.PI * 0.95 * (1 - Math.cos((Math.PI * (t - a0)) / 0.9))) / 2;
  if (t < imp) return Math.PI * 0.95 * (1 - ((t - top) / 0.3) ** 2);
  if (t < fin) return -Math.PI * 0.9 * Math.sin((Math.PI / 2) * ((t - imp) / 0.8));
  return -Math.PI * 0.9;
}
const frames = [];
for (let i = 0; i <= dur * fps; i++) {
  const t = i / fps;
  const a = handAngle(t);
  const R = 0.65 * S;
  const hx = sc.x - R * Math.sin(a), hy = sc.y + R * Math.cos(a);
  const turn = Math.min(1, Math.max(0, a / (Math.PI * 0.95)));
  const sw = 0.4 * S * Math.cos(turn * (85 * Math.PI) / 180) + 1;
  const hw = 0.3 * S * Math.cos(turn * (45 * Math.PI) / 180);
  const lm = Array.from({ length: 33 }, () => pt(0, 0));
  lm[0] = pt(sc.x, sc.y - 0.3 * S);
  lm[11] = pt(sc.x + sw / 2, sc.y); lm[12] = pt(sc.x - sw / 2, sc.y);
  lm[13] = pt((sc.x + sw / 2 + hx) / 2, (sc.y + hy) / 2); lm[14] = pt((sc.x - sw / 2 + hx) / 2, (sc.y + hy) / 2);
  lm[15] = pt(hx + 5, hy); lm[16] = pt(hx - 5, hy);
  const hipY = sc.y + 0.5 * S, kneeY = hipY + 0.44 * S, ankY = kneeY + 0.44 * S;
  const shift = t > 1.9 ? Math.min(1, (t - 1.9) / 0.3) * 0.08 * S : 0;
  lm[23] = pt(sc.x + hw / 2 + shift, hipY); lm[24] = pt(sc.x - hw / 2 + shift, hipY);
  lm[25] = pt(sc.x + 0.18 * S, kneeY); lm[26] = pt(sc.x - 0.18 * S, kneeY);
  lm[27] = pt(sc.x + 0.2 * S, ankY); lm[28] = pt(sc.x - 0.2 * S, ankY);
  for (const k of [29, 31]) lm[k] = pt(sc.x + 0.2 * S, ankY + 10);
  for (const k of [30, 32]) lm[k] = pt(sc.x - 0.2 * S, ankY + 10);
  frames.push({ t, lm });
}

const setup = { club: 'driver', view: 'face-on', handedness: 'right', heightM: 1.8 };
// With a ball that leaves its spot at impact.
const ball = { address: { x: 0.6, y: 0.75, r: 0.006 }, launchT: 2.2, flight: [] };
const a = analyzeSwing({ frames, fps, width: W, height: H, setup, ball });
const m = (k) => [...a.swingMetrics, ...a.ballMetrics].find((x) => x.key === k).value;
const near = (v, target, tol, name) => assert.ok(Math.abs(v - target) <= tol, `${name}: ${v} not within ${tol} of ${target}`);

near(a.phases.top, 1.9, 0.05, 'top');
near(a.phases.impact, 2.2, 0.05, 'impact');
near(a.phases.address, 1.0, 0.1, 'address');
near(a.pxPerM, 300, 15, 'pixels per meter');
near(m('shoulderTurn'), 85, 5, 'shoulder turn');
near(m('hipTurn'), 45, 5, 'hip turn');
near(m('slideImpact'), 8, 1.5, 'hip slide');
assert.ok(m('clubSpeed') > 80 && m('clubSpeed') < 130, 'club speed in range');
assert.ok(m('carry') > 180 && m('carry') < 330, 'carry in range');
assert.ok(a.tracer.length > 3, 'tracer drawn');
assert.equal(a.ballDetected, true, 'ball detected');

// No ball at all, and a ball that never moves: practice swings with no ball numbers.
for (const [name, b] of [
  ['no ball', undefined],
  ['ball never moved', { address: ball.address, launchT: null, flight: [] }],
]) {
  const p = analyzeSwing({ frames, fps, width: W, height: H, setup, ball: b });
  assert.equal(p.ballDetected, false, `${name}: marked as no ball`);
  assert.ok(p.ballMetrics.every((x) => x.confidence === 'projected'), `${name}: only projected ball numbers`);
  assert.ok(!p.ballMetrics.some((x) => x.key === 'ballSpeed' || x.key === 'spin'), `${name}: no measured-looking ball numbers`);
  const carry = p.ballMetrics.find((x) => x.key === 'carry').value;
  assert.ok(carry > 180 && carry < 330, `${name}: projected carry in range (${carry})`);
  assert.ok(p.tracer.length > 3, `${name}: projected tracer drawn`);
  assert.ok(p.swingMetrics.find((x) => x.key === 'tempo').value > 2, `${name}: body numbers still there`);
}

const windows = findSwingWindows(frames.filter((_, i) => i % 6 === 0), 10, W, H, 1.8, dur);
assert.equal(windows.length, 1, 'one swing found');

// A one-minute session piece with three swings, sampled like the coarse pass (8 fps).
function frameAt(tSwing) {
  // Reuse the synthetic swing: map any time to the matching frame of the 5 s clip.
  const i = Math.max(0, Math.min(frames.length - 1, Math.round(tSwing * fps)));
  return frames[i].lm;
}
const session = [];
const swingStarts = [8, 27, 46];
for (let t = 0; t <= 60; t += 1 / 8) {
  const s0 = swingStarts.find((s) => t >= s && t < s + 5);
  session.push({ t, lm: frameAt(s0 === undefined ? 0 : t - s0) });
}
const found = findSwingWindows(session, 8, W, H, 1.8, 60, false);
assert.equal(found.length, 3, `three swings found in a session piece, got ${found.length}`);
found.forEach((w, i) => near(w.peak, swingStarts[i] + 2.1, 0.4, `swing ${i + 1} peak`));
const idle = session.map((f) => ({ t: f.t, lm: frameAt(0) }));
assert.equal(findSwingWindows(idle, 8, W, H, 1.8, 60, false).length, 0, 'no swings in an idle piece');

// --- Club shaft: score directions on drawn frames, then track a fast-turning shaft. ---
{
  const page = ANALYZER_HTML.match(/<script type="module">([\s\S]*)<\/script>/)[1];
  const mod = { exports: {} };
  new Function('module', page.slice(page.indexOf('const SHAFT_BINS'), page.indexOf('async function shaftPass')) + ';module.exports={shaftScores};')(mod);
  const { shaftScores } = mod.exports;
  const FW = 480, FH = 640;
  let seed = 1;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const draw = (hx, hy, ang, L, elbows) => {
    const d = new Uint8ClampedArray(FW * FH * 4);
    for (let i = 0; i < FW * FH; i++) {
      const n = rnd() * 30;
      d[i * 4] = 60 + n; d[i * 4 + 1] = 120 + n; d[i * 4 + 2] = 70 + n; d[i * 4 + 3] = 255;
    }
    const line = (x0, y0, x1, y1, wdt, c) => {
      const len = Math.hypot(x1 - x0, y1 - y0);
      for (let s2 = 0; s2 <= len; s2 += 0.5) {
        const x = x0 + ((x1 - x0) * s2) / len, y = y0 + ((y1 - y0) * s2) / len;
        for (let dx = -wdt; dx <= wdt; dx++) for (let dy = -wdt; dy <= wdt; dy++) {
          const X = Math.round(x + dx), Y = Math.round(y + dy);
          if (X < 0 || Y < 0 || X >= FW || Y >= FH) continue;
          const i = (Y * FW + X) * 4;
          d[i] = c; d[i + 1] = c; d[i + 2] = c;
        }
      }
    };
    for (const e of elbows) line(hx, hy, e[0], e[1], 6, 200); // forearms: thick and light
    line(hx, hy, hx + Math.cos(ang) * L, hy + Math.sin(ang) * L, 1, 25); // shaft: thin and dark
    return { width: FW, height: FH, data: d };
  };
  for (const [rate, step, count] of [[240, 8, 30], [60, 30, 12]]) {
    const hx = 240, hy = 300, L = 180, truth = [], sf = [], excl = [];
    for (let i = 0; i < count; i++) {
      const ang = ((100 - i * step) * Math.PI) / 180;
      const el = [ang + 2.8, ang + 3.5].map((b) => [hx + Math.cos(b) * 110, hy + Math.sin(b) * 110]);
      truth.push(ang);
      sf.push({ t: i / rate, scores: shaftScores(draw(hx, hy, ang, L, el), hx, hy, L) });
      excl.push(el.map((e) => Math.atan2(e[1] - hy, e[0] - hx)));
    }
    const tr = trackShaft(sf, excl);
    assert.ok(tr.coverage > 0.9, `shaft seen in most frames at ${rate} fps`);
    tr.frames.forEach((f, i) => {
      if (f.angle === null) return;
      const err = Math.abs(((((f.angle - truth[i]) * 180) / Math.PI + 540) % 360) - 180);
      assert.ok(err < 4, `shaft angle within 4 degrees at ${rate} fps (frame ${i} off by ${err.toFixed(1)})`);
    });
  }

  // Club numbers from a tracked shaft on the synthetic face-on swing: the shaft extends the arm line.
  const track = { frames: [], coverage: 1 };
  // Address frames too, so impact can be timed from the shaft.
  for (let t = 0.5; t < 1.0; t += 1 / 30) track.frames.push({ t, angle: Math.PI / 2, conf: 1 });
  for (let t = 1.85; t <= 2.28; t += 1 / 240) {
    const ang = handAngle(t);
    track.frames.push({ t, angle: Math.atan2(Math.cos(ang), -Math.sin(ang)), conf: 1 });
  }
  const withClub = analyzeSwing({ frames, fps, width: W, height: H, setup, ball, shaft: { track, lengthPx: 0.99 * S, fps: 240 } });
  const cm = (k) => withClub.swingMetrics.concat(withClub.ballMetrics).find((x) => x.key === k);
  near(cm('shaftLean').value, 0, 2, 'shaft lean at impact');
  assert.equal(cm('clubSpeed').confidence, 'measured', 'club speed measured from the club');
  // The synthetic swing brakes hard right after impact, so only check a plausible range.
  assert.ok(cm('clubSpeed').value > 40 && cm('clubSpeed').value < 140, `measured club speed in range (${cm('clubSpeed').value})`);
}

rmSync(out, { recursive: true, force: true });
console.log('Swing analysis checks passed.');
