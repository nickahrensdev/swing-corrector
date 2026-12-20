import { steepness, type ShaftTrack } from './club';
import { club } from './clubs';
import { simulateFlight } from './flight';
import {
  angleAt,
  dist,
  median,
  midOf,
  one,
  percentile,
  sub,
  tiltFromVertical,
  track,
  type Vec,
} from './geometry';
import {
  LM,
  type BallDetection,
  type Fault,
  type FlightModel,
  type Metric,
  type Phases,
  type Point,
  type PoseFrame,
  type SwingAnalysis,
  type SwingSetup,
} from './types';

const MS_TO_MPH = 2.23694;

// Anthropometric ratios (share of standing height).
const LEG_RATIO = 0.49; // hip joint to ankle, thigh + shank
const SHOULDER_WIDTH_RATIO = 0.23;
const HIP_WIDTH_RATIO = 0.16;

type Tracks = {
  hands: Vec[];
  nose: Vec[];
  shoulderMid: Vec[];
  hipMid: Vec[];
  leadShoulder: Vec[];
  trailShoulder: Vec[];
  leadElbow: Vec[];
  leadWrist: Vec[];
  leadHip: Vec[];
  trailHip: Vec[];
  leadKnee: Vec[];
  leadAnkle: Vec[];
  trailAnkle: Vec[];
};

/**
 * Where the hands are: both wrists weighted by how visible each is. From down the line the lead
 * wrist is often hidden, and the trail wrist alone still says where the grip is.
 */
function handsPick(lm: Point[]): Vec | null {
  const a = lm[LM.leftWrist];
  const b = lm[LM.rightWrist];
  const wa = Math.max(0, a.v);
  const wb = Math.max(0, b.v);
  if (Math.max(wa, wb) < 0.05) return null;
  return { x: (a.x * wa + b.x * wb) / (wa + wb), y: (a.y * wa + b.y * wb) / (wa + wb) };
}

function buildTracks(frames: PoseFrame[], w: number, h: number, setup: SwingSetup): Tracks {
  const rightHanded = setup.handedness === 'right';
  const lead = (l: number, r: number) => (rightHanded ? l : r);
  const trail = (l: number, r: number) => (rightHanded ? r : l);
  return {
    hands: track(frames, handsPick, w, h, 1),
    nose: track(frames, one(LM.nose), w, h, 1),
    shoulderMid: track(frames, midOf(LM.leftShoulder, LM.rightShoulder), w, h, 1),
    hipMid: track(frames, midOf(LM.leftHip, LM.rightHip), w, h, 1),
    leadShoulder: track(frames, one(lead(LM.leftShoulder, LM.rightShoulder)), w, h, 1),
    trailShoulder: track(frames, one(trail(LM.leftShoulder, LM.rightShoulder)), w, h, 1),
    leadElbow: track(frames, one(lead(LM.leftElbow, LM.rightElbow), 0.2), w, h, 1),
    leadWrist: track(frames, one(lead(LM.leftWrist, LM.rightWrist), 0.2), w, h, 1),
    leadHip: track(frames, one(lead(LM.leftHip, LM.rightHip)), w, h, 1),
    trailHip: track(frames, one(trail(LM.leftHip, LM.rightHip)), w, h, 1),
    leadKnee: track(frames, one(lead(LM.leftKnee, LM.rightKnee)), w, h, 1),
    leadAnkle: track(frames, one(lead(LM.leftAnkle, LM.rightAnkle)), w, h, 2),
    trailAnkle: track(frames, one(trail(LM.leftAnkle, LM.rightAnkle)), w, h, 2),
  };
}

/** Pixels per meter at the golfer, from leg length and the golfer's height. */
export function pixelsPerMeter(frames: PoseFrame[], w: number, h: number, heightM: number): number {
  const legs: number[] = [];
  for (const f of frames) {
    if (!f.lm) continue;
    for (const [hip, knee, ankle] of [
      [LM.leftHip, LM.leftKnee, LM.leftAnkle],
      [LM.rightHip, LM.rightKnee, LM.rightAnkle],
    ]) {
      const a = f.lm[hip];
      const b = f.lm[knee];
      const c = f.lm[ankle];
      if (a.v < 0.5 || b.v < 0.5 || c.v < 0.5) continue;
      const pa = { x: a.x * w, y: a.y * h };
      const pb = { x: b.x * w, y: b.y * h };
      const pc = { x: c.x * w, y: c.y * h };
      legs.push(dist(pa, pb) + dist(pb, pc));
    }
  }
  const leg = percentile(legs, 85);
  if (!Number.isFinite(leg) || leg <= 0) return h / (heightM * 1.15);
  return leg / (LEG_RATIO * heightM);
}

