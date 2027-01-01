
import { CubicBezierCurve3, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { JUMP_LENGTH, JUMP_LANDING, JUMP_LIP, type JumpAngles } from './jump';
import type { WorldSettings, Decoration } from './world-layout';
import { elevationModules, isTurnModule, moduleShape, turnModules } from './track-shapes';

export const MIN_PIECES = 8;
export const MAX_PIECES = 2500;
export const CLOSURE_BUDGET = 24;
export const kinds = {
  turn: 'Поворот', long: 'Длинная прямая', short: 'Короткая прямая', straight: 'Средняя прямая',
  loop: 'Синхронная петля', asyncLoop: 'Асинхронная петля', barrel: 'Бочка', bridge: 'Мост',
  jump: 'Горка', vertical: 'Вертикальный поворот', start: 'Старт / Финиш', shuffle: 'Перемешивание',
  hairpin: 'Шпилька', chicane: 'Шикана', spiral: 'Спираль', wave: 'Волна', doubleLoop: 'Вложенная двойная петля',
  boost: 'Ускоритель', tunnel: 'Тоннель', bank: 'Наклонный вираж',
  flat45: 'Плоский поворот 45°', flat90: 'Плоский поворот 90°', flat135: 'Плоский поворот 135°', flat180: 'Плоский поворот 180°',
  bank45: 'Наклонный поворот 45°', bank90: 'Наклонный поворот 90°', bank135: 'Наклонный поворот 135°', bank180: 'Наклонный поворот 180°',
  verticalHairpin: 'Вертикальная шпилька', taperLoop: 'Сужающаяся боковая спираль', swapJump: 'Трамплин с перемешиванием', wovenLoop: 'Асинхронная петля с перемешиванием', mergeTaper: 'Спираль с прямым входом и бочкой',
  mergeTaperTurn: 'Спираль с поворотом и бочкой', doubleLoopExit: 'Вложенная двойная петля с виражом',
  climb: 'Плавный подъём', descent: 'Плавный спуск', steepClimb: 'Крутой подъём', steepDescent: 'Крутой спуск',
  riseTurn: 'Поворот с набором высоты', fallTurn: 'Поворот со снижением высоты',
  raisedSpan: 'Прямая на верхнем уровне', levelLink: 'Переход между уровнями', join: 'Замыкание',
} as const;
export type Kind = keyof typeof kinds;
export interface Piece {
  kind: Kind;
  length: number;
  angle: number;
  rotation: number;
  stock?: true;
  controls?: number[][];
  spline?: { span: number; controls: number[][] }[];
  localControls?: boolean;
  rise?: number;
  bank?: number;
  jumpAngles?: JumpAngles;
  radius?: number;
}
export interface Layout { name: string; pieces: Piece[]; lanes?: number; board?: [number, number]; boardSize?: number; world?: WorldSettings; decorations?: Decoration[] }
export const palette = (Object.keys(kinds) as Kind[]).slice(0, 20);
export const generatorPalette: Kind[] = [...palette.filter(kind => kind !== 'turn' && kind !== 'bank' && kind !== 'vertical' && kind !== 'doubleLoop'),
  'swapJump', 'wovenLoop', 'taperLoop', 'mergeTaper', 'mergeTaperTurn', 'doubleLoopExit', ...Object.keys(turnModules) as Kind[], 'verticalHairpin', ...Object.keys(elevationModules) as Kind[]];
export const editorPalette = generatorPalette;
export const defaultPiece = (kind: Kind): Piece => ({
  kind,
  length: ({ swapJump: JUMP_LENGTH, short: 5, straight: 10, long: 24, jump: 24, bridge: 38, spiral: 39, shuffle: 54,
    chicane: 30, barrel: 32, hairpin: 31.42, vertical: 12.57, doubleLoop: 29, asyncLoop: 62, tunnel: 19 } as Partial<Record<Kind, number>>)[kind] ?? 12,
  angle: kind === 'turn' || kind === 'bank' || kind === 'chicane' ? 30 : kind === 'spiral' ? 165 : kind === 'hairpin' ? 180 : 0, rotation: 0,
});
type Frame = { position: Vector3; forward: Vector3; up: Vector3 };
type Raw = Frame & { piece: number; t: number };
export type TrackPoint = Raw & { s: number; right: Vector3; curvature: Vector3; airborne: boolean; boost?: number; lane?: number; guided?: boolean; gap?: boolean; stunt?: boolean; merged?: boolean; mergeZone?: boolean };
export interface Course {
  points: TrackPoint[];
  length: number;
  offsets: number[];
  closed: boolean;
  issue: string;
}
const TAU = 2 * Math.PI;
const INSET = .001;
const UP = new Vector3(0, 1, 0);
const FORWARD = new Vector3(0, 0, 1);

function gradeBlend(t: number) {
  return t ** 3 * (10 - 15 * t + 6 * t * t);
}
function easedTurn(t: number) {
  const lead = .14;
  const scale = 1 / (1 - lead);
  if (t < lead) return scale * t * t / (2 * lead);
  if (t > 1 - lead) return 1 - scale * (1 - t) ** 2 / (2 * lead);
  return scale * (t - lead * .5);
}
const bending = (kind: Kind) => ['turn', 'spiral', 'bank', 'hairpin'].includes(kind);

function local(piece: Piece, t: number, width: number) {
  const length = piece.radius && bending(piece.kind) ? Math.abs(piece.angle) * Math.PI / 180 * piece.radius : piece.length;
  const angle = piece.angle * Math.PI / 180;
  if (piece.kind === 'loop' || piece.kind === 'doubleLoop') {
    const turns = piece.kind === 'doubleLoop' ? 2 : 1;
    const radius = piece.radius ?? Math.max(4.8, length * .32 / turns);
    return new Vector3((5.4 + (width - 1) * 1.1) * turns * t * t * (3 - 2 * t),
      radius * (1 - Math.cos(TAU * t * turns)), radius * Math.sin(TAU * t * turns));
  }
  if (piece.kind === 'vertical' && !piece.stock) {
    const radius = piece.radius ?? length / (Math.PI * .5);
    const pitch = Math.PI * .5 * t * Math.sign(piece.angle || 1);
    return new Vector3(0, Math.sign(pitch) * radius * (1 - Math.cos(pitch)), radius * Math.abs(Math.sin(pitch)) * Math.sign(t));
  }
  if (piece.kind === 'chicane') {
    const bend = piece.stock ? 14 * Math.sign(angle || 1) * Math.sin(t * TAU) * Math.sin(Math.PI * t) ** 2
      : Math.sin(t * TAU) ** 3 * length * .19 * Math.sin(angle);
    return new Vector3(bend, 0, length * t);
  }
  if (piece.kind === 'climb' || piece.kind === 'descent') {
    const rise = piece.rise ?? (piece.kind === 'climb' ? 1 : -1) * length * .16;
    return new Vector3(0, rise * gradeBlend(t), length * t);
  }
  const bend = Math.abs(angle) > 1e-6 && bending(piece.kind);
  const x = bend ? length / angle * (1 - Math.cos(angle * t)) : 0;
  const z = bend ? length / angle * Math.sin(angle * t) : length * t;
  let y = 0;
  if (piece.kind === 'bridge') {
    const edge = Math.max(0, Math.min(1, Math.min(t, 1 - t) / .16));
    y = (piece.rise ?? length * .11) * Math.sin(Math.PI * t) ** 2 * gradeBlend(edge);
  }
  if (piece.kind === 'vertical' && piece.stock) y = (piece.rise ?? 2.6) * Math.sin(Math.PI * t) ** 4;
  if (piece.kind === 'wave') y = (piece.rise ?? length * .055) * Math.sin(2 * Math.PI * t) ** 2;
  if (piece.kind === 'spiral') y = (piece.rise ?? length * .12) * gradeBlend(t);
  if (piece.kind === 'jump') y = (piece.rise ?? length * .066) * Math.sin(Math.PI * t) ** 2;
  return new Vector3(x, y, z);
}

function evaluate(piece: Piece, frame: Frame, index: number, width: number, legacy: boolean) {
  const right = new Vector3().crossVectors(frame.up, frame.forward);
  const transform = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(right, frame.up, frame.forward))
    .multiply(new Quaternion().setFromAxisAngle(FORWARD, piece.rotation * Math.PI / 180));
  const shape = (!legacy || isTurnModule(piece.kind)) && moduleShape(piece, width);
  if (shape) return shape.map((sample, j) => ({
    position: sample.position.applyQuaternion(transform).add(frame.position),
    forward: sample.forward.applyQuaternion(transform),
    up: sample.up.applyQuaternion(transform), piece: index, t: j / (shape.length - 1),
  }));
  if (piece.spline?.length) {
    const curves = piece.spline.map(({ span, controls }) => ({
      span, curve: new CubicBezierCurve3(...controls.map(p => new Vector3(...p)) as [Vector3, Vector3, Vector3, Vector3]),
    }));
    const first = curves[0].curve;
    const origin = first.v0;
    const entry = first.v1.clone().sub(origin).normalize();
    const entryRight = new Vector3().crossVectors(UP, entry).normalize();
    const entryUp = new Vector3().crossVectors(entry, entryRight);
    const source = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(entryRight, entryUp, entry));
    const adjustment = transform.clone().multiply(source.invert());
    const aligned = origin.distanceToSquared(frame.position) < 1e-10 && entry.distanceToSquared(frame.forward) < 1e-12
      && entryUp.distanceToSquared(frame.up) < 1e-12 && piece.rotation === 0;
    const total = curves.reduce((sum, part) => sum + part.span, 0);
    const reference = curves.reduce((sum, part) => sum + part.curve.getLength(), 0);
    const scale = piece.length / Math.max(.001, reference);
    const steps = Math.max(piece.kind === 'shuffle' ? 100 : 3, Math.ceil(piece.length / .85));
    const points: Raw[] = [];
    let partIndex = 0, start = 0;
    for (let j = 0; j <= steps; j++) {
      const t = j / steps;
      const sample = total * t;
      while (partIndex < curves.length - 1 && sample > start + curves[partIndex].span) {
        start += curves[partIndex++].span;
      }
      const { curve, span } = curves[partIndex];
      const u = MathUtils.clamp((sample - start) / span, 0, 1);
      const v = 1 - u;
      const forward = curve.v1.clone().sub(curve.v0).multiplyScalar(v * v)
        .addScaledVector(curve.v2.clone().sub(curve.v1), 2 * v * u)
        .addScaledVector(curve.v3.clone().sub(curve.v2), u * u).normalize();
      if (!aligned) forward.applyQuaternion(adjustment);
      const up = (j === 0 ? frame.up : UP).clone();
      up.addScaledVector(forward, -up.dot(forward)).normalize();
      if (!up.lengthSq()) up.copy(frame.up);
      const position = curve.getPoint(u);
      if (!aligned || Math.abs(scale - 1) > 1e-10) position.sub(origin).multiplyScalar(scale).applyQuaternion(adjustment).add(frame.position);
      points.push({ position, forward, up, piece: index, t });
    }
    return points;
  }
  const flat = ['straight', 'start', 'short', 'long', 'tunnel', 'boost'].includes(piece.kind)
    && (!piece.controls || (piece.localControls && piece.controls.every(p => Math.abs(p[0]) + Math.abs(p[1]) < .0001)));
  const geometricLength = Math.max(piece.length, (piece.radius ?? 0) * Math.abs(piece.angle * Math.PI / 180));
  const steps = piece.kind === 'swapJump' ? Math.max(200, 100 * Math.ceil(geometricLength / 50)) : flat ? Math.max(4, Math.ceil(geometricLength / 1.43))
    : Math.max(piece.kind === 'doubleLoop' ? 176 : ['loop', 'asyncLoop', 'shuffle'].includes(piece.kind) ? 100 : 14,
      Math.ceil(geometricLength / .55), Math.ceil(Math.abs(piece.angle) / 2.2));
  const guide = piece.controls && [4, 6].includes(piece.controls.length) ? piece.controls.map(p => new Vector3(...p)) : null;
  if (guide && piece.localControls) {
    let baseLength = 0;
    for (let i = 1; i < guide.length; i++) baseLength += guide[i - 1].distanceTo(guide[i]);
    const scale = piece.length / Math.max(.01, baseLength);
    guide.forEach(p => p.multiplyScalar(scale));
  }
  const curve = guide?.length === 4
    ? new CubicBezierCurve3(guide[0], guide[1], guide[2], guide[3]) : null;
  const polynomial = [1, 5, 10, 10, 5, 1];
  function pointOnGuide(t: number) {
    if (curve) return curve.getPoint(t);
    const position = new Vector3();
    for (let i = 0; i < 6; i++) position.addScaledVector(guide![i], polynomial[i] * t ** i * (1 - t) ** (5 - i));
    return position;
  }
  function planned(t: number) {
    const u = MathUtils.clamp(t, 0, 1);
    const type = piece.kind;
    const vertical = type === 'vertical';
    const mapped = vertical ? u + Math.sin(u * TAU) / TAU : u;
    const position = pointOnGuide(mapped);
    if (!piece.localControls) return position;
    const bump = Math.sin(Math.PI * u) ** 2;
    const edge = gradeBlend(Math.min(1, Math.min(u, 1 - u) * 7));
    if (type === 'bridge' || type === 'spiral') position.y += (piece.rise ?? 2.2) * bump * edge;
    if (type === 'wave') position.y += piece.length * .035 * Math.sin(TAU * u) ** 2 * edge;
    if (type === 'jump') position.y += piece.length * .062 * bump * edge;
    if (vertical) position.y += Math.sin(TAU * u) * bump * piece.length * .11;
    if (type === 'chicane' || type === 'spiral') position.x += Math.sin(TAU * u) ** 3 * piece.length * .12 * (Math.sign(piece.angle) || 1);
    return position.applyQuaternion(transform).add(frame.position);
  }

  const points: Raw[] = [];
  const turning = bending(piece.kind) && Math.abs(piece.angle) > 1e-6;
  const angle = piece.angle * Math.PI / 180;
  const arc = piece.radius && turning ? Math.abs(angle) * piece.radius : piece.length;
  let turnX = 0, turnZ = 0;
  for (let j = 0; j <= steps; j++) {
    const t = j / steps;
    if (guide) {
      const forward = planned(t + INSET).sub(planned(t - INSET)).normalize();
      if (piece.localControls && (j === 0 || j === steps) && guide) {
        forward.copy(j === 0 ? guide[1].clone().sub(guide[0]) : guide[guide.length - 1].clone().sub(guide[guide.length - 2]));
        forward.applyQuaternion(transform).normalize();
      }
      const up = piece.localControls ? frame.up.clone() : frame.up.clone().lerp(UP, t);
      if (piece.localControls && piece.kind === 'vertical') {
        const across = new Vector3(1, 0, 0).applyQuaternion(transform);
        up.crossVectors(forward, across).normalize();
      } else up.addScaledVector(forward, -up.dot(forward)).normalize();
      if (piece.kind === 'bank' || piece.kind === 'spiral') {
        up.applyAxisAngle(forward, -(Math.sign(piece.angle) || 1) * (piece.bank ?? 18) * Math.PI / 180 * Math.sin(Math.PI * t) ** 2);
      }
      if (piece.kind === 'barrel') up.applyAxisAngle(forward, TAU * gradeBlend(t));
      points.push({ position: planned(t), forward, up, piece: index, t });
      continue;
    }
    const derivative = local(piece, t + INSET, width).sub(local(piece, t - INSET, width));
    if (turning) {
      const around = angle * easedTurn(t);
      if (j) {
        const before = angle * easedTurn((j - 1) / steps);
        const mid = angle * easedTurn((j - .5) / steps);
        turnX += arc * (Math.sin(before) + 4 * Math.sin(mid) + Math.sin(around)) / (6 * steps);
        turnZ += arc * (Math.cos(before) + 4 * Math.cos(mid) + Math.cos(around)) / (6 * steps);
      }
      derivative.x = Math.sin(around) * arc * 2 * INSET;
      derivative.z = Math.cos(around) * arc * 2 * INSET;
    }
    const forward = derivative.normalize();
    if (j === 0) forward.copy(FORWARD);
    if (j === steps) {
      const angle = bending(piece.kind) ? piece.angle * Math.PI / 180 : 0;
      if (piece.kind === 'vertical' && !piece.stock) forward.set(0, Math.sign(piece.angle || 1), 0);
      else forward.set(Math.sin(angle), 0, Math.cos(angle));
    }
    const across = ['loop', 'doubleLoop', 'vertical'].includes(piece.kind) ? new Vector3(1, 0, 0) : new Vector3().crossVectors(UP, forward).normalize();
    const up = new Vector3().crossVectors(forward, across).normalize();
    if (piece.kind === 'bank' || piece.kind === 'spiral') {
      up.applyAxisAngle(forward, -(piece.angle < 0 ? -1 : 1) * (piece.bank ?? 31) * Math.PI / 180 * Math.sin(Math.PI * t) ** 2);
    }
    if (piece.kind === 'barrel') up.applyAxisAngle(forward, TAU * t * t * (3 - 2 * t));
    const position = local(piece, t, width);
    if (turning) { position.x = turnX; position.z = turnZ; }
    position.applyQuaternion(transform).add(frame.position);
    forward.applyQuaternion(transform);
    up.applyQuaternion(transform);
    const blend = Math.min(1, t / .4);
    const initialRoll = (1 - blend * blend * (3 - 2 * blend)) * piece.rotation * Math.PI / 180;
    if (initialRoll) up.applyAxisAngle(forward, -initialRoll);
    points.push({ position, forward, up, piece: index, t });
  }
  return points;
}

