
import { Vector3 } from 'three';
import type { Course, Piece } from './track';

interface Span {
  position: Vector3;
  axes: [Vector3, Vector3, Vector3];
  half: [number, number, number];
  rail: number;
  piece: number;
  mergeZone: boolean;
  t: number;
  from: number;
  to: number;
}

const CELL = 3.1;
const between = new Vector3();
const cross = new Vector3();
function separates(axis: Vector3, a: Span, b: Span) {
  if (axis.lengthSq() < 1e-7) return false;
  let extent = 0;
  for (let i = 0; i < 3; i++) extent += Math.abs(axis.dot(a.axes[i])) * a.half[i] + Math.abs(axis.dot(b.axes[i])) * b.half[i];
  return Math.abs(axis.dot(between)) >= extent - 1e-6;
}
function overlap(a: Span, b: Span) {
  between.copy(a.position).sub(b.position);
  if (between.lengthSq() > (a.half[2] + b.half[2] + 1.9) ** 2) return false;
  for (const axis of a.axes) if (separates(axis, a, b)) return false;
  for (const axis of b.axes) if (separates(axis, a, b)) return false;
  for (const u of a.axes) for (const v of b.axes) if (separates(cross.crossVectors(u, v), a, b)) return false;
  return true;
}

export function conflicts(courses: Course[], shift: number | readonly number[], closed: boolean, pieces: Piece[] = [], flatShuffle = false) {
  const grid = new Map<number, Span[]>();
  const problems = new Set<number>();
  // A full-width stunt is a single structure. Reserve the entire footprint,
  // including the space above/below the flight envelope and between rails.
  const base = courses[0];
  for (const [part, piece] of pieces.entries()) {
    if (piece.kind !== 'swapJump' || !base?.points[base.offsets[part]]?.stunt) continue;
    const origin = base.points[base.offsets[part]];
    const delta = new Vector3();
    const halfWidth = 5 + (courses.length - 1) * 4.5;
    for (const route of courses) for (const point of route.points) {
      if (point.piece === part) continue;
      delta.copy(point.position).sub(origin.position);
      const along = delta.dot(origin.forward);
      if (along < 4 || along > piece.length - 4 || Math.abs(delta.dot(origin.right)) > halfWidth) continue;
      problems.add(part);
      problems.add(point.piece);
    }
  }
  const key = (x: number, y: number, z: number) => (x * 65536 + z) * 8192 + y;
  const next = (rail: number) => typeof shift === 'number' ? (rail + shift) % courses.length : shift[rail];
  function neighbours(a: Span, b: Span) {
    if (a.rail === b.rail && Math.max(a.from - b.to, b.from - a.to) < 2.5) return true;
    if (a.rail !== b.rail && a.piece === b.piece && a.mergeZone && b.mergeZone && Math.abs(a.t - b.t) < .024) return true;
    if (flatShuffle && a.rail !== b.rail && a.piece === b.piece && pieces[a.piece]?.kind === 'shuffle') return true;
    if (!closed) return false;
    return courses[a.rail].length - a.to + b.from < 2.5 && next(a.rail) === b.rail
      || courses[b.rail].length - b.to + a.from < 2.5 && next(b.rail) === a.rail;
  }
  for (const [rail, route] of courses.entries()) {
    for (let i = 0; i + 1 < route.points.length;) {
      let j = i + 1;
      while (j + 1 < route.points.length && route.points[j + 1].s - route.points[i].s < 1.15) j++;
      const a = route.points[i], b = route.points[j];
      i = j;
      const forward = b.position.clone().sub(a.position);
      const size = forward.length();
      if (size < 1e-4) continue;
      forward.divideScalar(size);
      const across = a.up.clone().add(b.up).cross(forward).normalize();
      if (across.lengthSq() < .9) { problems.add(a.piece); continue; }
      const up = forward.clone().cross(across).normalize();
      const covered = pieces[a.piece]?.kind === 'tunnel';
      const span: Span = { position: a.position.clone().lerp(b.position, .5).addScaledVector(up, covered ? .754 : .31),
        axes: [across, up, forward], half: [.817, covered ? .87 : .445, size / 2 + .025], rail, piece: a.piece, mergeZone: !!a.mergeZone, t: a.t, from: a.s, to: b.s };
      const p = span.position;
      const x = Math.floor(p.x / CELL), y = Math.floor(p.y / CELL), z = Math.floor(p.z / CELL);
      for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) for (let w = -1; w <= 1; w++) {
        for (const other of grid.get(key(x+u, y+v, z+w)) ?? []) {
          if (neighbours(span, other) || !overlap(span, other)) continue;
          problems.add(span.piece);
          problems.add(other.piece);
        }
      }
      const cell = key(x,y,z);
      let entries = grid.get(cell);
      if (!entries) { entries = []; grid.set(cell, entries); }
      entries.push(span);
    }
  }
  return problems;
}