function speeds(path: Vec[], fps: number, pxPerM: number): number[] {
  return path.map((p, i) => {
    const a = path[Math.max(0, i - 1)];
    const b = path[Math.min(path.length - 1, i + 1)];
    const dt = (Math.min(path.length - 1, i + 1) - Math.max(0, i - 1)) / fps;
    return dt > 0 ? dist(a, b) / pxPerM / dt : 0;
  });
}

/** Finds address, takeaway, top, impact and finish from the hand path. Returns frame indices. */
export function detectPhases(
  frames: PoseFrame[],
  hands: Vec[],
  fps: number,
  pxPerM: number,
): Record<keyof Phases, number> {
  const n = frames.length;
  const v = speeds(hands, fps, pxPerM);
  const sec = (s: number) => Math.max(1, Math.round(s * fps));

  // The fastest hand speed happens in the downswing, just before impact.
  let peak = 0;
  for (let i = 1; i < n; i++) if (v[i] > v[peak]) peak = i;

  // Top: highest hands (smallest y) in the 1.5 s before the peak.
  let top = peak;
  for (let i = peak; i >= Math.max(0, peak - sec(1.5)); i--) if (hands[i].y < hands[top].y) top = i;

  // Address position: where the hands rest before the swing (median over a window well before the top).
  // This does not depend on a speed threshold, so it holds up on small or shaky videos where pose jitter
  // looks like motion.
  const restFrom = Math.max(0, top - sec(2.0));
  const restTo = Math.max(restFrom + 1, top - sec(0.9));
  const restX = median(hands.slice(restFrom, restTo).map((p) => p.x));
  const restY = median(hands.slice(restFrom, restTo).map((p) => p.y));
  const rest = Number.isFinite(restX) ? { x: restX, y: restY } : hands[0];
  const reach = Math.max(1, dist(rest, hands[top]));

  // Takeaway: the last moment before the top when the hands were still near the address position.
  let takeaway = 0;
  for (let i = top; i >= 0; i--) {
    if (dist(hands[i], rest) < 0.08 * reach) {
      takeaway = i;
      break;
    }
  }
  const address = Math.max(0, takeaway - sec(0.1));

  // Impact: hands lowest (largest y) shortly after the top, near the speed peak.
  let impact = Math.min(n - 1, peak);
  const end = Math.min(n - 1, top + sec(0.6));
  for (let i = top + 1; i <= end; i++) if (hands[i].y > hands[impact].y) impact = i;
  // Prefer the frame closest to the address hand height once the hands have come down.
  let best = impact;
  for (let i = top + 1; i <= end; i++) {
    if (Math.abs(hands[i].y - hands[address].y) < Math.abs(hands[best].y - hands[address].y)) best = i;
  }
  if (Math.abs(best - impact) <= sec(0.05)) impact = best;

  // Finish: highest hands within 1.5 s after impact.
  let finish = impact;
  for (let i = impact; i <= Math.min(n - 1, impact + sec(1.5)); i++) if (hands[i].y < hands[finish].y) finish = i;

  return { address, takeaway, top, impact, finish };
}

function metric(
  key: string,
  label: string,
  value: number | null,
  unit: string,
  confidence: Metric['confidence'],
  help: string,
  target?: [number, number],
): Metric {
  const v = value === null || !Number.isFinite(value) ? null : value;
  return { key, label, value: v, unit, confidence, help, target };
}

/**
 * Turns pose frames (and optional ball detections) into a full swing analysis.
 * Times in `frames` are seconds in the source video.
 */