export function compile(pieces: Piece[], inspect = true, width = 1, legacy = false): Course {
  let pose: Frame = { position: new Vector3(), forward: FORWARD, up: UP };
  const raw: Raw[] = [];
  const offsets: number[] = [];
  let brokenJoint = false;
  for (const [index, piece] of pieces.entries()) {
    offsets.push(raw.length);
    const points = evaluate(piece, pose, index, width, legacy);
    const entry = points[0];
    if (entry.position.distanceTo(pose.position) > .012 || entry.forward.dot(pose.forward) < .9998
      || entry.up.dot(pose.up) < .998) brokenJoint = true;
    pose = points[points.length - 1];
    raw.push(...points.slice(0, -1));
  }
  if (pieces.length) raw.push({ ...pose, piece: pieces.length - 1, t: 1 });
  const first = raw[0];
  const last = raw[raw.length - 1];
  let closed = !brokenJoint && raw.length > 2 && first.position.distanceTo(last.position) < .012
    && first.forward.dot(last.forward) > .9998 && first.up.dot(last.up) > .9998;
  let issue = brokenJoint ? 'Элементы не совпадают на стыке.' : !pieces.length ? 'Добавьте элементы трассы.' : closed ? '' : 'Совместите концы трассы или нажмите «Замкнуть».';
  if (closed) raw[raw.length - 1] = { ...last, position: first.position.clone(), forward: first.forward.clone(), up: first.up.clone() };
  let length = 0;
  const points: TrackPoint[] = raw.map((point, i) => {
    if (i) length += point.position.distanceTo(raw[i - 1].position);
    if (i && point.piece !== raw[i - 1].piece && point.forward.dot(raw[i - 1].forward) < .91) {
      closed = false;
      issue = 'Слишком резкий стык. Проверьте ориентацию элементов.';
    }
    const before = raw[i - 1] ?? (closed ? raw[raw.length - 2] : point);
    const after = raw[i + 1] ?? (closed ? raw[1] : point);
    const span = Math.max(.001, point.position.distanceTo(before.position) + point.position.distanceTo(after.position));
    const curvature = after.forward.clone().sub(before.forward).divideScalar(span);
    return { ...point, s: length, curvature, right: new Vector3().crossVectors(point.up, point.forward).normalize(),
      boost: legacy && pieces[point.piece].kind === 'boost' ? 4.5 * Math.sin(Math.PI * point.t) ** 2 : 0,
      stunt: !legacy && pieces[point.piece].kind === 'swapJump',
      gap: !legacy && pieces[point.piece].kind === 'swapJump' && point.t > JUMP_LIP && point.t < JUMP_LANDING,
      guided: !legacy && ['loop', 'asyncLoop', 'doubleLoop', 'taperLoop', 'swapJump', 'wovenLoop', 'mergeTaper'].includes(pieces[point.piece].kind)
        || !legacy && (pieces[point.piece].kind === 'mergeTaperTurn' && point.t > .354
          || pieces[point.piece].kind === 'doubleLoopExit' && point.t < .63),
      airborne: legacy && pieces[point.piece].kind === 'jump' && point.t > .36 && point.t < .48 };
  });
  // Bank the final road frames without feeding the roll back into socket placement.
  for (const [i, point] of points.entries()) {
    const piece = pieces[point.piece];
    if (!piece.spline || !legacy && piece.kind !== 'bank' && piece.kind !== 'spiral') continue;
    const before = pieces[(point.piece - 1 + pieces.length) % pieces.length];
    const after = pieces[(point.piece + 1) % pieces.length];
    const entry = (closed || point.piece > 0) && before?.spline ? 1 : gradeBlend(Math.min(1, point.t * piece.length / 14));
    const exit = (closed || point.piece < pieces.length - 1) && after?.spline ? 1 : gradeBlend(Math.min(1, (1 - point.t) * piece.length / 14));
    const curvature = point.curvature.dot(point.right);
    const bankLimit = !legacy && piece.kind === 'bank' ? Math.PI / 4
      : piece.stock ? (piece.kind === 'bank' || piece.kind === 'spiral' ? .46 : .33) : .46;
    const helixBlend = piece.kind === 'spiral' && piece.stock
      ? gradeBlend(Math.max(0, Math.min(1, (point.t - .11) * 9, (.89 - point.t) * 9))) : 1;
    const angle = -bankLimit * Math.tanh(curvature * 97) * entry * exit * helixBlend;
    point.up = point.up.clone().applyAxisAngle(point.forward, angle);
    point.right.crossVectors(point.up, point.forward).normalize();
    if (closed && i === points.length - 1) {
      point.up.copy(points[0].up);
      point.right.copy(points[0].right);
    }
  }
  if (inspect && points.length > 2 && intersects(points, length, closed)) {
    closed = false;
    issue = 'Участки слишком близко. Разведите их по высоте или в плане.';
  }
  return { points, closed, length, offsets, issue };
}

