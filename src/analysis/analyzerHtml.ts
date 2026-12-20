/**
 * The in-browser analyzer page. It runs MediaPipe Pose Landmarker and pixel-level
 * ball detection on a video, and talks to the app with messages.
 *
 * The same page is used everywhere:
 * - Web: loaded into a hidden iframe (srcdoc), messages via postMessage.
 * - iOS/Android: loaded into a hidden WebView, messages via ReactNativeWebView.
 *
 * Messages in (object): {type:'load', blob} | {type:'load-url', url} | {type:'chunk', data} | {type:'load-chunks', mime}
 *   | {type:'pose', id, start, end, fps, mode:'coarse'|'dense'}
 *   | {type:'ball', id, address, impact, fps, roi, expectedR, faceOn, targetSign}
 *   | {type:'shaft', id, frames:[{t, hx, hy}], lengthPx}  (hands normalized, shaft length in video pixels)
 * Messages out: {type:'ready'} | {type:'loaded', duration, width, height} | {type:'need-bytes'} | {type:'progress', id, value}
 *   | {type:'pose', id, frames, fps} | {type:'ball', id, result} | {type:'shaft', id, frames:[{t, scores}]}
 *   | {type:'error', id, message}
 */
export const MEDIAPIPE_VERSION = '1.5.0';

