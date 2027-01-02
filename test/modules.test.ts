import { Vector3 } from 'three';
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
    const banked = kind.startsWith('bank');
    const tilt = Math.max(...right.base.points.map(p => 1 - p.up.y));
    if (banked) expect(tilt).toBeGreaterThan(1 - Math.SQRT1_2);
    else expect(tilt).toBeCloseTo(0);
    if (banked) for (const net of [right, left]) for (const route of net.courses) {
      expect(route.points.every(p => !p.guided && margin(p, MAX_SPEED, 50).risk < .98), kind + '/' + lanes).toBe(true);
      const car = new Driver({ ...route, closed: true }, null, 50, 1);
      car.speed = MAX_SPEED;
      for (let frame = 0; frame < 700 && car.state !== 'finished'; frame++) {
        car.step({ gas: true, brake: false }, 1 / 120);
        expect(car.state, car.reason).not.toBe('crashed');
        if (car.state !== 'finished') expect(car.speed).toBeCloseTo(MAX_SPEED);
      }
      expect(car.state).toBe('finished');
    }
    if (lanes > 1) expect(right.courses[0].length).toBeGreaterThan(right.courses.at(-1)!.length);
  }
});

it('clears the nested and tapering loops at every magnet setting without self-ejection', () => {
  for (const kind of ['loop', 'asyncLoop', 'doubleLoop', 'taperLoop', 'wovenLoop', 'mergeTaper'] as const) {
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

it('repeats a seeded asymmetrical route with real diagonal headings and both directions of turn', async () => {
  const { buildTrack, trackSeed } = await import('../src/generator');
  const seed = trackSeed('диагональная трасса');
  for (const count of [46, 99, 100]) {
    const { layout, network } = buildTrack(count, 7, 4, 75, seed);
    expect(network.closed, network.issue).toBe(true);
    expect(layout.pieces).toHaveLength(count);
    expect(layout.pieces.some(piece => piece.angle === -45 || piece.angle === -90)).toBe(true);
    expect(layout.pieces.some(piece => piece.angle === 45 || piece.angle === 135)).toBe(true);
    expect(network.base.points.some(p => Math.abs(Math.abs(p.forward.x) - Math.SQRT1_2) < .001)).toBe(true);
    expect(buildTrack(count, 7, 4, 75, seed).layout).toEqual(layout);
  }
});

it('weaves asynchronous loops into distinct exit rails without intersecting the road', () => {
  for (const lanes of [1, 2, 3, 4]) {
    const net = compileLayout({ name: 'Петля', lanes, pieces: [stockPiece('wovenLoop'), stockPiece('straight')] });
    expect(net.permutation).toEqual(Array.from({ length: lanes }, (_, i) => (i + 1) % lanes));
    expect(net.problems.size, String(lanes)).toBe(0);
    expect(net.courses.every(route => route.points.some(point => point.up.y < -.9))).toBe(true);
    expect(net.courses.every((route, rail) => route.points.at(-1)?.lane === (rail + 1) % lanes)).toBe(true);
  }
});

it('merges four rails into one inside the coil and restores the original four exits', () => {
  const net = compileLayout({ name: 'Бочка', lanes: 4, pieces: [stockPiece('mergeTaper'), stockPiece('straight')] });
  expect(net.permutation).toEqual([0, 1, 2, 3]);
  expect(net.problems.size).toBe(0);
  const index = net.courses[0].points.findIndex(p => p.merged
    && p.up.dot(new Vector3(0, 1, 0).addScaledVector(p.forward, -p.forward.y).normalize()) < -.98);
  expect(index).toBeGreaterThan(0);
  const core = net.courses[0].points[index];
  expect(core.position.z).toBeGreaterThan(0);
  expect(core.position.z).toBeLessThan(184);
  for (const [lane, route] of net.courses.entries()) {
    expect(route.points[index].position.distanceTo(core.position)).toBeLessThan(.005);
    expect(route.points.at(-1)?.lane).toBe(lane);
  }
});

it('generates the special swap elements without losing the full rail cycle', async () => {
  const { buildTrack } = await import('../src/generator');
  for (const kind of ['swapJump', 'wovenLoop', 'taperLoop', 'mergeTaper'] as const) {
    const { network, layout } = buildTrack(240, 10, 4, 75, 18932, [kind]);
    expect(layout.pieces.some(piece => piece.kind === kind), kind).toBe(true);
    let lane = 0;
    const visited = new Set<number>();
    for (let i = 0; i < 4; i++) { visited.add(lane); lane = network.permutation[lane]; }
    expect(visited.size).toBe(4);
  }
}, 15000);

it('builds angular short routes and closed long routes without changing the piece count', async () => {
  const { buildTrack } = await import('../src/generator');
  const short = buildTrack(8, 2, 4, 65, 900);
  expect(short.layout.pieces.some(piece => piece.kind === 'flat135' || piece.kind === 'bank135')).toBe(true);
  for (const [size, difficulty, seed] of [[8, 2, 900], [9, 4, 177], [1000, 7, 42], [2500, 10, 178]]) {
    const { network, layout } = buildTrack(size, difficulty, 4, 65, seed);
    expect(network.closed, network.issue).toBe(true);
    expect(layout.pieces).toHaveLength(size);
  }
});

it('generates both types of serpentine from banked modules on a closed track', async () => {
  const { buildTrack } = await import('../src/generator');
  const found = new Set<string>();
  for (let seed = 120; seed < 144 && found.size < 2; seed++) {
    const { layout, network } = buildTrack(86, 9, 2, 80, seed);
    expect(network.closed, network.issue).toBe(true);
    for (const kind of ['bank90', 'bank180'] as const) {
      const corners = layout.pieces.filter(piece => piece.kind === kind);
      if (corners.length >= 6 && corners.some(p => p.angle < 0) && corners.some(p => p.angle > 0)) found.add(kind);
    }
  }
  expect([...found].sort()).toEqual(['bank180', 'bank90']);
}, 15000);

it('builds the 39 editor modules with one to four parallel rails', async () => {
  const { editorPalette } = await import('../src/track');
  expect(new Set(editorPalette).size).toBe(39);
  for (const kind of editorPalette) for (const lanes of [1, 2, 3, 4]) {
    if (kind === 'shuffle' && lanes === 1) continue;
    const net = compileLayout({ name: kind, lanes, pieces: [stockPiece(kind)] });
    expect(net.problems.size, kind + ' ' + lanes).toBe(0);
    for (const route of net.courses) {
      expect(route.length).toBeGreaterThan(0);
      expect(route.points.every(p => Number.isFinite(p.position.lengthSq()) && p.up.lengthSq() > .99), kind).toBe(true);
    }
  }
});

it('completes the cyclic change while inverted and keeps continuous roll into the internal barrel', () => {
  const woven = compileLayout({ name: 'Сплетение', lanes: 4, pieces: [stockPiece('wovenLoop')] });
  for (const [lane, route] of woven.courses.entries()) {
    const changed = route.points.find(p => p.lane !== lane);
    expect(changed?.up.y).toBeLessThan(-.25);
    expect(changed?.position.y).toBeGreaterThan(10);
  }
  const combined = compileLayout({ name: 'Общая бочка', lanes: 4, pieces: [stockPiece('mergeTaper')] });
  const route = combined.courses[0].points;
  const before = route.filter(p => p.t > .747 && p.t < .759);
  const after = route.filter(p => p.t >= .759 && p.t < .765);
  expect(before.every(p => p.up.y < .65)).toBe(true);
  expect(after.every(p => p.up.y < .65)).toBe(true);
  expect(before.at(-1)!.up.dot(after[0].up)).toBeGreaterThan(.98);
});

it('checks both compact barrel entries and the banked nested exit on every width', async () => {
  const { buildTrack } = await import('../src/generator');
  for (const kind of ['mergeTaper', 'mergeTaperTurn', 'doubleLoopExit'] as const) {
    for (const lanes of [1, 2, 3, 4]) {
      const net = compileLayout({ name: kind, lanes, pieces: [stockPiece(kind)] });
      expect(net.problems.size, kind + '/' + lanes).toBe(0);
      const end = net.base.points.at(-1)!;
      expect(end.forward.x).toBeCloseTo(kind === 'mergeTaper' ? 0 : 1, 6);
      expect(end.up.y).toBeCloseTo(1, 6);
      if (kind === 'doubleLoopExit') {
        const corner = net.base.points.filter(p => p.t > .70 && p.forward.x > .03 && p.forward.z > .03);
        expect(Math.min(...corner.map(p => p.up.y))).toBeCloseTo(.5, 3);
        expect(net.base.points.filter(p => p.guided && p.up.y < -.95).length).toBeGreaterThan(50);
        continue;
      }
      for (const rail of net.courses) {
        if (kind === 'mergeTaperTurn') {
          expect(rail.points.filter(p => p.t < .34).every(p => margin(p, MAX_SPEED, 0).excess <= 0)).toBe(true);
        }
        const rolls = rail.points.filter(p => p.merged).map(p => {
          const vertical = new Vector3(0, 1, 0).addScaledVector(p.forward, -p.forward.y).normalize();
          const side = new Vector3().crossVectors(vertical, p.forward).normalize();
          return Math.atan2(p.up.dot(side), p.up.dot(vertical));
        });
        expect(rolls.length).toBeGreaterThan(100);
        let sum = 0;
        for (let i = 1; i < rolls.length; i++) {
          const delta = Math.atan2(Math.sin(rolls[i] - rolls[i - 1]), Math.cos(rolls[i] - rolls[i - 1]));
          expect(Math.abs(delta)).toBeLessThan(.20);
          sum += delta;
        }
        expect(Math.abs(sum)).toBeCloseTo(Math.PI * 2, 1);
      }
    }
    const { network, layout } = buildTrack(100, 9, 4, 75, 46219, [kind]);
    expect(network.closed, kind).toBe(true);
    expect(layout.pieces.some(piece => piece.kind === kind), kind).toBe(true);
  }
}, 20000);