export function intersects(points: TrackPoint[], length: number, closed: boolean) {
  const grid = new Map<string, TrackPoint[]>();
  const limit = 2.35;
  const key = (x: number, y: number, z: number) => x + ':' + y + ':' + z;
  for (const point of points) {
    const p = point.position;
    const x = Math.floor(p.x / limit), y = Math.floor(p.y / limit), z = Math.floor(p.z / limit);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      for (const other of grid.get(key(x + a, y + b, z + c)) ?? []) {
        const separation = point.s - other.s;
        if (separation > 4.3 && (!closed || length - separation > 4.3)
          && p.distanceToSquared(other.position) < limit ** 2) return true;
      }
    }
    const cell = key(x, y, z);
    if (!grid.has(cell)) grid.set(cell, []);
    grid.get(cell)!.push(point);
  }
  return false;
}

export function autoClose(pieces: Piece[], width = 1, check?: (candidate: Piece[]) => boolean, tail?: Piece): Piece[] | null {
  const valid = check ?? ((candidate: Piece[]) => compile(candidate, true, width).closed);
  const course = compile(pieces, false, width);
  const assembled = tail ? [...pieces, tail] : pieces;
  if (compile(assembled, false, width).closed && valid(assembled)) return assembled;
  if (!course.points.length) return null;
  const end = course.points[course.points.length - 1];
  const first = course.points[0];
  const start = tail ? { ...first, position: first.position.clone().addScaledVector(first.forward, -tail.length) } : first;
  const distance = end.position.distanceTo(start.position);
  for (const extra of [12, 24, 40, 64, 100, 160, 240]) {
    const handle = distance * .5 + extra;
    const controls = [end.position, end.position.clone().addScaledVector(end.forward, handle),
      start.position.clone().addScaledVector(start.forward, -handle), start.position];
    const closing: Piece = { ...defaultPiece('join'), length: Math.min(2400, distance + handle * 1.3),
      controls: controls.map(p => p.toArray()) };
    const candidate = tail ? [...pieces, closing, tail] : [...pieces, closing];
    if (valid(candidate)) return candidate;
  }
  // Route around a straight or U-shaped layout using tangent-matched cubic legs.
  const side = new Vector3().crossVectors(UP, start.forward);
  for (const sign of [1, -1]) for (const width of [16, 30, 55, 100, 180]) {
    const a = end.position.clone().addScaledVector(end.forward, width).addScaledVector(side, width * sign);
    const b = start.position.clone().addScaledVector(start.forward, -width).addScaledVector(side, width * sign);
    const middle = b.clone().sub(a).normalize();
    if (middle.lengthSq() < .5) continue;
    const frames = [end, { position: a, forward: middle }, { position: b, forward: middle }, start];
    const additional = frames.slice(1).map((next, i) => {
      const prev = frames[i];
      const length = prev.position.distanceTo(next.position);
      const handle = Math.max(3, length * .42);
      return { ...defaultPiece('join'), length: length * 1.8, controls: [
        prev.position.toArray(), prev.position.clone().addScaledVector(prev.forward, handle).toArray(),
        next.position.clone().addScaledVector(next.forward, -handle).toArray(), next.position.toArray(),
      ] };
    });
    const candidate = tail ? [...pieces, ...additional, tail] : [...pieces, ...additional];
    if (valid(candidate)) return candidate;
  }
  return null;
}