export function analyzeSwing(input: {
  frames: PoseFrame[];
  fps: number;
  width: number;
  height: number;
  setup: SwingSetup;
  ball?: BallDetection;
  shaft?: { track: ShaftTrack; lengthPx: number; fps: number };
}): SwingAnalysis {
  const { frames, fps, width: w, height: h, setup } = input;
  const withPose = frames.filter((f) => f.lm).length;
  if (frames.length < fps * 0.8 || withPose < frames.length * 0.5) {
    throw new Error('Could not find a golfer clearly enough in this clip. Try a steadier camera with your whole body in frame.');
  }

  const pxPerM = pixelsPerMeter(frames, w, h, setup.heightM);
  const T = buildTracks(frames, w, h, setup);
  const idx = detectPhases(frames, T.hands, fps, pxPerM);
  const time = (i: number) => frames[i].t;
  const phases: Phases = {
    address: time(idx.address),
    takeaway: time(idx.takeaway),
    top: time(idx.top),
    impact: time(idx.impact),
    finish: time(idx.finish),
  };
  const spec = club(setup.club);
  const faceOn = setup.view === 'face-on';
  const cm = (px: number) => (px / pxPerM) * 100;

  // --- Timing ---
  const back = phases.top - phases.takeaway;
  const down = phases.impact - phases.top;
  const tempo = down > 0 ? back / down : null;

  // --- Speed ---
  const handV = speeds(T.hands, fps, pxPerM);
  let peakHand = 0;
  for (let i = idx.top; i <= Math.min(frames.length - 1, idx.impact + 1); i++) peakHand = Math.max(peakHand, handV[i]);
  // Club head travels on a longer radius than the hands; scale by club length (driver about 4.6x).
  const clubFactor = 4.6 * Math.sqrt(spec.lengthM / 1.14);
  const rawClub = peakHand * MS_TO_MPH * clubFactor;
  const clubSpeed = rawClub > 0 ? Math.min(135, Math.max(35, rawClub)) : null;

  // --- Body positions ---
  const at = (arr: Vec[], i: number) => arr[i];
  const headMove = sub(at(T.nose, idx.impact), at(T.nose, idx.address));
  const shoulderW = (i: number) => dist(T.leadShoulder[i], T.trailShoulder[i]);
  const hipW = (i: number) => dist(T.leadHip[i], T.trailHip[i]);

  // Rotation from how wide the shoulders and hips look. Face-on: width shrinks as you turn.
  // Down the line: width grows as you turn.
  const turnFrom = (wNow: number, wAddress: number, fullWidthPx: number) => {
    if (faceOn) {
      const ref = Math.max(wAddress, 1);
      return (Math.acos(Math.max(-1, Math.min(1, wNow / ref))) * 180) / Math.PI;
    }
    return (Math.asin(Math.max(0, Math.min(1, wNow / fullWidthPx))) * 180) / Math.PI;
  };
  const shoulderTurn = turnFrom(shoulderW(idx.top), shoulderW(idx.address), SHOULDER_WIDTH_RATIO * setup.heightM * pxPerM);
  const hipTurn = turnFrom(hipW(idx.top), hipW(idx.address), HIP_WIDTH_RATIO * setup.heightM * pxPerM);

  const spine = (i: number) => tiltFromVertical(T.hipMid[i], T.shoulderMid[i]);
  // Make tilt positive "away from target" (face-on) or "toward the ball" (down the line).
  const targetSign = Math.sign(T.leadShoulder[idx.address].x - T.trailShoulder[idx.address].x) || 1;
  const ballSign = Math.sign(T.hands[idx.address].x - T.hipMid[idx.address].x) || 1;
  const spineSign = faceOn ? -targetSign : ballSign;
  const spineAddress = spine(idx.address) * spineSign;
  const spineImpact = spine(idx.impact) * spineSign;

  // Only trust the lead arm angle when the arm is clearly visible and not pointing at the camera
  // (foreshortened arms look bent in 2D).
  const leadVis = (i: number) => {
    const lm = frames[i].lm;
    if (!lm) return 0;
    const ids = setup.handedness === 'right' ? [LM.leftShoulder, LM.leftElbow, LM.leftWrist] : [LM.rightShoulder, LM.rightElbow, LM.rightWrist];
    return Math.min(...ids.map((k) => lm[k].v));
  };
  const armLen = (i: number) => dist(T.leadShoulder[i], T.leadWrist[i]);
  const armUsable = leadVis(idx.top) >= 0.5 && leadVis(idx.address) >= 0.5 && armLen(idx.top) >= 0.75 * armLen(idx.address);
  const leadArmTop = armUsable ? angleAt(T.leadShoulder[idx.top], T.leadElbow[idx.top], T.leadWrist[idx.top]) : NaN;
  const kneeAddress = 180 - angleAt(T.leadHip[idx.address], T.leadKnee[idx.address], T.leadAnkle[idx.address]);

  const hipShift = (i: number) => (T.hipMid[i].x - T.hipMid[idx.address].x) * (faceOn ? targetSign : ballSign);
  const swayTop = cm(hipShift(idx.top));
  const slideImpact = cm(hipShift(idx.impact));

  // Where the hips finish between the feet (0 = over trail foot, 1 = over lead foot).
  const lf = T.leadAnkle[idx.finish].x;
  const tf = T.trailAnkle[idx.finish].x;
  const finishBalance = Math.abs(lf - tf) > 1 ? (T.hipMid[idx.finish].x - tf) / (lf - tf) : null;

  const swingMetrics: Metric[] = [
    metric('tempo', 'Tempo', tempo, ':1', 'measured', 'Backswing time divided by downswing time. Many good players are near 3:1.', [2.6, 3.4]),
    metric('backswing', 'Backswing time', back, 's', 'measured', 'From the club starting back to the top.', [0.7, 1.05]),
    metric('downswing', 'Downswing time', down, 's', 'measured', 'From the top to impact.', [0.22, 0.36]),
    metric('handSpeed', 'Peak hand speed', peakHand * MS_TO_MPH, 'mph', 'measured', 'Fastest the hands move in the downswing. The scale comes from your height, so a wrong height skews it.', [15, 30]),
    metric('shoulderTurn', 'Shoulder turn at top', shoulderTurn, '°', 'estimated', 'Worked out from how wide your shoulders look on camera. A 2D guess at a 3D rotation, and only fair when the camera is square to you (face-on) or straight behind you (down the line).', [75, 105]),
    metric('hipTurn', 'Hip turn at top', hipTurn, '°', 'estimated', 'Worked out from how wide your hips look on camera.', [30, 55]),
    metric('xFactor', 'X-factor', shoulderTurn - hipTurn, '°', 'estimated', 'Shoulder turn minus hip turn at the top.', [30, 55]),
    metric('leadArm', 'Lead arm at top', leadArmTop, '°', 'measured', armUsable ? 'Elbow angle of your lead arm at the top. 180° is straight. Camera angle can make a straight arm look bent.' : 'Not measured: your lead arm was hidden or pointing at the camera at the top, so its angle could not be read reliably.', [155, 180]),
    metric('headSway', 'Head movement (side)', cm(Math.abs(headMove.x)), 'cm', 'measured', 'How far your head moved sideways from address to impact.', [0, 8]),
    metric('headDip', 'Head movement (up/down)', cm(headMove.y), 'cm', 'measured', 'Positive means your head dropped by impact, negative means it rose.', [-5, 5]),
    metric('spineAddress', faceOn ? 'Spine tilt at address' : 'Forward bend at address', spineAddress, '°', 'measured', faceOn ? 'Tilt of your spine away from the target at setup.' : 'How far you bend toward the ball at setup.', faceOn ? [3, 15] : [28, 45]),
    metric('spineChange', faceOn ? 'Spine tilt change at impact' : 'Posture change at impact', spineImpact - spineAddress, '°', 'measured', faceOn ? 'Extra tilt away from the target at impact compared with setup.' : 'Negative means you stood up through impact (early extension).', faceOn ? [5, 25] : [-6, 4]),
    metric('kneeFlex', 'Lead knee flex at address', kneeAddress, '°', 'measured', 'How much your lead knee bends at setup.', [12, 35]),
  ];
  if (faceOn) {
    swingMetrics.push(
      metric('swayTop', 'Hip sway at top', -swayTop, 'cm', 'measured', 'How far your hips slid away from the target in the backswing.', [-3, 8]),
      metric('slideImpact', 'Hip slide at impact', slideImpact, 'cm', 'measured', 'How far your hips moved toward the target by impact.', [4, 15]),
      metric('finishBalance', 'Finish over lead foot', finishBalance === null ? null : finishBalance * 100, '%', 'measured', 'Where your hips end up between your feet. 100% is right over the lead foot.', [80, 115]),
    );
  } else {
    swingMetrics.push(
      metric('earlyExt', 'Hips toward ball at impact', slideImpact, 'cm', 'measured', 'Hips moving toward the ball through impact (early extension). Less is better.', [-4, 5]),
    );
  }

  // --- Club shaft (only when the shaft was seen well enough) ---
  const clubInfo = input.shaft ? clubMetrics(input.shaft, frames, T, idx, phases, { faceOn, targetSign, pxPerM, w, h }) : null;
  if (clubInfo) swingMetrics.push(...clubInfo.metrics);
  const measuredClubSpeed = clubInfo?.clubSpeed ?? null;

  // --- Ball ---
  const ball: BallDetection = input.ball ?? { address: null, launchT: null, flight: [] };
  let launchDeg = spec.launchDeg;
  let launchConf: Metric['confidence'] = 'estimated';
  const bestClubSpeed = measuredClubSpeed ?? clubSpeed;
  let ballSpeed = bestClubSpeed !== null ? bestClubSpeed * spec.smash : null;
  let ballSpeedConf: Metric['confidence'] = 'estimated';
  if (ball.address && ball.flight.length) {
    const b0 = { x: ball.address.x * w, y: ball.address.y * h };
    const first = ball.flight[0];
    const p1 = { x: first.x * w, y: first.y * h };
    const dx = (p1.x - b0.x) * (faceOn ? targetSign : 1);
    const dy = b0.y - p1.y;
    if (faceOn && dx > 0) {
      const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (ang > 2 && ang < 50) {
        launchDeg = ang;
        launchConf = 'measured';
      }
    }
    if (ball.flight.length >= 2 && faceOn) {
      const a = ball.flight[0];
      const b = ball.flight[ball.flight.length - 1];
      const dt = b.t - a.t;
      const meters = dist({ x: a.x * w, y: a.y * h }, { x: b.x * w, y: b.y * h }) / pxPerM;
      const mph = dt > 0 ? (meters / dt) * MS_TO_MPH : 0;
      if (mph > 30 && mph < 200) {
        ballSpeed = mph;
        ballSpeedConf = 'measured';
      }
    }
  }

  const flight: FlightModel = simulateFlight({
    ballSpeedMph: ballSpeed ?? 0,
    launchDeg,
    startDirDeg: 0,
    spinRpm: spec.spinRpm,
    rollFraction: spec.rollFraction,
  });

  // A swing with no ball found, or a ball that never left its spot, is a practice swing.
  // Then only project the shot from the swing (how far, flying straight) and label it as a projection.
  const ballDetected = !!ball.address && ball.launchT !== null;
  const projectedMetrics: Metric[] = [
    metric('clubSpeed', 'Club speed', bestClubSpeed, 'mph', measuredClubSpeed !== null ? 'measured' : 'projected', measuredClubSpeed !== null ? 'Measured from the tracked club head moving between frames around impact.' : 'Estimated from your hand speed and the club length.'),
    metric('carry', 'Projected carry', ballSpeed ? flight.carryYd : null, 'yd', 'projected', `How far this swing would carry with a centered strike, typical launch and spin for a ${spec.name.toLowerCase()}, no wind. A rough guess: with a driver it can be off by 25 to 40 yards.`),
    metric('total', 'Projected total', ballSpeed ? flight.totalYd : null, 'yd', 'projected', 'Projected carry plus typical roll for this club.'),
    metric('apex', 'Projected peak height', ballSpeed ? flight.apexYd : null, 'yd', 'projected', 'Highest point of the projected flight.'),
  ];
  const ballMetrics: Metric[] = !ballDetected ? projectedMetrics : [
    metric('clubSpeed', 'Club speed', bestClubSpeed, 'mph', measuredClubSpeed !== null ? 'measured' : 'estimated', measuredClubSpeed !== null ? 'Measured from the tracked club head moving between frames around impact.' : 'Estimated from your hand speed and the club length. Film in slow motion face-on and the app tries to measure it from the club itself.'),
    metric('ballSpeed', 'Ball speed', ballSpeed, 'mph', ballSpeedConf, ballSpeedConf === 'measured' ? 'Measured from the ball moving between frames right after impact.' : `Club speed times a typical smash factor of ${spec.smash.toFixed(2)} for a ${spec.name.toLowerCase()}. Assumes a centered strike.`),
    metric('smash', 'Smash factor', ballSpeed && bestClubSpeed ? ballSpeed / bestClubSpeed : null, '', ballSpeedConf === 'measured' && measuredClubSpeed !== null ? 'measured' : 'estimated', 'Ball speed divided by club speed.'),
    metric('launch', 'Launch angle', launchDeg, '°', launchConf, launchConf === 'measured' ? 'Measured from the ball leaving its spot in the face-on view.' : `Typical launch for a ${spec.name.toLowerCase()}. The ball was not seen clearly in flight.`),
    metric('spin', 'Backspin', spec.spinRpm, 'rpm', 'estimated', 'Typical spin for this club. A phone camera cannot measure spin.'),
    metric('carry', 'Carry', ballSpeed ? flight.carryYd : null, 'yd', 'estimated', 'From a ball-flight model using the speed, launch and spin above, with no wind, at sea level.'),
    metric('total', 'Total', ballSpeed ? flight.totalYd : null, 'yd', 'estimated', 'Carry plus typical roll for this club.'),
    metric('apex', 'Peak height', ballSpeed ? flight.apexYd : null, 'yd', 'estimated', 'Highest point of the modeled flight.'),
  ];

  // --- Tracer and hand path ---
  const ballPos = ball.address
    ? { x: ball.address.x * w, y: ball.address.y * h }
    : guessBallPosition(T, idx.address, faceOn, spec.id);
  const tracer = ballSpeed ? projectTracer(flight, ballPos, { w, h, pxPerM, faceOn, targetSign }, phases.impact) : [];
  const handPath: SwingAnalysis['handPath'] = [];
  for (let i = idx.address; i <= idx.finish; i++) {
    handPath.push({ x: T.hands[i].x / w, y: T.hands[i].y / h, t: frames[i].t });
  }

  const faults = findFaults(swingMetrics, setup);
  if (clubInfo?.fault) faults.unshift(clubInfo.fault);
  if (faults.length > 1) {
    const i = faults.findIndex((f) => f.title === 'Nothing big stands out');
    if (i >= 0) faults.splice(i, 1);
  }

  return {
    version: 1,
    fps,
    width: w,
    height: h,
    frames,
    phases,
    swingMetrics,
    ballMetrics,
    ball,
    ballDetected,
    flight,
    tracer,
    handPath,
    faults,
    pxPerM,
    club: clubInfo?.club,
  };
}

