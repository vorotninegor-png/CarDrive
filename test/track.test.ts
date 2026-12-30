
import { describe, expect, it } from 'vitest';
import { autoClose, compile, defaultPiece, intersects, palette } from '../src/track';
import { fitsBoard } from '../src/board';
import { stockPiece } from '../src/stock';
import { Driver } from '../src/driver';
import { buildTrack } from '../src/generator';
import { parseLayout } from '../src/storage';
import { adhesion, G, MASS, margin } from '../src/dynamics';

describe('замкнутый маршрут', () => {
  it('проверяет координаты, касательную и наклон на чётных и нечётных трассах', () => {
    const combinations = [[8, 1, 1, 0], [9, 2, 2, 25], [100, 3, 3, 50],
      [101, 4, 4, 75], [500, 5, 1, 100], [101, 6, 2, 0], [100, 7, 3, 25],
      [1000, 8, 4, 50], [501, 9, 2, 75], [2500, 10, 4, 100]];
    for (const [count, level, lanes, magnet] of combinations) {
      const { layout, network } = buildTrack(count, level, lanes, magnet, 991 + count + level * 11);
      expect(layout.pieces).toHaveLength(count);
      if (count >= 500) {
        expect(network.base.points.some(p => p.curvature.dot(p.right) < -.001)).toBe(true);
        expect(network.base.points.some(p => p.curvature.dot(p.right) > .001)).toBe(true);
      }
      expect(network.closed).toBe(true);
      expect(fitsBoard(network, layout.board!)).toBe(true);
      expect(layout.pieces.every(piece => piece.stock)).toBe(true);
      if (count === 100 && level === 3) {
        const flattened = network.base.points.map(point => ({ ...point, position: point.position.clone().setY(0) }));
        expect(intersects(flattened, network.base.length, true)).toBe(true);
        const outer = network.base.points.find(point => layout.pieces[point.piece].spline && point.t > .2 && point.t < .8 && point.curvature.x * point.forward.z - point.curvature.z * point.forward.x > .004)!;
        const inner = network.base.points.find(point => layout.pieces[point.piece].spline && point.t > .2 && point.t < .8 && point.curvature.x * point.forward.z - point.curvature.z * point.forward.x < -.004)!;
        for (const point of [outer, inner]) {
          const sideways = point.up.x * point.forward.z - point.up.z * point.forward.x;
          const bend = point.curvature.x * point.forward.z - point.curvature.z * point.forward.x;
          expect(Math.abs(sideways)).toBeGreaterThan(.10);
          expect(sideways * bend).toBeGreaterThan(0);
        }
        for (const [i, point] of network.base.points.slice(1).entries()) {
          expect(point.up.dot(network.base.points[i].up)).toBeGreaterThan(.97);
        }
      }
      for (const [i, course] of network.courses.entries()) {
        const a = network.courses[(i + network.shift) % lanes].points[0];
        const b = course.points.at(-1)!;
        expect(a.position.distanceTo(b.position)).toBeLessThan(.0001);
        expect(a.forward.distanceTo(b.forward)).toBeLessThan(.0001);
        expect(a.up.distanceTo(b.up)).toBeLessThan(.0001);
      }
      expect(network.courses.every(course => course.points.every(point => margin(point, 1, magnet).risk < .56))).toBe(true);
    }
  }, 45000);

  it('добавляет каждую отмеченную деталь и сохраняет размеры после импорта', () => {
    const required = ['turn', 'short', 'bridge', 'spiral'] as const;
    const { layout, network } = buildTrack(90, 4, 1, 50, 311, required);
    expect(required.every(kind => layout.pieces.some(piece => piece.kind === kind))).toBe(true);
    const imported = parseLayout(JSON.stringify({ ...layout, format: 'cardrive-track-1' }));
    expect(imported.board).toEqual(layout.board);
    expect(imported.pieces.every(piece => piece.stock && piece.length === stockPiece(piece.kind).length)).toBe(true);
    expect(network.closed).toBe(true);
    expect(() => buildTrack(40, 4, 1, 50, 311, ['shuffle'])).toThrow('две дорожки');
    const auto = buildTrack(90, 1, 1, 50, 311, []);
    expect(auto.layout.pieces.every(piece => ['start', 'turn', 'short', 'long', 'straight'].includes(piece.kind))).toBe(true);
  });

  it('заполняет площадку многоуровневыми пересечениями и размещает все 20 выбранных типов', () => {
    const { layout, network } = buildTrack(300, 10, 4, 100, 16418, palette);
    expect(palette.every(kind => layout.pieces.some(piece => piece.kind === kind))).toBe(true);
    expect(layout.pieces.filter(piece => piece.kind === 'bridge').length).toBeGreaterThan(4);
    expect(layout.pieces.filter(piece => piece.kind === 'chicane').length).toBeGreaterThan(2);
    expect(fitsBoard(network, layout.board!)).toBe(true);
    const [x, z] = layout.board!;
    expect(Math.max(...network.base.points.map(p => Math.abs(p.position.x - x)))).toBeGreaterThan(340);
    expect(Math.max(...network.base.points.map(p => Math.abs(p.position.z - z)))).toBeGreaterThan(340);
  });

  it('не запускается на открытой трассе', () => {
    const pieces = Array.from({ length: 5 }, () => defaultPiece('straight'));
    const driver = new Driver(compile(pieces));
    driver.step({ gas: true, brake: false }, 1);
    expect(driver.distance).toBe(0);
    const closed = autoClose(pieces);
    expect(closed).not.toBeNull();
    expect(compile(closed!).closed).toBe(true);
  });
});

