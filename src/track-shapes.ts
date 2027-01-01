import { CatmullRomCurve3, Vector3 } from 'three';
import { isTunnel } from './tunnels';
import type { Kind, Piece } from './track';

export const turnModules = {
  flat45: 45, flat90: 90, flat135: 135, flat180: 180,
  bank45: 45, bank90: 90, bank135: 135, bank180: 180,
} as const;
export const elevationModules = {
  climb: { length: 48, rise: 5 }, descent: { length: 48, rise: -5 },
  steepClimb: { length: 64, rise: 12 }, steepDescent: { length: 64, rise: -12 },
  riseTurn: { length: 40 + 28 * Math.PI / 4, rise: 5 }, fallTurn: { length: 40 + 28 * Math.PI / 4, rise: -5 },
  raisedSpan: { length: 32, rise: 0 }, levelLink: { length: 80, rise: 6 },
} as const;
export type ElevationModule = keyof typeof elevationModules;
export function isElevationModule(kind: Kind): kind is ElevationModule { return Object.hasOwn(elevationModules, kind); }
export type TurnModule = keyof typeof turnModules;
export function isTurnModule(kind: Kind): kind is TurnModule { return Object.hasOwn(turnModules, kind); }

const TAU = Math.PI * 2;
const smooth = (t: number) => t * t * t * (10 + t * (-15 + 6 * t));

type Sample = { position: Vector3; forward: Vector3; up: Vector3 };
function turn(piece: Piece, width: number, ramp = 20): Sample[] {
  const sign = Math.sign(piece.angle) || 1;
  const angle = turnModules[piece.kind as TurnModule] * Math.PI / 180;
  const radius = Math.max(19 + width * 2.3, piece.radius ?? 28);
  const arc = radius * angle;
  const length = 2 * ramp + arc;
  const steps = Math.ceil(length / .38);
  const position = new Vector3();
  const heading = (s: number) => sign * angle * Math.max(0, Math.min(1, (s - ramp) / arc));
  const banked = piece.kind.startsWith('bank');
  return Array.from({ length: steps + 1 }, (_, index) => {
    const s = length * index / steps;
    const theta = heading(s);
    if (index) {
      const previous = length * (index - 1) / steps;
      const a = heading(previous), m = heading((s + previous) / 2);
      position.x += (Math.sin(a) + 4 * Math.sin(m) + Math.sin(theta)) * (s - previous) / 6;
      position.z += (Math.cos(a) + 4 * Math.cos(m) + Math.cos(theta)) * (s - previous) / 6;
    }
    const forward = new Vector3(Math.sin(theta), 0, Math.cos(theta));
    const roll = banked ? -sign * (piece.bank ?? 45) * Math.PI / 180 * smooth(Math.min(1, s / ramp, (length - s) / ramp)) : 0;
    return { position: position.clone(), forward, up: new Vector3(0, 1, 0).applyAxisAngle(forward, roll) };
  });
}

function elevation(piece: Piece, width: number): Sample[] {
  const kind = piece.kind as ElevationModule;
  const rise = piece.rise ?? elevationModules[kind].rise;
  const curved = kind === 'riseTurn' || kind === 'fallTurn';
  const profile = curved ? turn({ ...piece, kind: 'flat45' }, width) : samplePath(Math.ceil(piece.length / .50),
    t => new Vector3(0, 0, t * piece.length), () => new Vector3(0, 1, 0));
  return profile.map((point, i) => {
    const t = i / (profile.length - 1);
    const grade = rise * 30 * t ** 2 * (1 - t) ** 2 / piece.length;
    point.position.y = rise * smooth(t);
    point.forward.y = grade;
    point.forward.normalize();
    const right = new Vector3().crossVectors(point.up, point.forward).normalize();
    point.up.crossVectors(point.forward, right).normalize();
    return point;
  });
}

export function oppositeGrade(piece: Piece): Piece {
  const partners = { climb: 'descent', descent: 'climb', steepClimb: 'steepDescent', steepDescent: 'steepClimb',
    riseTurn: 'fallTurn', fallTurn: 'riseTurn', levelLink: 'levelLink', raisedSpan: 'raisedSpan' } as const;
  return isElevationModule(piece.kind) ? { ...piece, kind: partners[piece.kind],
    rise: -(piece.rise ?? elevationModules[piece.kind].rise) } : piece;
}

