
import { Driver, pointIndex } from './driver';
import { G, MAX_SPEED, safeInterval } from './dynamics';
import type { Course } from './track';

export function botController(courses: Course[], magnet: number, style: number) {
  const plans = courses.map(course => {
    const points = course.points;
    const speed = new Float64Array(points.length);
    for (const [i, point] of points.entries()) {
      const safe = safeInterval(point, magnet);
      speed[i] = Math.min(MAX_SPEED ** 2, Math.max(safe.min + 18, safe.max * style));
    }
    for (let i = points.length - 2; i >= 0; i--) {
      const ds = points[i + 1].s - points[i].s;
      speed[i] = Math.min(speed[i], speed[i + 1] + 2 * (12 + G * points[i].forward.y) * ds);
    }
    return speed;
  });
  let recovering = 0;
  return (driver: Driver, dt: number) => {
    if (driver.state === 'crashed') {
      recovering += dt;
      if (recovering > 1.15) {
        driver.recover();
        recovering = 0;
      }
      return { gas: false, brake: false };
    }
    const i = pointIndex(driver.course, Math.min(driver.course.length, driver.distance + Math.max(1.2, driver.speed * .11)));
    const target = Math.sqrt(Math.max(0, plans[driver.lapLane][i]));
    return { gas: driver.speed < target - .25, brake: driver.speed > target + .32 };
  };
}
