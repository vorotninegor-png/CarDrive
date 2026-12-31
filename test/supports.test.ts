import { Vector3 } from 'three';
import { expect, it } from 'vitest';
import { compileLayout, type Network } from '../src/network';
import { stockPiece } from '../src/stock';
import { DECK_DEPTH, ROAD_HALF_WIDTH, tableSurface, trackSupports } from '../src/supports';
import type { Course, TrackPoint } from '../src/track';

it('keeps the floor below the lowest banked lane edge', () => {
  const net = compileLayout({ name: 'bank', lanes: 4, pieces: [stockPiece('bank')] });
  const floor = tableSurface(net, ['bank']);
  let lowest = Infinity;
  for (const lane of net.courses) for (const p of lane.points) {
    lowest = Math.min(lowest, p.position.y - Math.abs(p.right.y) * ROAD_HALF_WIDTH - DECK_DEPTH * p.up.y);
  }
  expect(floor).toBeLessThan(lowest - .08);
  expect(floor).toBeLessThan(-.69);
});

it('keeps the lower road clear of bridge legs and caps supports below the deck', () => {
  function run(raised: boolean): Course {
    const forward = new Vector3(Number(raised), 0, Number(!raised));
    const up = new Vector3(0, 1, 0);
    const right = new Vector3().crossVectors(up, forward);
    const points = Array.from({ length: 61 }, (_, i): TrackPoint => ({
      s: i, t: i / 60, piece: 0, position: raised ? new Vector3(i - 27, 6, 0) : new Vector3(0, 0, i - 46),
      curvature: new Vector3(), forward, up, right, airborne: false,
    }));
    return { points, length: 60, offsets: [0], closed: false, issue: '' };
  }
  const base = run(true), lower = run(false);
  const net: Network = { base, count: 2, courses: [base, lower], shift: 0, closed: false, issue: '', problems: new Set() };
  const floor = tableSurface(net, ['bridge']);
  const frames = trackSupports(net, ['bridge'], floor, true);
  expect(frames.has(27)).toBe(false);
  const safe = frames.get(18)!;
  expect(safe).toHaveLength(5);
  for (const part of safe) {
    expect(part.center.y - part.size.y / 2).toBeGreaterThanOrEqual(floor - .0001);
    expect(part.center.y + part.size.y / 2).toBeLessThan(6 - DECK_DEPTH);
  }
});

it('leaves the ballistic gap free of support frames', () => {
  const net = compileLayout({ name: 'Трамплин', lanes: 4, pieces: [stockPiece('swapJump')] });
  const frames = trackSupports(net, ['swapJump'], tableSurface(net, ['swapJump']), true);
  expect(frames.size).toBeGreaterThan(0);
  expect(net.base.points.some(point => point.gap)).toBe(true);
  for (const index of frames.keys()) expect(net.base.points[index].gap).toBe(false);
});