function verticalHairpin(sign: number): Sample[] {
  const sections = [
    { length: 10, angle: Math.PI / 2 },
    { length: 22, angle: 0 },
    { length: 45, angle: Math.PI },
    { length: 22, angle: 0 },
    { length: 10, angle: -Math.PI / 2 },
  ];
  let pitch = 0;
  const p = new Vector3();
  const result: Sample[] = [{ position: p.clone(), forward: new Vector3(0, 0, 1), up: new Vector3(0, 1, 0) }];
  for (const [sectionIndex, section] of sections.entries()) {
    const count = Math.ceil(section.length / .38);
    const step = section.length / count;
    for (let i = 1; i <= count; i++) {
      const mid = pitch + section.angle * (i - .5) / count;
      const end = pitch + section.angle * i / count;
      p.y += Math.sin(mid) * step;
      p.z += Math.cos(mid) * step;
      const t = i / count;
      const lateral = sectionIndex === 2 ? sign * 16 * 30 * t ** 2 * (1 - t) ** 2 / section.length : 0;
      if (sectionIndex === 2) p.x = sign * 16 * smooth(t);
      const forward = new Vector3(lateral, Math.sin(end), Math.cos(end)).normalize();
      const roll = sectionIndex === 2 ? sign * Math.PI * smooth(t) : sectionIndex > 2 ? sign * Math.PI : 0;
      const up = new Vector3(0, Math.cos(end), -Math.sin(end)).applyAxisAngle(forward, roll);
      result.push({ position: p.clone(), forward, up });
    }
    pitch += section.angle;
  }
  return result;
}

function samplePath(steps: number, position: (u: number) => Vector3, normal: (u: number) => Vector3): Sample[] {
  return Array.from({ length: steps + 1 }, (_, index) => {
    const t = index / steps;
    const forward = index === 0 || index === steps ? new Vector3(0, 0, 1)
      : position(Math.min(1, t + .00001)).sub(position(Math.max(0, t - .00001))).normalize();
    const up = normal(t);
    up.addScaledVector(forward, -up.dot(forward)).normalize();
    return { position: position(t), forward, up };
  });
}

function nestedLoop(length: number) {
  const outer = 23, inner = 12, axis = length * .35;
  const offset = 32;
  const path = (t: number) => {
    if (t <= .15) return new Vector3(0, 0, axis * t / .15);
    if (t >= .85) {
      const exit = (t - .85) / .15;
      return new Vector3(offset * (1 - smooth(exit)), (outer - inner) * (1 - smooth(exit)), axis + (length - axis) * exit);
    }
    const progress = (t - .15) / .70;
    const a = TAU * 2 * progress;
    const r = outer + (inner - outer) * smooth(Math.max(0, Math.min(1, (progress - .29) / .42)));
    return new Vector3(offset * smooth(progress), outer - r * Math.cos(a), axis + r * Math.sin(a));
  };
  return samplePath(500, path, t => {
    const a = TAU * 2 * Math.max(0, Math.min(1, (t - .15) / .70));
    return new Vector3(0, Math.cos(a), -Math.sin(a));
  });
}

const coilAxis = 44;
const coilRadius = 27;
const coilPitch = 10.8;
const coilOuterSamples = 820;
const coilApproachSamples = 245;
const coilBarrelSamples = 255;
const coilExitSamples = 120;

function easedPitch(turns: number, total: number) {
  if (turns < .20) return turns * smooth(turns / .20);
  if (turns > total - .20) return total - (total - turns) * smooth((total - turns) / .20);
  return turns;
}

