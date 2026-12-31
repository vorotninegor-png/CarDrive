import { Vector3 } from 'three';
import { MAX_SPEED } from './dynamics';
import { pointIndex, type Driver } from './driver';

// The slots constrain the cars longitudinally. Resolve a contact by projecting
// the equal-mass impact back onto each slot tangent.
export function crossingContacts(cars: Driver[], piece: number) {
  const bodies = cars.map(driver => ({ driver, position: new Vector3(), forward: new Vector3(), active: false }));
  const cooldown = new Float32Array(cars.length ** 2);
  const separation = new Vector3(), normal = new Vector3();
  const ends = [-.5, .5] as const;
  return (dt: number) => {
    for (const body of bodies) {
      const { driver } = body;
      const route = driver.course;
      const start = route.points[route.offsets[piece]];
      body.active = !!start && driver.distance >= start.s && driver.state === 'driving' && !driver.jumping && driver.righting === 0;
      if (!body.active) continue;
      const i = pointIndex(route, driver.distance);
      const a = route.points[i], b = route.points[i + 1];
      const t = Math.min(1, (driver.distance - a.s) / Math.max(.001, b.s - a.s));
      body.position.copy(a.position).lerp(b.position, t);
      body.forward.copy(a.forward).lerp(b.forward, t).normalize();
    }
    for (const [i, a] of bodies.entries()) for (let j = i + 1; j < bodies.length; j++) {
      const b = bodies[j];
      const pair = i * bodies.length + j;
      cooldown[pair] -= dt;
      if (!a.active || !b.active || cooldown[pair] > 0 || a.position.distanceToSquared(b.position) > 5) continue;
      let closest = 1.18 ** 2;
      for (const front of ends) for (const rear of ends) {
        separation.copy(a.position).sub(b.position).addScaledVector(a.forward, front).addScaledVector(b.forward, -rear);
        const distance = separation.lengthSq();
        if (distance < closest && distance > 1e-8) {
          closest = distance;
          normal.copy(separation).normalize();
        }
      }
      if (closest >= 1.18 ** 2) continue;
      const alongA = a.forward.dot(normal), alongB = b.forward.dot(normal);
      const approach = b.driver.speed * alongB - a.driver.speed * alongA;
      if (approach <= .3) continue;
      const impulse = approach * .53;
      a.driver.speed = Math.max(0, Math.min(MAX_SPEED, a.driver.speed + impulse * alongA));
      b.driver.speed = Math.max(0, Math.min(MAX_SPEED, b.driver.speed - impulse * alongB));
      cooldown[pair] = .24;
    }
  };
}
