import { Vector3 } from 'three';
import { Driver, pointIndex } from './driver';

const contactOffsets = [-.52, 0, .52];
const hitRadius = .58;

export function vehicleContacts(cars: Driver[]) {
  const bodies = cars.map(driver => ({ driver, position: new Vector3(), previous: new Vector3(),
    forward: new Vector3(), beforeForward: new Vector3(), active: false, point: sample(driver) }));
  const start = new Vector3(), end = new Vector3(), movement = new Vector3();
  const closestSquared = () => {
    movement.copy(end).sub(start);
    const t = Math.max(0, Math.min(1, -start.dot(movement) / Math.max(1e-8, movement.lengthSq())));
    return start.addScaledVector(movement, t).lengthSq();
  };
  function sample(driver: Driver) {
    return driver.course.points[pointIndex(driver.course, driver.distance)];
  }
  for (const body of bodies) {
    body.driver.recoveryAvailable = point => bodies.every(other =>
      other === body || other.driver.state !== 'driving' || sample(other.driver).position.distanceToSquared(point.position) > 5.76);
  }
  return () => {
    for (const body of bodies) {
      const { driver } = body;
      const active = driver.state === 'driving' && driver.righting === 0;
      if (!active) { body.active = false; continue; }
      const course = driver.course;
      const index = pointIndex(course, driver.distance);
      const a = course.points[index], b = course.points[index + 1] ?? a;
      const mix = Math.max(0, Math.min(1, (driver.distance - a.s) / Math.max(.001, b.s - a.s)));
      body.previous.copy(body.position);
      body.beforeForward.copy(body.forward);
      body.point = a;
      body.position.copy(a.position).lerp(b.position, mix).addScaledVector(a.up, .30);
      const pose = driver.pose;
      if (pose) body.position.copy(pose.position).addScaledVector(pose.up, .19);
      else if (driver.jumping) body.position.copy(driver.airPosition).addScaledVector(a.up, .19);
      if (pose) body.forward.copy(pose.forward);
      else body.forward.copy(a.forward).lerp(b.forward, mix).normalize();
      if (!body.active) { body.previous.copy(body.position); body.beforeForward.copy(body.forward); }
      body.active = true;
    }
    for (const [i, a] of bodies.entries()) for (let j = i + 1; j < bodies.length; j++) {
      const b = bodies[j];
      if (!a.active || !b.active) continue;
      const moving = a.driver.speed > .02 || b.driver.speed > .02
        || a.previous.distanceToSquared(a.position) > .00001 || b.previous.distanceToSquared(b.position) > .00001;
      if (!moving) continue;
      start.copy(a.previous).sub(b.previous);
      end.copy(a.position).sub(b.position);
      if (closestSquared() > (2 * (.52 + hitRadius)) ** 2) continue;
      let hit = false;
      for (const ax of contactOffsets) for (const bx of contactOffsets) {
        start.copy(a.previous).sub(b.previous).addScaledVector(a.beforeForward, ax).addScaledVector(b.beforeForward, -bx);
        end.copy(a.position).sub(b.position).addScaledVector(a.forward, ax).addScaledVector(b.forward, -bx);
        if (closestSquared() < (hitRadius * 2) ** 2) hit = true;
      }
      if (!hit) continue;
      for (const body of [a, b]) {
        body.driver.crash('Столкновение машин', body.point);
        body.active = false;
      }
    }
  };
}
