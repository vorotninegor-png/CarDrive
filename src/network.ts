
import { Vector3 } from 'three';
import { conflicts } from './clearance';
import { compile, type Course, type Layout, type TrackPoint } from './track';

export const LANE_SPACE = 1.72;
export const laneOffset = (index: number, count: number) => (index - (count - 1) / 2) * LANE_SPACE;
const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t ** 3 * (10 + t * (-15 + 6 * t));
};
export interface Network {
  base: Course;
  courses: Course[];
  count: number;
  shift: number;
  flatShuffle: boolean;
  closed: boolean;
  issue: string;
  problems: Set<number>;
}
function cycleCoversAll(shift: number, count: number) {
  if (count === 1) return true;
  let lane = shift % count, visited = 1;
  while (lane !== 0 && visited < count) {
    lane = (lane + shift) % count;
    visited++;
  }
  return visited === count;
}

export function compileLayout(layout: Layout, inspect = true, legacyShuffle = false): Network {
  const count = Math.max(1, Math.min(4, layout.lanes ?? 1));
  const base = compile(layout.pieces, false, count, legacyShuffle);
  let problems = new Set<number>();
  const shuffles = layout.pieces.flatMap((piece, index) => piece.kind === 'shuffle' ? [index] : []);
  const direction = legacyShuffle ? 1 : count - 1;
  const shift = shuffles.length * direction % count;
  let issue = base.issue;
  const marker = layout.pieces.findIndex(piece => piece.kind === 'start');
  if (marker > 0 || layout.pieces.filter(piece => piece.kind === 'start').length > 1) {
    issue = 'Старт / финиш должен быть первым и единственным таким элементом.';
  } else if (count === 1 && shuffles.length > 0) {
    issue = 'Перемешивание доступно для двух и более дорожек.';
  } else if (!legacyShuffle && count > 1 && (shuffles.length > 1
    || shuffles.length === 1 && shuffles[0] !== layout.pieces.length - 1
    || base.closed && shuffles.length !== 1)) {
    issue = 'Для нескольких дорожек нужно одно перемешивание, последней деталью перед стартом / финишем.';
  } else if (!legacyShuffle && shuffles.length === 1 && base.points.slice(base.offsets[shuffles[0]])
    .some(point => point.piece === shuffles[0] && (Math.abs(point.forward.y) > .002 || point.up.y < .9999))) {
    issue = 'Перемешивание должно лежать горизонтально, без подъёма и крена.';
  } else if (base.closed && !cycleCoversAll(shift, count)) {
    issue = 'Перестановки за круг должны образовать один цикл по всем дорожкам.';
  }
  const courses = Array.from({ length: count }, (_, start) => {
    let lane = start;
    let length = 0;
    let previous: Vector3 | undefined;
    let activePiece = -1;
    const points: TrackPoint[] = base.points.map((point, i) => {
      if (activePiece !== point.piece && activePiece >= 0 && layout.pieces[activePiece].kind === 'shuffle') lane = (lane + direction) % count;
      activePiece = point.piece;
      const kind = layout.pieces[point.piece].kind;
      const position = point.position.clone();
      let lateral = laneOffset(lane, count);
      let up = point.up.clone();
      let nextLane = lane;
      if (kind === 'shuffle' && count > 1) {
        nextLane = (lane + direction) % count;
        const crossing = legacyShuffle ? smooth((point.t - .30) / .40) : smooth((point.t - .10) / .80);
        lateral += (laneOffset(nextLane, count) - lateral) * crossing;
        if (legacyShuffle && lane === count - 1) {
          const rise = Math.min(smooth(point.t / .33), smooth((1 - point.t) / .33));
          position.addScaledVector(point.up, rise * 3.05);
        }
        if (point.t < .5) nextLane = lane;
      }

      if (kind === 'asyncLoop' || (layout.pieces[point.piece].localControls && (kind === 'loop' || legacyShuffle && kind === 'doubleLoop'))) {
        const repetitions = kind === 'doubleLoop' ? 2 : 1;
        const section = point.t * repetitions;
        const phaseTime = section - Math.min(repetitions - 1, Math.floor(section));
        const stagger = kind === 'asyncLoop' ? .08 * lane / Math.max(1, count - 1) : 0;
        const entry = .18 + stagger;
        const exit = .73 + stagger;
        const length = layout.pieces[point.piece].length / repetitions;
        const radius = layout.pieces[point.piece].radius ?? Math.min(10, Math.max(4.7, length * .13));
        const axis = length * (.26 + stagger);
        const drift = 2.5 + (count - 1) * 1.87;
        let along: number;
        if (phaseTime <= entry) {
          along = axis * phaseTime / entry;
        } else if (phaseTime < exit) {
          const portion = (phaseTime - entry) / (exit - entry);
          const angle = portion * 2 * Math.PI;
          along = axis + radius * Math.sin(angle);
          lateral += drift * smooth(portion);
          position.addScaledVector(point.up, radius * (1 - Math.cos(angle)));
          up = point.up.clone().multiplyScalar(Math.cos(angle)).addScaledVector(point.forward, -Math.sin(angle));
        } else {
          const rejoin = (phaseTime - exit) / (1 - exit);
          along = axis + (length - axis) * rejoin;
          lateral += drift * (1 - smooth(rejoin));
        }
        position.addScaledVector(point.forward, along - length * phaseTime);
      }
      position.addScaledVector(point.right, lateral);
      if (previous) length += previous.distanceTo(position);
      previous = position;
      const last = i === base.points.length - 1;
      return { ...point, position, up, forward: point.forward.clone(), right: point.right.clone(),
        curvature: point.curvature.clone(), s: length, lane: last && kind === 'shuffle' ? (lane + direction) % count : nextLane };
    });
    for (let i = 1; i < points.length - 1; i++) {
      const p = points[i], a = points[i - 1], b = points[i + 1];
      p.forward.copy(b.position).sub(a.position).normalize();
      p.up.addScaledVector(p.forward, -p.up.dot(p.forward)).normalize();
      p.right.crossVectors(p.up, p.forward).normalize();
    }
    return { ...base, points, length, closed: base.closed && !issue, issue };
  });
  // Measure tangent change over arc length, including across the physical lane-to-lane seam.
  for (const [lane, course] of courses.entries()) {
    const previous = courses[(lane - shift + count) % count];
    const next = courses[(lane + shift) % count];
    let left = 0, right = 0;
    for (const [i, p] of course.points.entries()) {
      while (left + 1 < i && p.s - course.points[left + 1].s >= .65) left++;
      while (right + 1 < course.points.length && course.points[right].s - p.s < .65) right++;
      let a = course.points[left], b = course.points[right];
      let from = a.s, to = b.s;
      if (base.closed && p.s < .65 && previous.points.length > 2) {
        let index = previous.points.length - 2;
        while (index > 0 && previous.length - previous.points[index].s + p.s < .65) index--;
        a = previous.points[index];
        from = a.s - previous.length;
      }
      if (base.closed && course.length - p.s < .65 && next.points.length > 2) {
        let index = 1;
        while (index + 1 < next.points.length && next.points[index].s + course.length - p.s < .65) index++;
        b = next.points[index];
        to = course.length + b.s;
      }
      p.curvature.copy(b.forward).sub(a.forward).divideScalar(Math.max(.02, to - from));
    }
  }
  if (inspect && base.closed && !issue && courses.length > 0) {
    const connected = courses.every((course, i) => {
      const last = course.points.at(-1)!;
      const next = courses[(i + shift) % count].points[0];
      return last.position.distanceTo(next.position) < .025 && last.up.dot(next.up) > .999
        && last.forward.dot(next.forward) > .999;
    });
    if (!connected) issue = 'Концы направляющих не совпадают.';

  }
  if (inspect && base.points.length > 2) {
    problems = conflicts(courses, shift, base.closed, layout.pieces, !legacyShuffle);
    if (problems.size && (legacyShuffle || !issue || issue === base.issue)) issue = 'Полотно или габарит машины пересекает другой участок.';
  }
  const closed = base.closed && !issue;
  courses.forEach(course => { course.closed = closed; course.issue = issue; });
  return { base, courses, count, shift, flatShuffle: !legacyShuffle, closed, issue, problems };
}
