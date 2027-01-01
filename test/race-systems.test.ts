import { expect, it } from 'vitest';
import { Vector3 } from 'three';
import { boostPads, BOOST_SPEED } from '../src/boost-pads';
import { vehicleContacts } from '../src/vehicle-contacts';
import { compileLayout } from '../src/network';
import { stockPiece } from '../src/stock';
import { Driver } from '../src/driver';
import { RoadCollision } from '../src/road-collision';
import { safeBoost } from '../src/boost-safety';

it('rotates a single active rail at 0.7 seconds and locks the pad for 1.5 seconds after boosting', () => {
  const layout = { name: 'Разгон', lanes: 2, pieces: [stockPiece('straight'), stockPiece('boost'), stockPiece('long')] };
  const course = compileLayout(layout).courses;
  const cars = course.map((_, rail) => {
    const driver = new Driver(course.map(lane => ({ ...lane, closed: true })), null, 50, Infinity, rail);
    driver.state = 'driving';
    driver.speed = 10;
    return driver;
  });
  const control = boostPads(layout, () => 0);
  expect(control.pads[0].lane).toBe(0);
  control.step(.69, cars);
  expect(control.pads[0].lane).toBe(0);
  control.step(.01, cars);
  expect(control.pads[0].lane).toBe(1);
  cars.forEach((car, index) => car.distance = course[index].points[course[index].offsets[1] + 1].s);
  control.step(.01, cars);
  expect(cars[1].speed).toBe(BOOST_SPEED);
  expect(cars[0].speed).toBe(10);
  expect(control.pads[0].blue).toBe(true);
  cars[1].step({ gas: true, brake: false }, 1 / 120);
  expect(cars[1].speed).toBeLessThan(BOOST_SPEED);
  expect(cars[1].speed * 3.6).toBeGreaterThan(150);
  control.step(1.49, cars);
  expect(control.pads[0].blue).toBe(true);
  control.step(.01, cars);
  expect(control.pads[0].blue).toBe(false);
  expect(control.pads[0].lane).toBe(0);
});

it('checks the coasting horizon and detects actual impacts with vertical clearance', () => {
  const straight = compileLayout({ name: 'Прямая', pieces: [stockPiece('boost'), stockPiece('long')] });
  const corner = compileLayout({ name: 'Опасный вираж', pieces: [stockPiece('boost'), stockPiece('flat90'), stockPiece('long')] });
  expect(safeBoost(straight, 0, 50)).toBe(true);
  expect(safeBoost(corner, 0, 50)).toBe(false);
  const low = { ...straight.courses[0], closed: true };
  const high = { ...low, points: low.points.map(point => ({ ...point, position: point.position.clone().add(new Vector3(0, 2, 0)) })) };
  const make = (route: typeof low, distance: number) => {
    const car = new Driver(route);
    car.state = 'driving';
    car.distance = distance;
    car.speed = 25;
    return car;
  };
  const first = make(low, 4), second = make(low, 5), above = make(high, 4);
  vehicleContacts([first, second, above])();
  expect(first.state).toBe('crashed');
  expect(second.state).toBe('crashed');
  expect(above.state).toBe('driving');
});

it('flies through a road gap and lands four cars on their mirrored rails without contact', () => {
  const net = compileLayout({ name: 'Прыжок', lanes: 4, pieces: [stockPiece('swapJump'), stockPiece('straight')] });
  expect(net.permutation).toEqual([3, 2, 1, 0]);
  expect(net.problems.size).toBe(0);
  const routes = net.courses.map(course => ({ ...course, closed: true }));
  const cars = routes.map((_, rail) => {
    const car = new Driver(routes, null, 50, 1, rail, net.permutation);
    car.state = 'driving';
    car.speed = 22;
    return car;
  });
  const collide = vehicleContacts(cars);
  const seen = new Set<number>();
  const airSamples: number[] = [];
  const inverted = new Set<number>();
  for (let frame = 0; frame < 1800 && cars.some(car => car.state !== 'finished'); frame++) {
    for (const [i, car] of cars.entries()) {
      car.step({ gas: car.speed < 22, brake: car.speed > 22.5 }, 1 / 120);
      if (car.jumping) {
        seen.add(i);
        const pose = car.pose;
        if (pose && (i === 0 || i === 3 ? pose.up.y : pose.forward.z) < -.8) inverted.add(i);
      }
    }
    if (cars[0].jumping) airSamples.push(cars[0].airPosition.y);
    collide();
    if (cars.some(car => car.state === 'crashed')) throw Error(cars.map(car => car.reason + ' · ' + car.distance.toFixed(2)).join(' / '));
  }
  expect(seen.size).toBe(4);
  expect(inverted.size).toBe(4);
  expect(airSamples.length).toBeGreaterThan(16);
  const middle = Math.floor(airSamples.length / 2);
  expect((airSamples[middle + 1] - 2 * airSamples[middle] + airSamples[middle - 1]) * 120 ** 2).toBeCloseTo(-10, 2);
  expect(cars.map(car => car.lane)).toEqual([3, 2, 1, 0]);
  expect(cars.every(car => car.state === 'finished' && !car.jumping)).toBe(true);
});

