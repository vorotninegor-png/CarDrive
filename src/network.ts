import { JUMP_LANDING, JUMP_LIP, jumpProfile } from './jump';
import { tunnelOffset } from './tunnels';
import { mergeWidth } from './track-shapes';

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
  permutation: number[];
  flatShuffle: boolean;
  closed: boolean;
  issue: string;
  problems: Set<number>;
}
function cycleCoversAll(permutation: readonly number[]) {
  const visited = new Set<number>();
  let lane = 0;
  while (!visited.has(lane)) {
    visited.add(lane);
    lane = permutation[lane];
  }
  return visited.size === permutation.length;
}

export function compileLayout(layout: Layout, inspect = true, legacyShuffle = false): Network {
  const count = Math.max(1, Math.min(4, layout.lanes ?? 1));
  const base = compile(layout.pieces, false, count, legacyShuffle);
  let problems = new Set<number>();
  const shuffles = layout.pieces.flatMap((piece, index) => piece.kind === 'shuffle' ? [index] : []);
  const direction = legacyShuffle ? 1 : count - 1;
  const switchLane = (part: number, lane: number) => layout.pieces[part].kind === 'shuffle' ? (lane + direction) % count
    : !legacyShuffle && layout.pieces[part].kind === 'swapJump' ? count - 1 - lane
    : !legacyShuffle && layout.pieces[part].kind === 'wovenLoop' ? (lane + 1) % count : lane;
  const permutation = Array.from({ length: count }, (_, lane) =>
    layout.pieces.reduce((current, _part, i) => switchLane(i, current), lane));
  const shift = permutation[0];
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
  } else if (base.closed && !cycleCoversAll(permutation)) {
    issue = 'Перестановки за круг должны образовать один цикл по всем дорожкам.';
  }
  const courses = Array.from({ length: count }, (_, start) => {
    let lane = start;
    let length = 0;
    let previous: Vector3 | undefined;
    let activePiece = -1;
    const points: TrackPoint[] = base.points.map((point, i) => {
      if (activePiece !== point.piece && activePiece >= 0) lane = switchLane(activePiece, lane);
      activePiece = point.piece;
      const kind = layout.pieces[point.piece].kind;
      const position = point.position.clone();
      let lateral = laneOffset(lane, count);
      let up = point.up.clone();
      let nextLane = lane;
      let guided = point.guided;
      let airTrick: TrackPoint['airTrick'];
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

      const merge = !legacyShuffle && (kind === 'mergeTaper' || kind === 'mergeTaperTurn')
        ? mergeWidth(point.t, kind === 'mergeTaperTurn') : 0;
      const mergeZone = merge > 0;
      if (mergeZone) lateral *= 1 - merge;
      if (!legacyShuffle && kind === 'tunnelSplit') lateral += tunnelOffset(lane, count, point.t);
      if (!legacyShuffle && kind === 'splitDoubleLoop' && count > 1) {
        const t = point.t;
        const split = smooth((t - .465) / .12) * smooth((.91 - t) / .11);
        lateral += (lane < Math.floor(count / 2) ? -1 : 1) * 2.4 * split;
      }
      if (!legacyShuffle && kind === 'swapJump') {
        const exit = switchLane(point.piece, lane);
        const shape = jumpProfile(point.t, layout.pieces[point.piece].length, lane, lateral, laneOffset(exit, count),
          layout.pieces[point.piece].jumpAngles);
        lateral = shape.lateral;
        const outside = lane === 0 || lane === count - 1;
        const seed = layout.world?.seed ?? layout.name;
        const variant = (point.piece + (seed.charCodeAt(0) || 0) + (seed.charCodeAt(seed.length - 1) || 0)) % 2 ? -1 : 1;
        const sign = variant * (lane < Math.ceil(count / 2) ? 1 : -1);
        airTrick = { axis: outside ? 'roll' : 'pitch', sign };
        if (outside && point.t < JUMP_LIP) up.applyAxisAngle(point.forward, sign * .38 * smooth((point.t - .22) / .19));
        position.addScaledVector(point.up, shape.height);
        if (point.t >= JUMP_LANDING) nextLane = exit;
      }

      if (kind === 'asyncLoop' || !legacyShuffle && kind === 'wovenLoop' || (layout.pieces[point.piece].localControls && (kind === 'loop' || legacyShuffle && kind === 'doubleLoop'))) {
        const repetitions = kind === 'doubleLoop' ? 2 : 1;
        const section = point.t * repetitions;
        const phaseTime = section - Math.min(repetitions - 1, Math.floor(section));
        const woven = kind === 'wovenLoop';
        const stagger = kind === 'asyncLoop' || woven ? .08 * lane / Math.max(1, count - 1) : 0;
        const entry = .18 + stagger;
        const exit = (woven ? .53 : .73) + stagger;
        if (!legacyShuffle) guided = phaseTime >= entry && phaseTime <= exit;
        const length = layout.pieces[point.piece].length / repetitions;
        const radius = woven ? 10 + lane * 4.2 : layout.pieces[point.piece].radius ?? Math.min(10, Math.max(4.7, length * .13));
        const axis = woven ? length * .31 + lane * .40 : length * (.26 + stagger);
        const bottom = woven ? 2 + (count - 1 - lane) * 4.2 : 0;
        const drift = 2.5 + (count - 1) * 1.87;
        let along: number;
        if (phaseTime <= entry) {
          along = axis * phaseTime / entry;
          if (woven) position.addScaledVector(point.up, bottom * smooth(phaseTime / entry));
        } else if (phaseTime < exit) {
          const portion = (phaseTime - entry) / (exit - entry);
          const angle = portion * 2 * Math.PI;
          along = axis + radius * Math.sin(angle);
          lateral += drift * smooth(portion);
          position.addScaledVector(point.up, bottom + radius * (1 - Math.cos(angle)));
          up = point.up.clone().multiplyScalar(Math.cos(angle)).addScaledVector(point.forward, -Math.sin(angle));
        } else {
          const rejoin = (phaseTime - exit) / (1 - exit);
          along = axis + (length - axis) * rejoin;
          lateral += drift * (1 - smooth(rejoin));
          if (woven) position.addScaledVector(point.up, bottom * (1 - smooth(rejoin)));
        }
        position.addScaledVector(point.forward, along - length * phaseTime);
        if (woven && count > 1) {
          const progress = (phaseTime - entry) / (exit - entry);
          const cross = smooth((progress - .18) / .67);
          const exitLane = switchLane(point.piece, lane);
          if (cross >= .5) nextLane = exitLane;
          lateral += (laneOffset(exitLane, count) - laneOffset(lane, count)) * cross;
        }
      }
      position.addScaledVector(point.right, lateral);
      if (previous) length += previous.distanceTo(position);
      previous = position;
      const last = i === base.points.length - 1;
      return { ...point, guided, airTrick, mergeZone, merged: merge > .999, position, up, forward: point.forward.clone(), right: point.right.clone(),
        curvature: point.curvature.clone(), s: length, lane: last && kind === 'shuffle' ? (lane + direction) % count : nextLane };
    });
    for (let i = 1; i < points.length - 1; i++) {
      const p = points[i], a = points[i - 1], b = points[i + 1];
      const from = a.gap && !p.gap ? p : a;
      const to = b.gap && !p.gap ? p : b;
      p.forward.copy(to.position).sub(from.position).normalize();
      p.up.addScaledVector(p.forward, -p.up.dot(p.forward)).normalize();
      p.right.crossVectors(p.up, p.forward).normalize();
    }
    return { ...base, points, length, closed: base.closed && !issue, issue };
  });
  // Measure tangent change over arc length, including across the physical lane-to-lane seam.
  for (const [lane, course] of courses.entries()) {
    const previous = courses[permutation.indexOf(lane)];
    const next = courses[permutation[lane]];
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
      // The guide stops at the lip. Samples across a jump gap cannot define rail curvature.
      if (p.airTrick && (a.gap || b.gap)) {
        if (p.gap || a.gap && b.gap) p.curvature.set(0, 0, 0);
        else if (a.gap) p.curvature.copy(b.forward).sub(p.forward).divideScalar(Math.max(.02, to - p.s));
        else p.curvature.copy(p.forward).sub(a.forward).divideScalar(Math.max(.02, p.s - from));
      } else p.curvature.copy(b.forward).sub(a.forward).divideScalar(Math.max(.02, to - from));
    }
  }
  if (inspect && base.closed && !issue && courses.length > 0) {
    const connected = courses.every((course, i) => {
      const last = course.points.at(-1)!;
      const next = courses[permutation[i]].points[0];
      return last.position.distanceTo(next.position) < .025 && last.up.dot(next.up) > .999
        && last.forward.dot(next.forward) > .999;
    });
    if (!connected) issue = 'Концы направляющих не совпадают.';

  }
  if (inspect && base.points.length > 2) {
    problems = conflicts(courses, permutation, base.closed, layout.pieces, !legacyShuffle);
    if (problems.size && (legacyShuffle || !issue || issue === base.issue)) issue = 'Полотно или габарит машины пересекает другой участок.';
  }
  const closed = base.closed && !issue;
  courses.forEach(course => { course.closed = closed; course.issue = issue; });
  return { base, courses, count, shift, permutation, flatShuffle: !legacyShuffle, closed, issue, problems };
}
