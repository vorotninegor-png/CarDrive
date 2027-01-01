import { Vector3 } from 'three';
import { G } from './dynamics';

export const JUMP_LIP = .42;
export const JUMP_LANDING = .49;
export const JUMP_RUNOUT = .70;
export const CAR_HEIGHT = .11;

export interface JumpAngles { launch: number; landing: number }
const stockAngles: JumpAngles = { launch: Math.atan(.045) * 180 / Math.PI, landing: 0 };

function ease(x: number) {
  const t = Math.max(0, Math.min(1, x));
  return t ** 3 * (10 - 15 * t + 6 * t ** 2);
}

// The pads lie in a common vertical plane through the launch direction.
// The middle samples are only markers for progress and lane identity.
export function jumpProfile(t: number, length: number, lane: number, entry: number, exit: number, angles = stockAngles) {
  const distance = (t - JUMP_LIP) * length;
  const sidestep = (exit - entry) / (length * .24);
  const lipBlend = .38;
  const approach = Math.min(1, t / lipBlend);
  const approachDistance = lipBlend * length;
  const lead = (lipBlend - JUMP_LIP) * length;
  const shift = (origin: number, target: number, slope: number) => origin
    + (target + slope * lead - origin) * ease(approach)
    + slope * approachDistance * approach ** 3 * (approach - 1) * (4 - 3 * approach)
    + slope * Math.max(0, t * length - approachDistance);
  const returnToRail = ease((t - JUMP_RUNOUT) / (1 - JUMP_RUNOUT));
  const lateral = shift(entry, entry * 1.6, sidestep) * (1 - returnToRail) + exit * returnToRail;
  const peak = 3.7 + lane * 2.65;
  const launch = shift(0, peak, Math.tan(angles.launch * Math.PI / 180));
  const landingGrade = Math.tan(angles.landing * Math.PI / 180);
  const landing = (peak - 1.12 + landingGrade * (t - JUMP_LANDING) * length) * (1 - returnToRail);
  return { lateral, height: t < JUMP_LANDING ? launch : landing };
}

export function integrateFlight(position: Vector3, velocity: Vector3, dt: number, out: Vector3) {
  out.copy(position).addScaledVector(velocity, dt).y -= G * dt * dt / 2;
  return out;
}