it('ejects a stationary driver after a swept hit and queues recovery until the rail is free', () => {
  const net = compileLayout({ name: 'Проверка', pieces: [stockPiece('long')] });
  const a = new Driver(net.courses[0]), b = new Driver(net.courses[0]), third = new Driver(net.courses[0]);
  a.state = b.state = third.state = 'driving';
  a.speed = BOOST_SPEED;
  b.distance = 6;
  third.distance = 26;
  const detect = vehicleContacts([a, b, third]);
  detect();
  a.distance = 12;
  detect();
  expect(a.state).toBe('crashed');
  expect(b.state).toBe('crashed');
  expect(third.state).toBe('driving');
  third.distance = 0;
  a.recover();
  expect(a.state).toBe('crashed');
  third.distance = 10;
  a.recover();
  expect(a.state).toBe('driving');
});

it('conserves horizontal flight velocity and lands across the intended speed range', () => {
  for (const lanes of [1, 2, 3, 4]) for (const speed of [18, 30, 41.5]) {
    const net = compileLayout({ name: 'Пролёт', lanes, pieces: [stockPiece('swapJump'), stockPiece('long')] });
    const routes = net.courses.map(route => ({ ...route, closed: true }));
    const collision = new RoadCollision(routes);
    const cars = routes.map((route, rail) => {
      const driver = new Driver(routes, null, 50, 1, rail, net.permutation, collision);
      driver.state = 'driving';
      driver.speed = speed;
      driver.distance = route.points[route.points.findIndex(point => point.gap) - 3].s;
      return driver;
    });
    const collide = vehicleContacts(cars);
    const samples = cars.map(() => [] as Vector3[]);
    for (let frame = 0; frame < 200; frame++) {
      cars.forEach((car, index) => {
        car.step({ gas: false, brake: frame % 11 === 5 && car.jumping }, 1 / 120);
        if (car.jumping) samples[index].push(car.airPosition.clone());
      });
      collide();
      if (samples.every(points => points.length > 10) && cars.every(car => !car.jumping)) break;
    }
    cars.forEach((car, index) => {
      const trail = samples[index];
      expect(trail.length, lanes + '/' + speed + '/' + index + ' ' + car.reason).toBeGreaterThan(10);
      expect(car.state, lanes + '/' + speed + '/' + index + ' ' + car.reason).toBe('driving');
      expect(car.lane, lanes + '/' + speed + '/' + index + ' flying:' + car.jumping + ' s:' + car.distance).toBe(lanes - 1 - index);
      const a = trail[3].clone().sub(trail[2]);
      const b = trail[8].clone().sub(trail[7]);
      expect(b.x).toBeCloseTo(a.x, 8);
      expect(b.z).toBeCloseTo(a.z, 8);
      expect((b.y - a.y) * 120 ** 2 / 5).toBeCloseTo(-10, 6);
    });
  }
});

it('retains custom launch and landing planes when importing a track', async () => {
  const { parseLayout } = await import('../src/storage');
  const jump = { ...stockPiece('swapJump'), jumpAngles: { launch: 4, landing: -2 } };
  const layout = parseLayout(JSON.stringify({ format: 'cardrive-track-1', name: 'Углы', pieces: [jump] }));
  expect(layout.pieces[0].jumpAngles).toEqual(jump.jumpAngles);
  const net = compileLayout(layout);
  const points = net.courses[0].points;
  const lip = points.findIndex(p => p.gap);
  const landing = points.findIndex((p, index) => index > lip && !p.gap);
  expect(Math.atan2(points[lip - 4].forward.y, points[lip - 4].forward.z) * 180 / Math.PI).toBeCloseTo(4, 3);
  expect(Math.atan2(points[landing + 4].forward.y, points[landing + 4].forward.z) * 180 / Math.PI).toBeCloseTo(-2, 3);
});
