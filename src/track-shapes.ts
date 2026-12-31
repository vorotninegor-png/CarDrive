import { CatmullRomCurve3, Vector3 } from 'three';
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
function turn(piece: Piece, width: number): Sample[] {
  const sign = Math.sign(piece.angle) || 1;
  const angle = turnModules[piece.kind as TurnModule] * Math.PI / 180;
  const radius = Math.max(19 + width * 2.3, piece.radius ?? 28);
  const ramp = 20;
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
    const roll = banked ? -sign * Math.PI / 4 * smooth(Math.min(1, s / ramp, (length - s) / ramp)) : 0;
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
  const outer = 18, inner = 10, axis = length * .35;
  const path = (t: number) => {
    if (t <= .15) return new Vector3(0, 0, axis * t / .15);
    if (t >= .85) {
      const exit = (t - .85) / .15;
      return new Vector3(32 * (1 - smooth(exit)), (outer - inner) * (1 - smooth(exit)), axis + (length - axis) * exit);
    }
    const progress = (t - .15) / .70;
    const a = TAU * 2 * progress;
    const r = outer + (inner - outer) * smooth(Math.max(0, Math.min(1, (progress - .29) / .42)));
    return new Vector3(32 * smooth(progress), outer - r * Math.cos(a), axis + r * Math.sin(a));
  };
  return samplePath(500, path, t => {
    const a = TAU * 2 * Math.max(0, Math.min(1, (t - .15) / .70));
    return new Vector3(0, Math.cos(a), -Math.sin(a));
  });
}

function taper(piece: Piece) {
  const sign = Math.sign(piece.angle) || 1;
  const phase = (t: number) => {
    const lead = .08;
    if (t < lead) return t * t / (2 * lead * (1 - lead));
    if (t > 1 - lead) return 1 - (1 - t) ** 2 / (2 * lead * (1 - lead));
    return (t - lead / 2) / (1 - lead);
  };
  return samplePath(880, t => {
    const turns = phase(t) * 4;
    const a = TAU * turns;
    const taper = Math.max(0, Math.min(3, turns - .5));
    const ring = Math.floor(taper);
    const radius = 32 - 8 * (ring + smooth(taper - ring));
    const offset = sign * 11 * Math.sin(Math.PI * t) ** 2;
    return new Vector3(offset + sign * radius * Math.sin(a), radius * (1 - Math.cos(a)), piece.length * t);
  }, t => {
    const a = TAU * phase(t) * 4;
    return new Vector3(-sign * Math.sin(a), Math.cos(a), 0);
  });
}

function mergeTaper(piece: Piece): Sample[] {
  const sign = Math.sign(piece.angle) || 1;
  const outer = taper({ ...piece, length: 184 });
  const vectors = (rows: number[][]) => rows.map(([x, y, z]) => new Vector3(x * sign, y, z));
  // Return outside the coil, then enter its centre from beyond the large ring.
  const approach = new CatmullRomCurve3(vectors([[0, 0, 184], [0, 0, 205], [26, 5, 235], [59, 9, 215],
    [63, 24, 155], [63, 33, 79], [58, 34, -22], [28, 33, -58], [3, 32, -40], [0, 32, -16]]));
  const bypass = samplePath(759, t => approach.getPoint(t), t => {
    const tangent = approach.getTangent(t);
    const bank = sign * Math.PI / 3 * smooth(Math.max(0, (t - .88) / .12));
    return new Vector3(0, 1, 0).applyAxisAngle(tangent, bank);
  });
  const inside = new CatmullRomCurve3(vectors([[0, 32, -16], [0, 32, 0], [3, 30, 34], [9, 25, 68], [11, 20, 98],
    [7, 17, 127], [3, 10, 161], [0, 8, 184], [0, 5, 205], [0, 0, 234], [0, 0, 244]]));
  const barrel = samplePath(520, t => inside.getPoint(t), t => {
    const tangent = inside.getTangent(t);
    const turn = TAU * smooth(Math.max(0, Math.min(1, t / .76)));
    const bank = Math.PI / 3 * (1 - smooth(Math.max(0, (t - .76) / .24)));
    const rotation = sign * (turn + bank);
    return new Vector3(0, 1, 0).applyAxisAngle(tangent, rotation);
  });
  return [...outer, ...bypass.slice(1), ...barrel.slice(1)];
}

export function moduleShape(piece: Piece, width: number): Sample[] | undefined {
  if (isTurnModule(piece.kind)) return turn(piece, width);
  if (piece.stock && isElevationModule(piece.kind)) return elevation(piece, width);
  if (piece.kind === 'verticalHairpin') return verticalHairpin(Math.sign(piece.angle) || 1);
  if (piece.kind === 'doubleLoop') return nestedLoop(piece.length);
  if (piece.kind === 'taperLoop') return taper(piece);
  if (piece.kind === 'mergeTaper') return mergeTaper(piece);
}