export const ANALYZER_HTML = String.raw`<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#000">
<video id="v" muted playsinline webkit-playsinline preload="auto" style="width:2px;height:2px;opacity:0.01"></video>
<script type="module">
const MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task';
const video = document.getElementById('v');
const canvas = document.createElement('canvas');
const ctx = canvas.getContext('2d', { willReadFrequently: true });
const tiny = document.createElement('canvas');
tiny.width = 32; tiny.height = 32;
const tctx = tiny.getContext('2d', { willReadFrequently: true });
let mp = null, fileset = null, chunks = [], currentUrl = null;

function send(msg) {
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(msg));
  else window.parent.postMessage(Object.assign({ __swing: true }, msg), '*');
}

async function vision() {
  if (!mp) {
    mp = await import(MP + '/vision_bundle.mjs');
    fileset = await mp.FilesetResolver.forVisionTasks(MP + '/wasm');
  }
  return mp;
}

async function makeLandmarker(mode) {
  const { PoseLandmarker } = await vision();
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: MODEL, delegate },
    runningMode: mode, numPoses: 1,
    minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
  });
  // Some phones never finish starting the GPU version, so give it a time limit and fall back to the CPU.
  try { return await withTimeout(PoseLandmarker.createFromOptions(fileset, opts('GPU')), 45000, 'gpu timeout'); }
  catch (e) {
    return await withTimeout(PoseLandmarker.createFromOptions(fileset, opts('CPU')), 90000,
      'The pose model did not finish loading. Check your internet connection and try again.');
  }
}

function seek(t) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; video.removeEventListener('seeked', finish); resolve(); } };
    video.addEventListener('seeked', finish);
    setTimeout(finish, 1500);
    video.currentTime = Math.min(Math.max(0, t), Math.max(0, video.duration - 0.001));
  });
}

let lastTiny = null;
function isDuplicateFrame() {
  tctx.drawImage(video, 0, 0, 32, 32);
  const d = tctx.getImageData(0, 0, 32, 32).data;
  let diff = 0;
  if (lastTiny) for (let i = 0; i < d.length; i += 4) diff += Math.abs(d[i] - lastTiny[i]) + Math.abs(d[i + 1] - lastTiny[i + 1]);
  const dup = lastTiny !== null && diff / 1024 < 0.6;
  lastTiny = d;
  return dup;
}

function withTimeout(promise, ms, message) {
  return Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms))]);
}

async function openSrc(src) {
  const meta = new Promise((resolve, reject) => {
    video.onloadedmetadata = resolve;
    video.onerror = () => reject(new Error('This video format could not be opened.'));
  });
  video.src = src;
  // iPhones ignore preload, so a video never loads until asked: load it and start it (muted).
  video.load();
  const playing = video.play();
  if (playing && playing.catch) playing.catch(() => {});
  await withTimeout(meta, 30000, 'The video did not open in time. Try a shorter clip.');
  video.pause();
  await seek(0);
}

async function load(blob) {
  if (currentUrl) URL.revokeObjectURL(currentUrl);
  currentUrl = URL.createObjectURL(blob);
  await openSrc(currentUrl);
  send({ type: 'loaded', duration: video.duration, width: video.videoWidth, height: video.videoHeight });
}

// Phones: read the video file straight from disk. If the browser will not let us
// read its pixels, ask the app to send the bytes instead.
async function loadUrl(url) {
  try {
    await openSrc(url);
    tctx.drawImage(video, 0, 0, 32, 32);
    tctx.getImageData(0, 0, 1, 1);
  } catch (e) {
    send({ type: 'need-bytes' });
    return;
  }
  send({ type: 'loaded', duration: video.duration, width: video.videoWidth, height: video.videoHeight });
}

async function posePass(m) {
  const lm = await makeLandmarker(m.mode === 'dense' ? 'VIDEO' : 'IMAGE');
  const frames = [];
  const step = 1 / m.fps;
  const start = Math.max(0, m.start);
  const end = Math.min(video.duration, m.end);
  const total = Math.max(1, Math.round((end - start) / step));
  lastTiny = null;
  let unique = 0;
  for (let i = 0; i <= total; i++) {
    const t = start + i * step;
    await seek(t);
    if (m.mode === 'dense' && isDuplicateFrame()) continue;
    unique++;
    const r = m.mode === 'dense' ? lm.detectForVideo(video, Math.round(t * 1000) + 1) : lm.detect(video);
    const p = r.landmarks && r.landmarks[0];
    frames.push({ t, lm: p ? p.map((q) => ({ x: +q.x.toFixed(4), y: +q.y.toFixed(4), v: +(q.visibility ?? 1).toFixed(2) })) : null });
    if (i % 5 === 0) send({ type: 'progress', id: m.id, value: i / total });
  }
  lm.close();
  const fps = m.mode === 'dense' ? Math.max(1, unique / Math.max(0.001, end - start)) : m.fps;
  send({ type: 'pose', id: m.id, frames, fps });
}

// ---------- ball detection ----------
let scale = 1;
function grab() {
  const long = Math.max(video.videoWidth, video.videoHeight);
  scale = Math.min(1, 960 / long);
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}
function lumAt(d, i) { return (d[i] + d[i + 1] + d[i + 2]) / 3; }
function satAt(d, i) { return Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]); }

function components(mask, W, H, x0, y0, x1, y1) {
  const seen = new Uint8Array(W * H);
  const out = [];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const s = y * W + x;
    if (!mask[s] || seen[s]) continue;
    const stack = [s]; seen[s] = 1;
    let n = 0, sx = 0, sy = 0, minx = x, maxx = x, miny = y, maxy = y;
    while (stack.length) {
      const c = stack.pop();
      const cx = c % W, cy = (c - cx) / W;
      n++; sx += cx; sy += cy;
      if (cx < minx) minx = cx; if (cx > maxx) maxx = cx; if (cy < miny) miny = cy; if (cy > maxy) maxy = cy;
      const nb = [c - 1, c + 1, c - W, c + W];
      for (const q of nb) {
        if (q < 0 || q >= W * H || seen[q] || !mask[q]) continue;
        const qx = q % W;
        if (Math.abs(qx - cx) > 1) continue;
        const qy = (q - qx) / W;
        if (qx < x0 || qx >= x1 || qy < y0 || qy >= y1) continue;
        seen[q] = 1; stack.push(q);
      }
      if (n > 20000) break;
    }
    out.push({ n, x: sx / n, y: sy / n, w: maxx - minx + 1, h: maxy - miny + 1 });
  }
  return out;
}

function brightMask(img, x0, y0, x1, y1, ref) {
  const W = img.width, H = img.height, d = img.data;
  const lums = [];
  for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) lums.push(lumAt(d, (y * W + x) * 4));
  lums.sort((a, b) => a - b);
  const thr = Math.max(150, lums[Math.floor(lums.length * 0.97)] || 200);
  const mask = new Uint8Array(W * H);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = (y * W + x) * 4;
    if (lumAt(d, i) < thr || satAt(d, i) > 60) continue;
    if (ref && Math.abs(lumAt(d, i) - lumAt(ref.data, i)) < 35) continue;
    mask[y * W + x] = 1;
  }
  return mask;
}

function diskLum(img, cx, cy, r) {
  const W = img.width, d = img.data;
  let s = 0, n = 0;
  for (let y = Math.round(cy - r); y <= Math.round(cy + r); y++) for (let x = Math.round(cx - r); x <= Math.round(cx + r); x++) {
    if ((x - cx) ** 2 + (y - cy) ** 2 > r * r || x < 0 || y < 0 || x >= W || y >= img.height) continue;
    s += lumAt(d, (y * W + x) * 4); n++;
  }
  return n ? s / n : 0;
}

async function ballPass(m) {
  const result = { address: null, launchT: null, flight: [] };
  await seek(m.address);
  const ref = grab();
  const W = ref.width, H = ref.height;
  const x0 = Math.max(0, Math.floor(m.roi.x0 * W)), x1 = Math.min(W, Math.ceil(m.roi.x1 * W));
  const y0 = Math.max(0, Math.floor(m.roi.y0 * H)), y1 = Math.min(H, Math.ceil(m.roi.y1 * H));
  const er = Math.max(1.5, m.expectedR * scale);
  const ea = Math.PI * er * er;
  const cands = components(brightMask(ref, x0, y0, x1, y1, null), W, H, x0, y0, x1, y1)
    .filter((c) => c.n > ea * 0.25 && c.n < ea * 5 && c.w / c.h > 0.55 && c.w / c.h < 1.8 && c.n / (c.w * c.h) > 0.45)
    .sort((a, b) => Math.abs(Math.log(a.n / ea)) - Math.abs(Math.log(b.n / ea)));
  if (!cands.length) { send({ type: 'ball', id: m.id, result }); return; }
  const b = cands[0];
  const br = Math.max(1.5, Math.sqrt(b.n / Math.PI));
  result.address = { x: b.x / W, y: b.y / H, r: br / W };
  const baseLum = diskLum(ref, b.x, b.y, br * 0.8);
  const ringLum = (diskLum(ref, b.x, b.y, br * 3) * 9 - baseLum) / 8;

  // When does the ball leave its spot?
  const step = 1 / m.fps;
  let goneCount = 0, prevT = null;
  for (let t = m.impact - 3 * step; t <= m.impact + 8 * step; t += step) {
    await seek(t);
    const img = grab();
    const l = diskLum(img, b.x, b.y, br * 0.8);
    const gone = l < baseLum - 0.5 * Math.max(20, baseLum - ringLum);
    if (gone) { goneCount++; if (goneCount === 1) prevT = t; if (goneCount >= 2) { result.launchT = prevT; break; } }
    else goneCount = 0;
  }
  if (result.launchT === null) { send({ type: 'ball', id: m.id, result }); return; }

  // Look for the ball in the next few frames.
  let last = { x: b.x, y: b.y };
  for (let k = 0; k < 4; k++) {
    const t = result.launchT + k * step;
    await seek(t);
    const img = grab();
    const mask = brightMask(img, 0, 0, W, H, ref);
    const found = components(mask, W, H, 0, 0, W, H).filter((c) => {
      if (c.n < ea * 0.15 || c.n > ea * 25) return false;
      const dx = c.x - last.x, dy = last.y - c.y;
      if (Math.hypot(dx, dy) < br * 2) return false;
      if (m.faceOn) {
        const fwd = dx * m.targetSign;
        if (fwd <= 0) return false;
        const ang = Math.atan2(dy, fwd) * 180 / Math.PI;
        return ang > 0 && ang < 60;
      }
      return dy > 0 && Math.abs(dx) < dy * 1.2;
    }).sort((p, q) => Math.hypot(p.x - last.x, p.y - last.y) - Math.hypot(q.x - last.x, q.y - last.y));
    if (!found.length) break;
    const f = found[0];
    result.flight.push({ t, x: f.x / W, y: f.y / H });
    last = { x: f.x, y: f.y };
  }
  send({ type: 'ball', id: m.id, result });
}

// ---------- club shaft ----------
// For each frame, score 120 directions (3 degrees apart) out from the hands by how much they
// look like a thin line: bright or dark compared with both sides, along the whole shaft.
const SHAFT_BINS = 120;
function shaftScores(img, hx, hy, L) {
  const W = img.width, H = img.height, d = img.data;
  const lum = (x, y) => {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= W || y >= H) return -1;
    const i = (y * W + x) * 4;
    return (d[i] + d[i + 1] + d[i + 2]) / 3;
  };
  const out = new Array(SHAFT_BINS).fill(0);
  for (let b = 0; b < SHAFT_BINS; b++) {
    const a = (b * Math.PI * 2) / SHAFT_BINS;
    const ux = Math.cos(a), uy = Math.sin(a), nx = -uy, ny = ux;
    let best = 0;
    // Small side offsets favor a thin shaft over wide shapes like legs.
    for (const off of [2, 3, 5]) {
      let s = 0, n = 0;
      for (let k = 0; k < 20; k++) {
        const r = L * (0.25 + (0.75 * k) / 19);
        const px = hx + ux * r, py = hy + uy * r;
        const c = lum(px, py), p1 = lum(px + nx * off, py + ny * off), p2 = lum(px - nx * off, py - ny * off);
        if (c < 0 || p1 < 0 || p2 < 0) continue;
        // A ridge (line) differs from both sides; an edge only from one, so subtract the side difference.
        s += Math.abs(2 * c - p1 - p2) / 2 - Math.abs(p1 - p2) / 2;
        n++;
      }
      if (n >= 8) best = Math.max(best, s / n);
    }
    out[b] = +best.toFixed(1);
  }
  return out;
}

async function shaftPass(m) {
  const out = [];
  lastTiny = null;
  for (let i = 0; i < m.frames.length; i++) {
    const f = m.frames[i];
    await seek(f.t);
    if (f.unique && isDuplicateFrame()) continue;
    const img = grab();
    out.push({ t: f.t, scores: shaftScores(img, f.hx * img.width, f.hy * img.height, m.lengthPx * scale) });
    if (i % 5 === 0) send({ type: 'progress', id: m.id, value: i / m.frames.length });
  }
  send({ type: 'shaft', id: m.id, frames: out });
}

async function handle(m) {
  try {
    if (!m || typeof m !== 'object') return;
    if (m.type === 'load') await load(m.blob);
    else if (m.type === 'load-url') await loadUrl(m.url);
    else if (m.type === 'chunk') { const bin = atob(m.data); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); chunks.push(u); }
    else if (m.type === 'load-chunks') { const blob = new Blob(chunks, { type: m.mime || 'video/mp4' }); chunks = []; await load(blob); }
    else if (m.type === 'pose') await posePass(m);
    else if (m.type === 'ball') await ballPass(m);
    else if (m.type === 'shaft') await shaftPass(m);
  } catch (e) {
    send({ type: 'error', id: m && m.id, message: String((e && e.message) || e) });
  }
}

window.__swingHandle = handle;
window.addEventListener('message', (e) => { if (e.data && e.data.__swingIn) handle(e.data); });
vision().then(() => send({ type: 'ready' }), (e) => send({ type: 'error', message: 'Could not load the pose model: ' + ((e && e.message) || e) }));
</script>
</body></html>`;
