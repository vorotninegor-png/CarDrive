
import { Vector3 } from 'three';
import type { Course } from './track';
import { LANE_SPACE } from './network';

const CELL = 7;
const RADIUS = .23;
const SKY = new Vector3(0, 1, 0);
interface Box {
  center: Vector3;
  axes: [Vector3, Vector3, Vector3];
  half: [number, number, number];
  index: number;
  openStart: boolean;
  openEnd: boolean;
}
export interface Hit { time: number; normal: Vector3; index: number; rail: number }

export class RoadCollision {
  private readonly grid = new Map<number, number[]>();
  private readonly visited = new Set<number>();
  private readonly delta = new Vector3();
  private readonly local = new Vector3();
  private readonly start = new Vector3();
  private readonly hitNormal = new Vector3();

  private readonly minimum = new Vector3();
  private readonly maximum = new Vector3();
  private readonly box: Box = { center: new Vector3(), axes: [new Vector3(), new Vector3(), new Vector3()],
    half: [.83 + RADIUS, .085 + RADIUS, 0], index: 0, openStart: false, openEnd: false };

  constructor(private readonly courses: Course[], private readonly flat?: { course: Course; piece: number }) {
    for (const [rail, course] of courses.entries()) for (let i = 0; i < course.points.length - 1; i += 2) {
      if (rail && course.points[i].merged && course.points[i + 1].merged) continue;
      if (course.points[i].gap || course.points[i + 1].gap || course.points[i + 2]?.gap) continue;
      const wide = this.isFlat(i);
      if (wide && rail !== 0) continue;
      const surface = wide ? this.flat!.course : course;
      const a = surface.points[i].position;
      const b = surface.points[Math.min(i + 2, surface.points.length - 1)].position;
      const expansion = 1.45 + (wide ? (courses.length - 1) * LANE_SPACE / 2 : 0);
      const minimum = this.minimum.copy(a).min(b).addScalar(-expansion);
      const maximum = this.maximum.copy(a).max(b).addScalar(expansion);
      const id = i * 4 + rail;
      this.walkCells(minimum, maximum, key => {
        let entries = this.grid.get(key);
        if (!entries) { entries = []; this.grid.set(key, entries); }
        entries.push(id);
      });
    }
  }

  private isFlat(index: number) {
    return !!this.flat && this.flat.course.points[index].piece === this.flat.piece;
  }

  private makeBox(id: number) {
    const i = Math.floor(id / 4);
    const wide = this.isFlat(i);
    const course = wide ? this.flat!.course : this.courses[id % 4];
    const a = course.points[i];
    const b = course.points[Math.min(i + 2, course.points.length - 1)];
    const box = this.box;
    const [right, up, tangent] = box.axes;
    tangent.copy(b.position).sub(a.position);
    const length = tangent.length();
    if (length < 1e-5) return undefined;
    tangent.divideScalar(length);
    right.copy(a.up).cross(tangent).normalize();
    up.copy(tangent).cross(right).normalize();
    box.center.copy(a.position).lerp(b.position, .5).addScaledVector(up, -.078);
    box.half[0] = .83 + RADIUS + (wide ? (this.courses.length - 1) * LANE_SPACE / 2 : 0);
    box.half[2] = length / 2 + RADIUS + .07;
    box.index = i;
    box.openStart = !course.closed && i === 0;
    box.openEnd = !course.closed && i + 2 >= course.points.length - 1;
    return box;
  }

  private walkCells(minimum: Vector3, maximum: Vector3, visit: (key: number) => void) {
    for (let x = Math.floor(minimum.x / CELL); x <= Math.floor(maximum.x / CELL); x++) {
      for (let y = Math.floor(minimum.y / CELL); y <= Math.floor(maximum.y / CELL); y++) {
        for (let z = Math.floor(minimum.z / CELL); z <= Math.floor(maximum.z / CELL); z++) visit((x * 65536 + z) * 32768 + y);
      }
    }
  }

  private intersect(box: Box, start: Vector3, delta: Vector3) {
    const local = this.local.copy(start).sub(box.center);
    let enter = -Infinity, exit = Infinity, direction = 1, axis = 0;
    let closest = Infinity, insideAxis = 0, insideDirection = 1;
    for (let i = 0; i < 3; i++) {
      const origin = local.dot(box.axes[i]);
      const speed = delta.dot(box.axes[i]);
      const h = box.half[i];
      const boundary = h - Math.abs(origin);
      const externalFace = i !== 2 || (origin < 0 ? box.openStart : box.openEnd);
      if (externalFace && boundary < closest) { closest = boundary; insideAxis = i; insideDirection = origin < 0 ? -1 : 1; }
      if (Math.abs(speed) < 1e-9) {
        if (Math.abs(origin) > h) return Infinity;
        continue;
      }
      const a = (-h - origin) / speed;
      const b = (h - origin) / speed;
      const near = Math.min(a, b);
      if (near > enter) {
        enter = near;
        axis = i;
        direction = speed < 0 ? 1 : -1;
      }
      exit = Math.min(exit, Math.max(a, b));
      if (enter > exit || enter > 1 || exit < 0) return Infinity;
    }
    if (enter < 0) {
      if (closest < -1e-6 || delta.dot(box.axes[insideAxis]) * insideDirection >= 0) return Infinity;
      this.hitNormal.copy(box.axes[insideAxis]).multiplyScalar(insideDirection);
      return 0;
    }
    if (axis === 2 && !(direction < 0 ? box.openStart : box.openEnd)) return Infinity;
    this.hitNormal.copy(box.axes[axis]).multiplyScalar(direction);
    return enter;
  }

  sweep(from: Vector3, to: Vector3, forward: Vector3, up = SKY): Hit | undefined {
    const delta = this.delta.copy(to).sub(from);
    const min = this.minimum.copy(from).min(to).addScalar(-1.22);
    const max = this.maximum.copy(from).max(to).addScalar(1.22);
    let best = 1.0001, index = -1, rail = -1;
    const normal = new Vector3();
    this.visited.clear();
    this.walkCells(min, max, key => {
      for (const id of this.grid.get(key) ?? []) {
        if (this.visited.has(id)) continue;
        this.visited.add(id);
        const box = this.makeBox(id);
        if (!box) continue;
        for (const offset of [-.74, 0, .74]) {
          const start = this.start.copy(from).addScaledVector(up, .27).addScaledVector(forward, offset);
          const t = this.intersect(box, start, delta);
          if (t >= best) continue;
          best = t;
          index = box.index;
          rail = id % 4;
          normal.copy(this.hitNormal);
        }
      }
    });
    return index < 0 ? undefined : { time: best, normal, index, rail };
  }
}
