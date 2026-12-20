import type { ClubId } from './types';

export type ClubSpec = {
  id: ClubId;
  name: string;
  /** Typical club length, meters. */
  lengthM: number;
  /** Typical ball speed / club speed ratio for a centered strike. */
  smash: number;
  /** Typical launch angle, degrees. */
  launchDeg: number;
  /** Typical backspin, rpm. */
  spinRpm: number;
  /** Share of carry the ball usually rolls on firm fairway. */
  rollFraction: number;
};

export const CLUBS: ClubSpec[] = [
  { id: 'driver', name: 'Driver', lengthM: 1.14, smash: 1.48, launchDeg: 12, spinRpm: 2700, rollFraction: 0.09 },
  { id: '3w', name: '3 wood', lengthM: 1.08, smash: 1.46, launchDeg: 11, spinRpm: 3600, rollFraction: 0.07 },
  { id: 'hybrid', name: 'Hybrid', lengthM: 1.02, smash: 1.42, launchDeg: 13, spinRpm: 4400, rollFraction: 0.05 },
  { id: '5i', name: '5 iron', lengthM: 0.97, smash: 1.38, launchDeg: 12.5, spinRpm: 5300, rollFraction: 0.04 },
  { id: '7i', name: '7 iron', lengthM: 0.94, smash: 1.33, launchDeg: 16, spinRpm: 7000, rollFraction: 0.03 },
  { id: '9i', name: '9 iron', lengthM: 0.91, smash: 1.28, launchDeg: 20.5, spinRpm: 8600, rollFraction: 0.02 },
  { id: 'pw', name: 'Pitching wedge', lengthM: 0.89, smash: 1.23, launchDeg: 24, spinRpm: 9300, rollFraction: 0.015 },
  { id: 'sw', name: 'Sand wedge', lengthM: 0.89, smash: 1.17, launchDeg: 31, spinRpm: 10000, rollFraction: 0.01 },
];

export function club(id: ClubId): ClubSpec {
  return CLUBS.find((c) => c.id === id) ?? CLUBS[0];
}