/** Hands position (pixels) at time t, interpolated from the pose frames. */
function handsAt(frames: PoseFrame[], hands: Vec[], t: number): Vec {
  let i = 0;
  while (i < frames.length - 1 && frames[i + 1].t <= t) i++;
  const j = Math.min(frames.length - 1, i + 1);
  const f = frames[j].t > frames[i].t ? Math.max(0, Math.min(1, (t - frames[i].t) / (frames[j].t - frames[i].t))) : 0;
  return { x: hands[i].x + (hands[j].x - hands[i].x) * f, y: hands[i].y + (hands[j].y - hands[i].y) * f };
}

/** Swing plane, shaft lean and club head speed from the tracked shaft. */
function clubMetrics(
  shaft: { track: ShaftTrack; lengthPx: number; fps: number },
  frames: PoseFrame[],
  T: Tracks,
  idx: Record<keyof Phases, number>,
  phases: Phases,
  cam: { faceOn: boolean; targetSign: number; pxPerM: number; w: number; h: number },
): { metrics: Metric[]; clubSpeed: number | null; fault: Fault | null; club: NonNullable<SwingAnalysis['club']> } | null {
  const { faceOn, targetSign, pxPerM, w, h } = cam;
  const tr = shaft.track.frames;
  const head: { t: number; x: number; y: number }[] = [];
  for (const f of tr) {
    if (f.angle === null) continue;
    const hp = handsAt(frames, T.hands, f.t);
    head.push({ t: f.t, x: (hp.x + Math.cos(f.angle) * shaft.lengthPx) / w, y: (hp.y + Math.sin(f.angle) * shaft.lengthPx) / h });
  }
  const club = {
    coverage: shaft.track.coverage,
    lengthPx: shaft.lengthPx,
    frames: tr.map((f) => ({ t: f.t, angle: f.angle })),
    head,
    fps: shaft.fps,
  };
  if (shaft.track.coverage < 0.35) return { metrics: [], clubSpeed: null, fault: null, club };

  // Closest tracked frame to a time, within a tolerance.
  const near = (t: number, tol: number) => {
    let best: (typeof tr)[number] | null = null;
    for (const f of tr) if (f.angle !== null && Math.abs(f.t - t) <= tol && (!best || Math.abs(f.t - t) < Math.abs(best.t - t))) best = f;
    return best;
  };
  const metrics: Metric[] = [];
  let fault: Fault | null = null;
  let clubSpeed: number | null = null;

  // With the club tracked, impact is when the shaft comes back to where it was at address
  // (finer than the hands alone, especially in slow motion).
  let impactT = phases.impact;
  const addrShaft = near(phases.address, 0.1);
  if (addrShaft?.angle != null) {
    let best = Infinity;
    for (const f of tr) {
      if (f.angle === null || f.t < phases.top || f.t > phases.impact + 0.05) continue;
      const d = Math.abs(((((f.angle - addrShaft.angle) * 180) / Math.PI + 540) % 360) - 180);
      if (d < best) {
        best = d;
        impactT = f.t;
      }
    }
  }

  if (faceOn) {
    // Shaft lean at impact: positive when the hands are ahead of the club head, toward the target.
    const imp = near(impactT, 0.02);
    if (imp?.angle != null) {
      const up = { x: -Math.cos(imp.angle), y: -Math.sin(imp.angle) }; // club head to hands
      const lean = (Math.atan2(up.x * targetSign, -up.y) * 180) / Math.PI;
      if (Math.abs(lean) < 45) {
        metrics.push(metric('shaftLean', 'Shaft lean at impact', lean, '°', 'measured', 'How far the shaft leans toward the target at impact, from the tracked club. Positive means hands ahead of the ball.', [0, 15]));
      }
    }
    // Club head speed straight from the club, only with slow-motion video.
    if (shaft.fps >= 100) {
      const around = head.filter((p) => Math.abs(p.t - impactT) <= 1.6 / shaft.fps).sort((a, b) => a.t - b.t);
      const speeds: number[] = [];
      for (let i = 1; i < around.length; i++) {
        const dt = around[i].t - around[i - 1].t;
        if (dt <= 0) continue;
        const d = Math.hypot((around[i].x - around[i - 1].x) * w, (around[i].y - around[i - 1].y) * h) / pxPerM;
        speeds.push((d / dt) * MS_TO_MPH);
      }
      const v = median(speeds);
      if (Number.isFinite(v) && v > 40 && v < 140) clubSpeed = v;
    }
  } else {
    // Swing plane: compare the shaft at hip height in the downswing with the shaft at address.
    const addr = near(phases.address, 0.1);
    let delivery = idx.impact;
    for (let i = idx.top; i <= idx.impact; i++) {
      if (T.hands[i].y >= T.hipMid[i].y) {
        delivery = i;
        break;
      }
    }
    const del = near(frames[delivery].t, 0.05);
    if (addr?.angle != null && del?.angle != null) {
      const planeAddress = steepness(addr.angle);
      const diff = steepness(del.angle) - planeAddress;
      metrics.push(metric('shaftPlane', 'Shaft plane at address', planeAddress, '°', 'measured', 'Angle of the shaft from the ground at setup, from the tracked club.'));
      metrics.push(
        metric('downswingPlane', 'Downswing plane', diff, '°', 'measured', 'Shaft angle at hip height in the downswing compared with setup. Positive is steeper (over the top, tends toward an out-to-in path); negative is shallower (from the inside, tends toward in-to-out).', [-6, 6]),
      );
      if (diff > 8) fault = { title: 'Over the top', detail: `Your shaft was about ${Math.round(diff)}° steeper than at setup coming down, which tends to cut across the ball from out to in.`, severity: 'warn' };
      else if (diff < -10) fault = { title: 'Stuck from the inside', detail: `Your shaft was about ${Math.round(-diff)}° flatter than at setup coming down, which tends toward an in-to-out path, pushes and hooks.`, severity: 'info' };
    }
  }
  return { metrics, clubSpeed, fault, club };
}

