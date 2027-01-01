import { Matrix4, Quaternion, Vector3 } from 'three';
import { G } from './dynamics';
import type { TrackPoint } from './track';

// Socket positions are fixed. Old saves retain their original span.
export const JUMP_LENGTH = 400;
export const RUNWAY = .13, RAMP = .36, JUMP_LIP = .60, JUMP_LANDING = .70;
export const MIN_LAUNCH = 100 / 3.6;
export const CAR_HEIGHT = .11;
export interface JumpAngles { launch: number; landing: number }

function ease(x: number) {
  const t = Math.max(0, Math.min(1, x));
  return t ** 3 * (10 - 15 * t + 6 * t ** 2);
}

export function shoulder(t: number) {
  return ease((t - .03) / (RUNWAY - .03)) * (1 - ease((t - .92) / .08));
}

export function jumpProfile(t: number, length: number, lane: number, count: number, entry: number, angles?: JumpAngles) {
  const outer = count > 1 && (lane === 0 || lane === count - 1);
  const scale = Math.min(1, length / JUMP_LENGTH);
  // Quadruple the original mean lip height (2.5 + 4.4 * lane)
  // while keeping the transverse span shallow enough to form one deck.
  const height = (10 + 8.8 * (count - 1) + 4.8 * (lane - (count - 1) / 2)) * scale;
  const wide = entry * (1 + 2.65 * scale);
  const sideGrade = -2 * wide / (length * (JUMP_LANDING - JUMP_LIP));
  const takeoff = angles ? Math.tan(angles.launch * Math.PI / 180)
    : outer ? (lane ? .165 : .13) : (.208 + lane * .022);
  const arrival = angles ? Math.tan(angles.landing * Math.PI / 180) : -takeoff;
  const bank = outer ? (lane ? 1 : -1) * 25 * Math.PI / 180 : 0;
  if (t <= JUMP_LIP) {
    const turn = ease((t - .545) / .045);
    const rise = ease((t - RAMP) / (.59 - RAMP));
    const dx = (t - JUMP_LIP) * length;
    return {
      lateral: entry + (wide - entry) * ease((t - .03) / (RUNWAY - .03)) + sideGrade * dx * turn,
      height: height * rise + dx * takeoff * ease((t - .48) / .11), roll: bank * ease((t - .52) / .08),
    };
  }
  // These interpolated samples reserve space and measure progress only. No
  // surface, collider or vehicle integration uses them as a flight path.
  if (t < JUMP_LANDING) return { lateral: wide + sideGrade * (t - JUMP_LIP) * length, height, roll: 0 };
  const dx = (t - JUMP_LANDING) * length;
  const turn = 1 - ease((t - .71) / .045);
  return {
    lateral: -wide + sideGrade * dx * turn + (wide - entry) * ease((t - .92) / .08),
    height: height * (1 - ease((t - .71) / .19)) + dx * arrival * (1 - ease((t - .71) / .09)),
    roll: -bank * (1 - ease((t - .70) / .08)),
  };
}

function frame(p: TrackPoint) {
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(p.right, p.up, p.forward));
}

// Unit impulse spread over a time window with smooth onset and release.
// Return its integrated velocity and displacement at a given fraction of flight.
function impulse(t: number, center: number) {
  const width = .30, elapsed = t - center + width / 2;
  if (elapsed <= 0) return [0, 0];
  if (elapsed >= width) return [1, t - center];
  const u = elapsed / width;
  return [u * u * (3 - 2 * u), width * u ** 3 * (1 - u / 2)];
}

export class StuntFlight {
  readonly state = 'AIRBORNE';
  readonly duration: number;
  readonly successful: boolean;
  readonly roll: boolean;
  readonly direction: number;
  readonly origin: Vector3;
  readonly velocity: Vector3;
  private readonly lift = new Vector3();
  private readonly trim = new Vector3();
  private readonly from: Quaternion;
  private readonly to: Quaternion;
  private readonly axle = new Vector3();
  private readonly orientation = new Quaternion();
  time = 0;

  constructor(readonly lip: TrackPoint, readonly pad: TrackPoint, readonly speed: number, count: number) {
    this.origin = lip.position.clone().addScaledVector(lip.up, CAR_HEIGHT);
    this.velocity = lip.forward.clone().multiplyScalar(speed);
    const lane = lip.lane ?? 0;
    this.roll = count > 1 && (lane === 0 || lane === count - 1);
    const seed = Math.round(lip.position.x * 17 + lip.position.z * 31) + lip.piece;
    this.direction = (seed & 1 ? 1 : -1) * (lane < count / 2 ? 1 : -1);
    this.from = frame(lip);
    this.to = frame(pad);
    this.successful = speed >= MIN_LAUNCH;
    const delta = pad.position.clone().addScaledVector(pad.up, CAR_HEIGHT).sub(this.origin);
    const horizontal = Math.hypot(this.velocity.x, this.velocity.z);
    const time = this.duration = Math.hypot(delta.x, delta.z) / Math.max(.001, horizontal);
    if (!this.successful) return;

    // Solve two finite aerodynamic corrections for the actual landing plane.
    // Gravity always acts. No change in launch speed, rail attraction or snap.
    const impact = pad.forward.clone().multiplyScalar(horizontal / Math.max(.01, Math.hypot(pad.forward.x, pad.forward.z)));
    const dv = impact.sub(this.velocity);
    dv.y += G * time;
    const miss = delta.addScaledVector(this.velocity, -time).divideScalar(time);
    miss.y += G * time / 2;
    this.lift.copy(miss).addScaledVector(dv, -.28).divideScalar(.44);
    this.trim.copy(dv).sub(this.lift);
  }

  advance(dt: number, position: Vector3, velocity: Vector3, forward: Vector3, up: Vector3) {
    this.time = Math.min(this.duration, this.time + dt);
    const t = this.time / this.duration;
    const [v1, d1] = impulse(t, .28), [v2, d2] = impulse(t, .72);
    position.copy(this.origin).addScaledVector(this.velocity, this.time)
      .addScaledVector(this.lift, d1 * this.duration).addScaledVector(this.trim, d2 * this.duration);
    position.y -= G * this.time ** 2 / 2;
    velocity.copy(this.velocity).addScaledVector(this.lift, v1).addScaledVector(this.trim, v2);
    velocity.y -= G * this.time;
    const base = this.orientation.copy(this.from).slerp(this.to, ease(t));
    forward.set(0, 0, 1).applyQuaternion(base);
    up.set(0, 1, 0).applyQuaternion(base);
    const spin = this.direction * 2 * Math.PI * ease((t - .045) / .84);
    if (this.roll) up.applyAxisAngle(forward, spin);
    else {
      const axle = this.axle.crossVectors(up, forward);
      up.applyAxisAngle(axle, spin);
      forward.applyAxisAngle(axle, spin);
    }
    return t;
  }
}
