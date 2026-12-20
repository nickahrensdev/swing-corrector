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
  `npx tsc --ignoreConfig src/analysis/analyze.ts --outDir ${out} --module commonjs --target es2022 --skipLibCheck --strict`,
  { stdio: 'inherit' },
);
writeFileSync(`${out}/package.json`, '{"type":"commonjs"}');
const require = createRequire(import.meta.url);
const { analyzeSwing, findSwingWindows } = require(`../${out}/analyze.js`);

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

rmSync(out, { recursive: true, force: true });
console.log('Swing analysis checks passed.');