function guessBallPosition(T: Tracks, i: number, faceOn: boolean, clubId: string): Vec {
  const lead = T.leadAnkle[i];
  const trail = T.trailAnkle[i];
  const groundY = Math.max(lead.y, trail.y);
  if (faceOn) {
    // Driver is played off the lead heel; shorter clubs move toward the middle of the stance.
    const f = clubId === 'driver' ? 0.85 : clubId === '3w' || clubId === 'hybrid' ? 0.7 : 0.55;
    const x = trail.x + (lead.x - trail.x) * f;
    return { x, y: groundY };
  }
  return { x: T.hands[i].x, y: groundY };
}

/**
 * Projects the modeled 3D flight onto the video with a simple pinhole camera,
 * anchored at the ball position. Camera distance comes from the pixel scale.
 */
function projectTracer(
  flight: FlightModel,
  ball: Vec,
  cam: { w: number; h: number; pxPerM: number; faceOn: boolean; targetSign: number },
  impactT: number,
): SwingAnalysis['tracer'] {
  const { w, h, pxPerM, faceOn, targetSign } = cam;
  // Phone main cameras cover about 68 degrees across the long side.
  const f = Math.max(w, h) / 2 / Math.tan((34 * Math.PI) / 180);
  const D = f / pxPerM; // camera to golfer, meters
  const cx = w / 2;
  const cy = h / 2;
  const out: SwingAnalysis['tracer'] = [];
  // Face-on, the ball crosses the frame in a few hundredths of a second, so sample the start finely.
  const pts = faceOn ? densify(flight.path3d, 0.004) : flight.path3d;
  for (const p of pts) {
    let u: number;
    let v: number;
    if (faceOn) {
      // Ball flies across the frame; depth stays roughly D.
      const depth = D + p.x;
      u = ball.x + (targetSign * f * p.z) / depth;
      v = ball.y - (f * p.y) / depth;
    } else {
      // Ball flies away from the camera toward the vanishing point.
      const depth = D + p.z;
      const lateral0 = ((ball.x - cx) * D) / f;
      const height0 = ((ball.y - cy) * D) / f; // camera height above ground
      u = cx + (f * (lateral0 + p.x)) / depth;
      v = cy + (f * (height0 - p.y)) / depth;
    }
    out.push({ x: u / w, y: v / h, t: impactT + p.t });
    if (faceOn && (u < -w || u > 2 * w || v < -h)) break;
  }
  return out;
}