function coil(steps: number): Sample[] {
  return samplePath(steps, t => {
    if (t < .07) return new Vector3(0, 0, coilAxis * t / .07);
    const turns = (t - .07) / .93 * 4;
    const ring = Math.min(3, Math.floor(turns));
    const phase = turns - ring;
    const shift = ring === 3 ? 0 : smooth(Math.max(0, (phase - .76) / .24));
    const radius = coilRadius * (1 - .25 * (ring + shift));
    const a = TAU * phase;
    return new Vector3(-coilPitch * easedPitch(turns, 4), radius * (1 - Math.cos(a)), coilAxis + radius * Math.sin(a));
  }, t => {
    const a = TAU * Math.max(0, (t - .07) / .93) * 4;
    return new Vector3(0, Math.cos(a), -Math.sin(a));
  });
}

function spiralSection(rows: number[][], steps: number, roll: (t: number) => number) {
  const curve = new CatmullRomCurve3(rows.map(row => new Vector3(...row)));
  return Array.from({ length: steps + 1 }, (_, index) => {
    const t = index / steps;
    const forward = curve.getTangent(t);
    const up = new Vector3(0, 1, 0).applyAxisAngle(forward, roll(t));
    up.addScaledVector(forward, -up.dot(forward)).normalize();
    return { position: curve.getPoint(t), forward, up };
  });
}

function taper(outlet: number): Sample[] {
  const x = -4 * coilPitch;
  const exit = samplePath(210, t => new Vector3(x * (1 - smooth(t)), 0, coilAxis + (outlet - coilAxis) * t),
    () => new Vector3(0, 1, 0));
  return [...coil(760), ...exit.slice(1)];
}

export function loopRail(piece: Piece, t: number) {
  switch (piece.kind) {
    case 'loop': return !piece.localControls || t >= .18 && t <= .73;
    case 'splitDoubleLoop':
    case 'doubleLoop': return t >= .15 && t <= .85;
    case 'doubleLoopExit': return t >= 115 / nestedExitSteps && t <= 765 / nestedExitSteps;
    case 'taperLoop': return t >= .07 * 760 / 970 && t <= 760 / 970;
    case 'mergeTaper':
    case 'mergeTaperTurn': {
      const entry = piece.kind === 'mergeTaperTurn' ? spiralTurnSteps : 0;
      const total = entry + coilOuterSamples + coilApproachSamples + coilBarrelSamples + coilExitSamples;
      return t >= (entry + .07 * coilOuterSamples) / total && t <= (entry + coilOuterSamples) / total;
    }
    default: return false;
  }
}

export function mergeWidth(t: number, turned: boolean) {
  const entrySamples = turned ? spiralTurnSteps : 0;
  const sample = t * (entrySamples + coilOuterSamples + coilApproachSamples + coilBarrelSamples + coilExitSamples) - entrySamples;
  const merge = smooth(Math.max(0, Math.min(1, (sample - coilOuterSamples - 33) / 94)));
  const split = smooth(Math.max(0, Math.min(1, (sample - coilOuterSamples - coilApproachSamples - coilBarrelSamples - 18) / 83)));
  return merge * (1 - split);
}

function mergeTaper(outlet: number) {
  const x = -4 * coilPitch;
  const beginRoll = -(Math.PI / 3);
  const approach = spiralSection([[x, 0, coilAxis], [x, 0, 78], [-25, 6, 103], [4, 16, 120],
    [35, 25, 102], [44, 27, 76], [38, 27, 55], [28, 27, coilAxis], [16, 27, coilAxis]],
    coilApproachSamples, t => beginRoll * smooth(Math.max(0, (t - .68) / .32)));
  const barrel = spiralSection([[16, 27, coilAxis], [0, 27, coilAxis], [-coilPitch, 20.25, coilAxis],
    [-2 * coilPitch, 13.5, coilAxis], [-3 * coilPitch, 6.75, coilAxis], [x, 6.75, coilAxis], [x - 12, 5, coilAxis],
    [x - 24, 2, 52], [x - 28, 0, 68], [x - 28, 0, 83]], coilBarrelSamples, t => {
    const twist = -TAU * smooth(Math.max(0, Math.min(1, (t - .065) / .57)));
    return twist + beginRoll * (1 - smooth(Math.max(0, (t - .66) / .34)));
  });
  const exit = spiralSection([[x - 28, 0, 83], [x - 28, 0, 102], [x - 23, 0, 125],
    [-20, 0, outlet - 44], [-2, 0, outlet - 24], [0, 0, outlet - 10], [0, 0, outlet]], coilExitSamples, () => 0);
  exit[exit.length - 1].forward.set(0, 0, 1);
  exit[exit.length - 1].up.set(0, 1, 0);
  return [...coil(coilOuterSamples), ...approach.slice(1), ...barrel.slice(1), ...exit.slice(1)];
}

