import { Driver, pointIndex } from './driver';
import type { Layout } from './track';

export const BOOST_SPEED = 200 / 3.6;
export const BOOST_PHASE = .7;
export const BOOST_RECHARGE = 1.5;

export function boostPads(layout: Layout, random = Math.random, allowed = (_index: number) => true) {
  const count = layout.lanes ?? 1;
  const choose = (previous: number) => previous < 0 ? Math.floor(random() * count)
    : (previous + 1 + Math.floor(random() * (count - 1))) % count;
  const pads = layout.pieces.flatMap((part, piece) => part.kind === 'boost' && allowed(piece)
    ? [{ piece, lane: choose(-1), remaining: BOOST_PHASE, blue: false }] : []);
  const byPiece = new Map(pads.map(pad => [pad.piece, pad]));
  const occupants = new Map<Driver, number>();
  let revision = 0;
  return {
    pads,
    get revision() { return revision; },
    step(dt: number, cars: Driver[]) {
      if (!pads.length) return;
      for (const pad of pads) {
        pad.remaining -= dt;
        if (pad.remaining > 1e-8) continue;
        pad.remaining += BOOST_PHASE;
        pad.lane = choose(pad.lane);
        pad.blue = false;
        revision++;
      }
      for (const car of cars) {
        if (car.state !== 'driving' || car.jumping || car.righting > 0) continue;
        const point = car.course.points[pointIndex(car.course, car.distance)];
        if (occupants.get(car) === point.piece) continue;
        occupants.set(car, point.piece);
        const pad = byPiece.get(point.piece);
        if (!pad || pad.blue || pad.lane !== (point.lane ?? car.lapLane)) continue;
        car.activateBoost();
        pad.blue = true;
        pad.remaining = BOOST_RECHARGE;
        revision++;
      }
    },
  };
}

export type BoostPads = ReturnType<typeof boostPads>;