function densify(path: FlightModel['path3d'], dt: number): FlightModel['path3d'] {
  const out: FlightModel['path3d'] = [];
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i];
    const b = path[i + 1];
    const steps = Math.max(1, Math.ceil((b.t - a.t) / dt));
    for (let k = 0; k < steps; k++) {
      const f = k / steps;
      out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f, t: a.t + (b.t - a.t) * f });
    }
  }
  if (path.length) out.push(path[path.length - 1]);
  return out;
}

function findFaults(metrics: Metric[], setup: SwingSetup): Fault[] {
  const m = (k: string) => metrics.find((x) => x.key === k)?.value ?? null;
  const faults: Fault[] = [];
  const tempo = m('tempo');
  if (tempo !== null) {
    if (tempo < 2.3) faults.push({ title: 'Quick backswing', detail: `Your tempo is ${tempo.toFixed(1)}:1. Try a slower, fuller backswing so the ratio moves toward 3:1.`, severity: 'warn' });
    else if (tempo > 4) faults.push({ title: 'Slow transition', detail: `Your tempo is ${tempo.toFixed(1)}:1. The backswing is long compared with the downswing; try a smoother, quicker takeaway.`, severity: 'info' });
  }
  const sway = m('headSway');
  if (sway !== null && sway > 10) faults.push({ title: 'Head moving sideways', detail: `Your head moved about ${sway.toFixed(0)} cm sideways by impact. A steadier head usually means more solid contact.`, severity: 'warn' });
  const dip = m('headDip');
  if (dip !== null && dip > 6) faults.push({ title: 'Head dipping', detail: `Your head dropped about ${dip.toFixed(0)} cm into impact, which can lead to fat shots.`, severity: 'warn' });
  if (dip !== null && dip < -6) faults.push({ title: 'Standing up', detail: `Your head rose about ${Math.abs(dip).toFixed(0)} cm by impact, which can lead to thin shots.`, severity: 'warn' });
  const arm = m('leadArm');
  if (arm !== null && arm < 145) faults.push({ title: 'Bent lead arm at the top', detail: `Your lead arm looks about ${arm.toFixed(0)}° at the top. A straighter lead arm keeps the swing wider.`, severity: 'info' });
  const turn = m('shoulderTurn');
  if (turn !== null && turn < 70) faults.push({ title: 'Short shoulder turn', detail: `Your shoulders turned about ${turn.toFixed(0)}°. A fuller turn can add speed.`, severity: 'info' });
  if (setup.view === 'face-on') {
    const swayTop = m('swayTop');
    if (swayTop !== null && swayTop < -6) faults.push({ title: 'Hip sway', detail: `Your hips slid about ${Math.abs(swayTop).toFixed(0)} cm away from the target in the backswing. Try turning around your trail hip instead.`, severity: 'warn' });
    const slide = m('slideImpact');
    if (slide !== null && slide < 2) faults.push({ title: 'Hanging back', detail: 'Your hips did not shift toward the target by impact. Try getting your weight onto your lead side earlier.', severity: 'warn' });
    const bal = m('finishBalance');
    if (bal !== null && bal < 70) faults.push({ title: 'Finish on the back foot', detail: 'Your hips finished closer to your trail foot. Aim to hold a balanced finish over your lead foot.', severity: 'info' });
  } else {
    const ee = m('earlyExt');
    if (ee !== null && ee > 6) faults.push({ title: 'Early extension', detail: `Your hips moved about ${ee.toFixed(0)} cm toward the ball through impact. Try keeping your posture and turning your hips behind you.`, severity: 'warn' });
    const pc = m('spineChange');
    if (pc !== null && pc < -8) faults.push({ title: 'Losing posture', detail: `You stood up about ${Math.abs(pc).toFixed(0)}° through impact.`, severity: 'warn' });
  }
  if (!faults.length) faults.push({ title: 'Nothing big stands out', detail: 'Your numbers are within common ranges for this clip.', severity: 'info' });
  return faults;
}