describe('физика', () => {
  it('сравнивает силы и использует случайность только вблизи равновесия один раз за деталь', () => {
    expect(MASS).toBe(1);
    expect(G).toBe(10);
    expect(adhesion(100).normal).toBe(40);
    const course = { ...compile([defaultPiece('long')], false), closed: true };
    const point = course.points[0];
    const speed = 20, grip = adhesion(100).lateral;
    let draws = 0;
    const driver = new Driver(course, null, 100, 1, 0, 0, undefined, () => { draws++; return .9; });
    driver.speed = speed;
    point.curvature.copy(point.right).multiplyScalar((grip - 2) / speed ** 2);
    const gas = { gas: true, brake: false };
    driver.step(gas, 0);
    expect(driver.balance!.hold).toBeGreaterThan(driver.balance!.push);
    expect(draws).toBe(0);
    point.curvature.copy(point.right).multiplyScalar((grip - .05) / speed ** 2);
    driver.step(gas, 0);
    driver.step(gas, 0);
    expect(driver.balance!.atLimit).toBe(true);
    expect(draws).toBe(1);
    expect(driver.state).toBe('driving');
    point.curvature.copy(point.right).multiplyScalar((grip + 1) / speed ** 2);
    driver.step(gas, 0);
    expect(driver.state).toBe('crashed');
    expect(draws).toBe(1);
  });
  it('едет в ползучем режиме без магнита на горке, петле и бочке', () => {
    for (const kind of ['bridge', 'loop', 'barrel', 'jump', 'bank'] as const) {
      const loose = compile([defaultPiece(kind)], false);
      const route = { ...loose, closed: true };
      const driver = new Driver(route, null, 0, 1, 0, 0, undefined, () => 0);
      for (let i = 0; i < 10000 && driver.state !== 'finished'; i++) {
        driver.step({ gas: driver.speed < 2, brake: driver.speed > 2.8 }, 1 / 120);
        expect(driver.state, kind).not.toBe('crashed');
      }
      expect(driver.state, kind).toBe('finished');
    }
  });
  it('перегрузка отрывает машину без жеребьёвки, затем автоматический возврат сохраняет время', () => {
    const turn = { ...defaultPiece('turn'), length: 48, angle: 100 };
    const route = { ...compile([defaultPiece('long'), turn, defaultPiece('long')], false), closed: true };
    const curve = route.points.find(point => margin(point, 150 / 3.6, 50).excess > .7)!;
    let draws = 0;
    const driver = new Driver(route, null, 50, Infinity, 0, 0, undefined, () => { draws++; return .99; });
    driver.state = 'driving';
    driver.distance = curve.s;
    driver.speed = 150 / 3.6;
    driver.autoRight = true;
    for (let i = 0; i < 25 && driver.state === 'driving'; i++) driver.step({ gas: true, brake: false }, 1 / 120);
    expect(driver.state).toBe('crashed');
    expect(draws).toBe(0);
    expect(driver.fallingVelocity.length()).toBeGreaterThan(30);
    const elapsed = driver.elapsed;
    for (let i = 0; i < 180; i++) driver.step({ gas: false, brake: false }, 1 / 120);
    expect(driver.state).toBe('driving');
    expect(driver.elapsed).toBeGreaterThan(elapsed);
    expect(driver.righting).toBeGreaterThan(0);
  });
});
