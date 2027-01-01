import { tunnelSpans } from './tunnels';
import { CubicBezierCurve3, Vector3 } from 'three';
import { elevationModules, isElevationModule, isTurnModule, turnModules } from './track-shapes';
import { compile, MAX_PIECES, defaultPiece, type Kind, type Piece } from './track';

export const SOCKET_UNIT = 2;
export const CORNER_CUT = 14;
export const turnKinds = ['turn', 'bank'] as const;
export const straightUnits: Partial<Record<Kind, number>> = {
  ...tunnelSpans,
  short: 1, straight: 8, long: 56, start: 8, shuffle: 56, bridge: 42, tunnel: 8, boost: 8,
  wave: 24, chicane: 48, jump: 40, loop: 56, asyncLoop: 56, doubleLoop: 80, splitDoubleLoop: 80, barrel: 56, vertical: 24, spiral: 82, swapJump: 52, wovenLoop: 108, taperLoop: 92, mergeTaper: 122,
};

type Arc = [Vector3, Vector3, Vector3, Vector3];

function quarter(sign: number, raised: boolean): Arc[] {
  const r = SOCKET_UNIT * CORNER_CUT;
  const h = raised ? 3 : 0;
  const a = new Vector3();
  const b = new Vector3(0, 0, r * .09);
  const c = new Vector3(0, h, r * .42);
  const d = new Vector3(sign * r * .29, h, r * .71);
  const reflect = (p: Vector3) => new Vector3(sign * (r - p.z), p.y, r - sign * p.x);
  return [[a, b, c, d], [d, reflect(c), reflect(b), reflect(a)]];
}

function bezier(arcs: Arc[]) {
  const length = arcs.reduce((sum, arc) => sum + new CubicBezierCurve3(...arc).getLength(), 0);
  return { length, spline: arcs.map(arc => ({ span: 1, controls: arc.map(p => p.toArray()) })) };
}

function helix(): Arc[] {
  const arcs: Arc[] = [];
  const radius = 14, center = 26, rise = 15;
  const start = new Vector3(0, 0, center);
  arcs.push([new Vector3(), new Vector3(0, 0, 8), new Vector3(0, 0, center - 8), start]);
  function pose(t: number) {
    const theta = 4 * Math.PI * t;
    const y = rise * t * t * (3 - 2 * t);
    return { position: new Vector3(radius * (1 - Math.cos(theta)), y, center + radius * Math.sin(theta)),
      tangent: new Vector3(radius * Math.PI * 4 * Math.sin(theta), rise * 6 * t * (1 - t),
        radius * Math.PI * 4 * Math.cos(theta)) };
  }
  for (let i = 0; i < 8; i++) {
    const a = pose(i / 8), b = pose((i + 1) / 8);
    arcs.push([a.position, a.position.clone().addScaledVector(a.tangent, 1 / 24),
      b.position.clone().addScaledVector(b.tangent, -1 / 24), b.position]);
  }
  arcs.push([new Vector3(0, rise, center), new Vector3(0, rise, 64), new Vector3(0, 0, 124), new Vector3(0, 0, 164)]);
  return arcs;
}

