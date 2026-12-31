import { Vector3 } from 'three';
import { G } from './dynamics';

export const JUMP_LIP = .42;
export const JUMP_LANDING = .47;
export const JUMP_RUNOUT = .74;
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
  const sidestep = (exit - entry) / (length * .15);
  const crossfade = ease((t - .22) / .16);
  const returnToRail = ease((t - JUMP_RUNOUT) / (1 - JUMP_RUNOUT));
  const lateral = (entry + 1.2 * Math.sign(entry) * ease(t / .22) + sidestep * distance * crossfade)
    * (1 - returnToRail) + exit * returnToRail;
  const peak = 2.5 + lane * 4.4;
  const risingLip = Math.tan(angles.launch * Math.PI / 180) * distance;
  const launch = peak * ease(t / .37) + risingLip * crossfade;
  const landingGrade = Math.tan(angles.landing * Math.PI / 180);
  const landing = (peak - .88 + landingGrade * (t - JUMP_LANDING) * length) * (1 - returnToRail);
  return { lateral, height: t < JUMP_LIP ? launch : landing };
}

export function integrateFlight(position: Vector3, velocity: Vector3, dt: number, out: Vector3) {
  out.copy(position).addScaledVector(velocity, dt).y -= G * dt * dt / 2;
  return out;
}
