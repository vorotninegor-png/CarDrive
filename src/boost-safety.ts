import { DRAG, G, MAX_SPEED, margin, riskBand, riskChances } from './dynamics';
import { Vector3 } from 'three';
import type { Layout, TrackPoint } from './track';
import type { Network } from './network';
import { BOOST_SPEED } from './boost-pads';

// Follow each exit at the actual coasting speed, including boost pads just before the seam.
export function safeBoost(network: Network, index: number, magnet: number) {
  const up = new Vector3(), right = new Vector3(), curvature = new Vector3();
  const between = (a: TrackPoint, b: TrackPoint, t: number) => ({ ...a,
    up: up.copy(a.up).lerp(b.up, t).normalize(), right: right.copy(a.right).lerp(b.right, t).normalize(),
    curvature: curvature.copy(a.curvature).lerp(b.curvature, t), guided: a.guided && b.guided, gap: a.gap || b.gap,
  });
  const safe = (point: TrackPoint, speed: number) => {
    if (point.gap) return false;
    const grip = margin(point, speed, magnet);
    return grip.excess <= 0 && !(grip.atLimit && riskChances[riskBand(grip.risk)] > 0);
  };
  return network.courses.every((initial, start) => {
    let course = initial, lane = start, speed = BOOST_SPEED;
    let sample = initial.offsets[index];
    for (let count = 0; count < 3200; count++) {
      const point = course.points[sample];
      if (!point || !safe(point, speed)) return false;
      if (speed <= MAX_SPEED) return true;
      if (sample >= course.points.length - 1) {
        lane = network.permutation[lane];
        course = network.courses[lane];
        sample = 0;
      }
      const from = course.points[sample], to = course.points[++sample];
      if (!to) return false;
      const length = to.s - from.s;
      const steps = Math.max(1, Math.ceil(length / .24));
      for (let step = 1; step <= steps; step++) {
        const t = step / steps;
        const grade = from.forward.y + (to.forward.y - from.forward.y) * (t - .5 / steps);
        speed = Math.sqrt(Math.max(0, speed ** 2 - 2 * (.6 + G * grade + DRAG * speed ** 2) * length / steps));
        const at = step === steps ? to : between(from, to, t);
        if (!safe(at, Math.max(MAX_SPEED, speed))) return false;
        if (speed <= MAX_SPEED) return true;
      }
    }
    return false;
  });
}

export function firstUnsafeBoost(layout: Layout, network: Network, magnet: number) {
  return layout.pieces.findIndex((part, index) => part.kind === 'boost' && !safeBoost(network, index, magnet));
}