const spiralTurnRadius = 142;
const spiralTurnRamp = 36;
const spiralTurnSteps = Math.ceil((2 * spiralTurnRamp + spiralTurnRadius * Math.PI / 2) / .38);
function turningSpiral(piece: Piece, width: number) {
  const lead = turn({ ...piece, kind: 'bank90', radius: spiralTurnRadius, bank: 18 }, width, spiralTurnRamp);
  const { position, forward } = lead[lead.length - 1];
  const yaw = Math.atan2(forward.x, forward.z);
  const y = new Vector3(0, 1, 0);
  const core = mergeTaper(piece.length);
  return [...lead, ...core.slice(1).map(point => ({
    position: point.position.applyAxisAngle(y, yaw).add(position),
    forward: point.forward.applyAxisAngle(y, yaw), up: point.up.applyAxisAngle(y, yaw),
  }))];
}

const nestedExitSteps = 115 + 650 + 154 + Math.ceil((134 + 70 * Math.PI / 2) / .38);
function nestedExit(piece: Piece, width: number) {
  const axis = 41, outer = 22, inner = 12, spacing = 11;
  const sign = Math.sign(piece.angle) || 1;
  const lead = samplePath(115, t => new Vector3(0, 0, axis * t), () => new Vector3(0, 1, 0));
  const loops = samplePath(650, t => {
    const blend = smooth(Math.max(0, Math.min(1, (t - .40) / .22)));
    const r = outer + (inner - outer) * blend;
    const a = TAU * 2 * t;
    return new Vector3(sign * spacing * easedPitch(t * 2, 2), outer - r * Math.cos(a), axis + r * Math.sin(a));
  }, t => new Vector3(0, Math.cos(TAU * 2 * t), -Math.sin(TAU * 2 * t)));
  const outlet = samplePath(154, t =>
    new Vector3(sign * spacing * 2, (outer - inner) * (1 - smooth(t)), axis + 95 * t), () => new Vector3(0, 1, 0));
  const nose = outlet[outlet.length - 1].position;
  const corner = turn({ ...piece, kind: 'bank90', radius: 70, bank: 80 }, width, 67);
  corner.forEach(point => point.position.add(nose));
  return [...lead, ...loops.slice(1), ...outlet.slice(1), ...corner.slice(1)];
}
export function moduleShape(piece: Piece, width: number): Sample[] | undefined {
  if (isTurnModule(piece.kind)) return turn(piece, width);
  if (piece.stock && piece.kind === 'tunnelTurn') return turn({ ...piece, kind: 'flat45' }, width);
  if (piece.stock && isTunnel(piece.kind) && piece.kind !== 'tunnel') {
    return samplePath(Math.ceil(piece.length / .38), t => {
      const bell = Math.sin(Math.PI * t) ** 4;
      const x = piece.kind === 'tunnelWinding' ? 5 * Math.sin(2 * Math.PI * t) * bell : 0;
      const rise = piece.kind === 'tunnelRise' ? 1 : piece.kind === 'tunnelFall' ? -1 : 0;
      return new Vector3(x, rise * 11 * (t - .5) * bell, t * piece.length);
    }, () => new Vector3(0, 1, 0));
  }
  if (piece.stock && isElevationModule(piece.kind)) return elevation(piece, width);
  if (piece.kind === 'verticalHairpin') return verticalHairpin(Math.sign(piece.angle) || 1);
  if (piece.kind === 'doubleLoop' || piece.kind === 'splitDoubleLoop') return nestedLoop(piece.length);
  if (piece.kind === 'taperLoop') return taper(piece.length);
  if (piece.kind === 'mergeTaper') return mergeTaper(piece.length);
  if (piece.kind === 'mergeTaperTurn') return turningSpiral(piece, width);
  if (piece.kind === 'doubleLoopExit') return nestedExit(piece, width);
}