export function stockPiece(kind: Kind, direction = 1): Piece {
  const base = { ...defaultPiece(kind), stock: true as const };
  if (isElevationModule(kind)) {
    const { length, rise } = elevationModules[kind];
    const sign = Math.sign(direction || 1);
    return { ...base, length, rise: kind === 'levelLink' ? rise * sign : rise,
      angle: kind === 'riseTurn' || kind === 'fallTurn' ? 45 * sign : 0 };
  }
  if (isTurnModule(kind)) return { ...base, length: 40 + 28 * turnModules[kind] * Math.PI / 180,
    radius: 28, angle: Math.sign(direction || 1) * turnModules[kind] };
  if (kind === 'tunnelTurn') return { ...base, length: 40 + 28 * Math.PI / 4, angle: 45 * Math.sign(direction || 1) };
  if (kind === 'mergeTaper') return { ...base, length: 244 };
  if (kind === 'mergeTaperTurn' || kind === 'doubleLoopExit') return { ...base, length: 196, angle: 90 * Math.sign(direction || 1) };
  if (kind === 'wovenLoop') return { ...base, length: 216 };
  if (kind === 'swapJump') return { ...base, length: 104 };
  if (kind === 'taperLoop') return { ...base, length: 184 };
  if (kind === 'verticalHairpin') return { ...base, length: 109, angle: Math.sign(direction || 1) * 180 };
  if (kind === 'spiral') return { ...base, ...bezier(helix()), angle: 0, radius: 14, rise: 15 };
  if (kind === 'turn' || kind === 'bank' || kind === 'hairpin') {
    const sign = direction < 0 ? -1 : 1;
    const arcs = quarter(sign, false);
    if (kind === 'hairpin') {
      const joint = arcs.at(-1)![3];
      arcs.push(...quarter(sign, false).map(arc => arc.map(p => new Vector3(sign * p.z, p.y, -sign * p.x).add(joint)) as Arc));
    }
    return { ...base, ...bezier(arcs), angle: (kind === 'hairpin' ? 180 : 90) * sign,
      radius: SOCKET_UNIT * CORNER_CUT };
  }
  const length = (straightUnits[kind] ?? 8) * SOCKET_UNIT;
  const profile = kind === 'bridge' ? 5.5 : kind === 'jump' ? 2 : kind === 'wave' || kind === 'vertical' ? 2.6 : undefined;
  if (['loop', 'asyncLoop', 'doubleLoop', 'barrel'].includes(kind)) {
    return { ...base, length, radius: kind === 'doubleLoop' ? 9 : 11, localControls: true,
      controls: [[0, 0, 0], [0, 0, length / 3], [0, 0, length * 2 / 3], [0, 0, length]] };
  }
  return { ...base, length, rise: profile, angle: kind === 'chicane' ? 16 * direction : 0 };
}

export function splitStockTurn(piece: Piece): Piece[] | null {
  if (!piece.stock || !piece.spline || (piece.kind !== 'turn' && piece.kind !== 'bank') || Math.abs(piece.angle) !== 90) return null;
  const sign = Math.sign(piece.angle);
  const up = new Vector3(0, 1, 0);
  return quarter(sign, false).map((arc, index) => {
    const origin = arc[0].clone();
    const controls = arc.map(point => point.clone().sub(origin).applyAxisAngle(up, -index * sign * Math.PI / 4)) as Arc;
    return { ...piece, ...bezier([controls]), angle: 45 * sign };
  });
}

export function closeStockStraights(parts: Piece[], valid: (candidate: Piece[]) => boolean, tail?: Piece) {
  const route = compile(parts, false);
  const end = route.points.at(-1);
  if (!end || end.forward.z < .9999 || Math.abs(end.position.y) > .001) return null;
  const units = (value: number) => Math.abs(value / SOCKET_UNIT - Math.round(value / SOCKET_UNIT)) < .001
    ? Math.round(value / SOCKET_UNIT) : NaN;
  const length = units(end.position.z + (tail?.length ?? 0));
  const offset = units(end.position.x);
  if (!Number.isFinite(offset) || !(length >= 0)) return null;
  function straights(size: number) {
    const pieces: Piece[] = [];
    for (const kind of ['long', 'straight', 'short'] as const) {
      const span = straightUnits[kind]!;
      while (size >= span) { pieces.push(stockPiece(kind)); size -= span; }
    }
    return pieces;
  }
  for (const sign of [1, -1]) for (const width of [8, 24, 56]) {
    const corner = stockPiece('turn', sign);
    const a = width + Math.max(0, -offset * sign);
    const b = width + Math.max(0, offset * sign);
    const candidate = [...parts, corner, ...straights(a), corner, ...straights(length),
      corner, ...straights(b), corner];
    if (tail) candidate.push(tail);
    if (candidate.length <= MAX_PIECES && valid(candidate)) return candidate;
  }
  return null;
}
