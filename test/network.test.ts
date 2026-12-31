
import { describe, expect, it } from 'vitest';
import { buildTrack } from '../src/generator';
import { stockPiece } from '../src/stock';
import { compileLayout } from '../src/network';
import { compile, defaultPiece, palette } from '../src/track';
import { Driver, forces } from '../src/driver';
import { adhesion, isDriveable, MAX_SPEED, riskBand, riskChances } from '../src/dynamics';

describe('CarDrive 2.1', () => {
  it('строит замкнутые трассы 8–1000 элементов с 1–4 направляющими', () => {
    for (const [n, level, lanes, magnet] of [[8, 1, 4, 50], [100, 2, 1, 0], [71, 6, 3, 50], [100, 10, 4, 75], [1000, 10, 4, 60]]) {
      const { layout, network } = buildTrack(n, level, lanes, magnet, 1975 + n);
      expect(layout.pieces).toHaveLength(n);
      expect(network.closed, network.issue).toBe(true);
      expect(network.courses).toHaveLength(lanes);
      expect(network.courses.every(course => isDriveable(course.points, magnet, true))).toBe(true);
      for (const [i, course] of network.courses.entries()) {
        const end = course.points.at(-1)!;
        expect(end.position.distanceTo(network.courses[(i + network.shift) % lanes].points[0].position)).toBeLessThan(.02);
      }
    }
  }, 30000);

  it('строит все 20 элементов с каждой шириной', () => {
    expect(palette).toHaveLength(20);
    for (const kind of palette) for (const lanes of [1, 2, 3, 4]) {
      const net = compileLayout({ name: kind, pieces: [defaultPiece(kind)], lanes }, false);
      expect(net.courses).toHaveLength(lanes);
      for (const course of net.courses) {
        expect(course.length).toBeGreaterThan(3);
        expect(course.points.every(point => Number.isFinite(point.position.lengthSq()))).toBe(true);
      }
    }
  });

  it('проверяет габариты фиксированных петель и спирали на четырёх дорожках', () => {
    for (const kind of ['loop', 'asyncLoop', 'doubleLoop', 'spiral'] as const) {
      const course = compileLayout({ name: kind, pieces: [stockPiece(kind)], lanes: 4 });
      expect(course.problems.size, kind).toBe(0);
      expect(course.courses.every(rail => isDriveable(rail.points, 50, true)), kind).toBe(true);
    }
  });

  it('проезжает дорожки циклически и финиширует после четырёх кругов', () => {
    const { network } = buildTrack(28, 1, 4, 50, 8731);
    const driver = new Driver(network.courses, null, 50, 4, 3, network.shift, undefined, () => .99);
    const visited = [driver.lapLane];
    const pace = 12;
    const ticks = Math.ceil(network.courses.reduce((length, course) => length + course.length, 0) * 120 / (pace - 5)) + 3600;
    for (let i = 0; i < ticks && driver.state !== 'finished'; i++) {
      const lap = driver.laps;
      driver.step({ gas: driver.speed < pace, brake: driver.speed > pace + .3 }, 1 / 120);
      if (driver.laps !== lap && driver.state !== 'finished') visited.push(driver.lapLane);
    }
    expect(visited).toEqual([3, 2, 1, 0]);
    expect(driver.laps).toBe(4);
    expect(driver.state).toBe('finished');
  });

  it('применяет уровни риска, ограничивает скорость и позволяет вернуть машину', () => {
    expect([0, .58, .8, 1].map(v => riskChances[riskBand(v)])).toEqual([0, .1, .3, .5]);
    expect(MAX_SPEED * 3.6).toBe(150);
    expect(adhesion(0).normal).toBe(0);
    expect(adhesion(100).lateral).toBeGreaterThan(adhesion(25).lateral);
    const corner = { ...defaultPiece('turn'), length: 44, angle: 105 };
    const route = { ...compile([defaultPiece('long'), corner, defaultPiece('long')], false), closed: true };
    const driver = new Driver(route, null, 75, Infinity, 0, 0, undefined, () => .99);
    const turn = driver.course.points.find(p => forces(p, MAX_SPEED).sideways > adhesion(75).lateral * 2)!;
    driver.distance = turn.s;
    driver.speed = MAX_SPEED;
    driver.state = 'driving';
    for (let i = 0; i < 20; i++) driver.step({ gas: true, brake: false }, 1 / 120);
    expect(driver.state).toBe('crashed');
    expect(driver.fallingVelocity.length()).toBeGreaterThan(30);
    const elapsed = driver.elapsed;
    driver.recover();
    expect(driver.state).toBe('driving');
    expect(driver.speed).toBe(0);
    expect(driver.elapsed).toBe(elapsed);
    expect(driver.righting).toBe(1);
    for (let i = 0; i < 75; i++) driver.step({ gas: true, brake: false }, 1 / 120);
    expect(driver.righting).toBe(0);
    expect(driver.speed).toBeGreaterThan(0);
  });
});
