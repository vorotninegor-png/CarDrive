import { DRAG, G, MAX_SPEED, margin } from './dynamics';
import type { Network } from './network';
import { BOOST_SPEED } from './boost-pads';

// Follow each exit at the actual coasting speed, including boost pads just before the seam.
export function safeBoost(network: Network, index: number, magnet: number) {
  return network.courses.every((initial, start) => {
    let course = initial, lane = start, speed = BOOST_SPEED;
    let sample = initial.offsets[index];
    for (let count = 0; count < 3200; count++) {
      const point = course.points[sample];
      if (!point || point.gap || margin(point, speed, magnet).excess > 0) return false;
      if (speed <= MAX_SPEED) return true;
      if (sample >= course.points.length - 1) {
        lane = network.permutation[lane];
        course = network.courses[lane];
        sample = 0;
      }
      const from = course.points[sample], to = course.points[++sample];
      speed = Math.sqrt(Math.max(0, speed * speed - 2 * (.6 + G * from.forward.y + DRAG * speed ** 2) * (to.s - from.s)));
    }
    return false;
  });
}
