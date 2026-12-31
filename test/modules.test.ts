import { expect, it } from 'vitest';
import { Driver } from '../src/driver';
import { MAX_SPEED, margin } from '../src/dynamics';
import { compileLayout } from '../src/network';
import { stockPiece } from '../src/stock';
import { turnModules } from '../src/track-shapes';

it('fits flat and banked modules on one to four rails with mirrored sockets', () => {
  for (const [kind, angle] of Object.entries(turnModules)) for (const lanes of [1, 2, 3, 4]) {
    const build = (direction: number) => compileLayout({ name: kind, lanes, pieces: [stockPiece(kind as keyof typeof turnModules, direction)] });
    const right = build(1), left = build(-1);
    expect(right.problems.size, kind).toBe(0);
    expect(left.problems.size, kind).toBe(0);
    expect(right.base.points.at(-1)!.forward.x).toBeCloseTo(Math.sin(angle * Math.PI / 180));
    expect(left.base.points.at(-1)!.position.x).toBeCloseTo(-right.base.points.at(-1)!.position.x);
    expect(Math.max(...right.base.points.map(p => 1 - p.up.y))).toBeCloseTo(kind.startsWith('flat') ? 0 : 1 - Math.SQRT1_2);
    if (lanes > 1) expect(right.courses[0].length).toBeGreaterThan(right.courses.at(-1)!.length);
  }
});

it('clears the nested and tapering loops at every magnet setting without self-ejection', () => {
  for (const kind of ['loop', 'asyncLoop', 'doubleLoop', 'taperLoop'] as const) {
    for (const lanes of [1, 2, 3, 4]) {
      const net = compileLayout({ name: kind, lanes, pieces: [stockPiece(kind)] });
      expect(net.problems.size, kind + ' ' + lanes).toBe(0);
      for (const route of net.courses) for (const magnet of [0, 100]) {
        expect(route.points.every(point => margin(point, MAX_SPEED, magnet).risk === 0)).toBe(true);
        const driver = new Driver({ ...route, closed: true }, null, magnet, 1);
        for (let step = 0; step < 16_000 && driver.state !== 'finished'; step++) {
          driver.step({ gas: true, brake: false }, 1 / 120);
          if (driver.state === 'crashed') throw Error(kind + ' ' + driver.reason);
        }
        expect(driver.state).toBe('finished');
      }
    }
  }
});

it('forms a vertical hairpin with two upright sections and a reversed exit', () => {
  const net = compileLayout({ name: 'Шпилька', lanes: 4, pieces: [stockPiece('verticalHairpin')] });
  expect(net.problems.size).toBe(0);
  expect(net.base.points.filter(p => p.forward.y > .9999).length).toBeGreaterThan(40);
  expect(net.base.points.filter(p => p.forward.y < -.9999).length).toBeGreaterThan(40);
  expect(net.base.points.at(-1)!.forward.z).toBeCloseTo(-1);
  expect(net.base.points.at(-1)!.position.y).toBeCloseTo(0);
});