/**
 * Finds separate swings in a long recording from a coarse pose pass.
 * Returns time windows (seconds) around each fast hand movement.
 */
export function findSwingWindows(
  frames: PoseFrame[],
  fps: number,
  w: number,
  h: number,
  heightM: number,
  duration: number,
  wholeClipIfNone = true,
): { start: number; end: number; peak: number }[] {
  if (!frames.length) return wholeClipIfNone ? [{ start: 0, end: duration, peak: duration / 2 }] : [];
  const pxPerM = pixelsPerMeter(frames, w, h, heightM);
  const hands = track(frames, handsPick, w, h, 0);
  const v = speeds(hands, fps, pxPerM);
  // Low enough to catch short swings sampled at only a few frames a second; anything that turns out
  // too slow for a swing is dropped after the full analysis.
  const threshold = Math.max(1.8, median(v) * 6);
  const peaks: number[] = [];
  for (let i = 1; i < v.length - 1; i++) {
    if (v[i] >= threshold && v[i] >= v[i - 1] && v[i] >= v[i + 1]) {
      const t = frames[i].t;
      const last = peaks[peaks.length - 1];
      if (last !== undefined && t - frames[last].t < 3) {
        if (v[i] > v[last]) peaks[peaks.length - 1] = i;
      } else peaks.push(i);
    }
  }
  if (!peaks.length) return wholeClipIfNone ? [{ start: 0, end: duration, peak: duration / 2 }] : [];
  return peaks.map((i) => {
    const t = frames[i].t;
    return { start: Math.max(0, t - 2.6), end: Math.min(duration, t + 2.0), peak: t };
  });
}
