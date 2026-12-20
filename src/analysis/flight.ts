import type { FlightModel } from './types';

const MPH_TO_MS = 0.44704;
const M_TO_YD = 1.09361;

const MASS = 0.04593; // kg
const RADIUS = 0.02134; // m
const AREA = Math.PI * RADIUS * RADIUS;
const RHO = 1.225; // kg/m^3, sea level
const G = 9.81;

/**
 * Simple ball-flight model: gravity, drag and Magnus lift from backspin.
 * Coefficients are tuned so typical launch conditions land near published averages
 * (about 275 yd carry for 167 mph / 10.9 deg / 2700 rpm, about 170 yd for a 120 mph 7 iron).
 * There is no side spin: the ball flies straight along its start direction.
 */
export function simulateFlight(opts: {
  ballSpeedMph: number;
  launchDeg: number;
  startDirDeg: number;
  spinRpm: number;
  rollFraction: number;
}): FlightModel {
  const { ballSpeedMph, launchDeg, startDirDeg, spinRpm, rollFraction } = opts;
  const v0 = ballSpeedMph * MPH_TO_MS;
  const la = (launchDeg * Math.PI) / 180;
  const dir = (startDirDeg * Math.PI) / 180;
  const omega = (spinRpm * 2 * Math.PI) / 60;

  // State in meters: z downrange along the start direction, y up.
  let z = 0;
  let y = 0;
  let vz = v0 * Math.cos(la);
  let vy = v0 * Math.sin(la);
  let t = 0;
  const dt = 0.01;
  const path: { z: number; y: number; t: number }[] = [{ z, y, t }];
  let apex = 0;
  let spin = omega;

  while (t < 15) {
    const v = Math.hypot(vz, vy);
    const s = (RADIUS * spin) / Math.max(v, 1);
    const cd = 0.205 + 0.3 * s;
    const cl = Math.min(0.28, 0.09 + 0.9 * s);
    const k = (0.5 * RHO * AREA) / MASS;
    // Drag opposes velocity; lift is perpendicular to velocity (rotated +90 deg in the z-y plane).
    const az = -k * v * (cd * vz + cl * vy);
    const ay = -G + k * v * (cl * vz - cd * vy);
    vz += az * dt;
    vy += ay * dt;
    z += vz * dt;
    y += vy * dt;
    t += dt;
    spin *= 1 - 0.04 * dt; // slow spin decay
    apex = Math.max(apex, y);
    if (y < 0) {
      // Interpolate the landing point.
      const prev = path[path.length - 1];
      const f = prev.y / (prev.y - y);
      z = prev.z + (z - prev.z) * f;
      t = prev.t + dt * f;
      y = 0;
      path.push({ z, y, t });
      break;
    }
    path.push({ z, y, t });
  }

  const carryM = z;
  const carryYd = carryM * M_TO_YD;
  const totalYd = carryYd * (1 + rollFraction);

  // Downsample to keep stored analyses small.
  const step = Math.max(1, Math.floor(path.length / 120));
  const sampled = path.filter((_, i) => i % step === 0 || i === path.length - 1);

  return {
    ballSpeedMph,
    launchDeg,
    startDirDeg,
    spinRpm,
    carryYd,
    totalYd,
    apexYd: apex * M_TO_YD,
    side: sampled.map((p) => ({ x: p.z * M_TO_YD, y: p.y * M_TO_YD })),
    top: sampled.map((p) => ({ x: p.z * Math.cos(dir) * M_TO_YD, y: p.z * Math.sin(dir) * M_TO_YD })),
    path3d: sampled.map((p) => ({ x: p.z * Math.sin(dir), y: p.y, z: p.z * Math.cos(dir), t: p.t })),
  };
}
