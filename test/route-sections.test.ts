import { expect, it } from 'vitest';
import { BOARD_SIZE, boardBounds, centerBoard, fitsBoard } from '../src/board';
import { infieldShare, planTracks, stuntParts, trackSeed } from '../src/generator';
import { routeDefaults, type RouteOptions } from '../src/route-options';
import { stockPiece } from '../src/stock';
import { defaults } from '../src/world-layout';
import { generatorPalette, type Kind } from '../src/track';

function generate(count: number, level: number, lanes: number, seed: number, options: Partial<RouteOptions> = {}) {
  const search = planTracks(count, level, lanes, 80, seed, [], false, undefined, 'auto', { ...routeDefaults, ...options });
  let result = search.next();
  while (!result.done) result = search.next();
  return result.value;
}

it('plans distinct closed routes on 1–4 lanes up to 2500 stock pieces', () => {
  for (const [count, level, lanes, seed, density] of [
    [100, 4, 1, 918, 28], [400, 8, 2, 46219, 70], [1000, 7, 3, 42, 80], [2500, 10, 4, 178, 90],
  ]) {
    const { layout, network } = generate(count, level, lanes, seed, { density });
    expect(network.closed, network.issue).toBe(true);
    expect(network.problems.size).toBe(0);
    expect(network.courses).toHaveLength(lanes);
    expect(layout.pieces.length).toBeGreaterThanOrEqual(count);
    expect(layout.pieces.length).toBeLessThanOrEqual(count + 24);
    expect(fitsBoard(network, layout.board!, layout.boardSize)).toBe(true);
    expect(infieldShare(network)).toBeGreaterThan(.08);
    expect(layout.pieces.every(piece => {
      const stock = stockPiece(piece.kind, Math.sign(piece.angle));
      return piece.length === stock.length && piece.radius === stock.radius;
    })).toBe(true);
    expect(layout.boardSize).toBe(5040);
    expect(layout.board).toEqual(centerBoard(network));
  }
}, 30_000);

it('repeats a seeded layout and substantially changes the route with a new seed', () => {
  const a = generate(400, 8, 2, 108);
  expect(generate(400, 8, 2, 108).layout).toEqual(a.layout);
  const b = generate(400, 8, 2, 109);
  const turns = (track: typeof a) => track.layout.pieces.filter(piece => Math.abs(piece.angle) >= 45).map(piece => piece.angle);
  expect(turns(b)).not.toEqual(turns(a));
}, 25_000);

it('assigns different sections to speed, technical, mountain and stunt styles', () => {
  const speed = generate(400, 8, 4, 918, { styles: ['speed'] });
  const technical = generate(400, 8, 4, 918, { styles: ['technical'] });
  const mountain = generate(400, 8, 4, 918, { styles: ['mountain'], elevation: 100 });
  const stunt = generate(400, 8, 4, 918, { styles: ['stunt'], stunts: 100 });
  const noStunt = generate(400, 8, 4, 918, { styles: ['stunt'], stunts: 0 });
  const tricks = (candidate: typeof stunt) => candidate.layout.pieces.filter(piece => stuntParts.includes(piece.kind));
  expect(speed.layout.pieces.some((piece, i, parts) => piece.kind === 'long' && parts[i + 1]?.kind === 'long')).toBe(true);
  expect(technical.layout.pieces.some(piece => piece.kind === 'chicane' || piece.kind === 'hairpin')).toBe(true);
  expect(Math.max(...mountain.network.base.points.map(point => point.position.y))).toBeGreaterThan(5);
  expect(tricks(stunt).length).toBeGreaterThan(0);
  expect(tricks(noStunt)).toHaveLength(0);
}, 30_000);

it('compacts the playing area independently of the stock width', () => {
  const spacious = generate(400, 7, 3, 512, { density: 0, styles: ['mixed'], stunts: 0 });
  const dense = generate(400, 7, 3, 512, { density: 100, styles: ['mixed'], stunts: 0 });
  const area = ({ network }: typeof dense) => {
    const bounds = boardBounds(network);
    return (bounds.maxX - bounds.minX) * (bounds.maxZ - bounds.minZ);
  };
  expect(area(dense)).toBeLessThan(area(spacious));
  expect(dense.layout.boardSize).toBe(BOARD_SIZE);
  expect(spacious.layout.boardSize).toBe(BOARD_SIZE);
}, 20_000);

it('puts long diagonals through the infield and changes where stock bridges cross', () => {
  const locations = new Set<string>();
  const bridgeCounts = new Set<number>();
  for (const name of ['98765', '123', '16418', '46219']) {
    const { network, layout } = generate(400, 8, 4, trackSeed(name));
    const bounds = boardBounds(network);
    const halfX = (bounds.maxX - bounds.minX) / 2, halfZ = (bounds.maxZ - bounds.minZ) / 2;
    const cx = bounds.minX + halfX, cz = bounds.minZ + halfZ;
    const points = network.base.points;
    const bridge = points.filter((p, i) => layout.pieces[p.piece].kind === 'bridge'
      && p.t >= .5 && points[i - 1]?.piece === p.piece && points[i - 1].t < .5);
    expect(bridge.length, name).toBeGreaterThan(0);
    expect(network.problems.size).toBe(0);
    expect(infieldShare(network), name).toBeGreaterThan(.15);
    expect(layout.pieces.filter(piece => Math.abs(piece.angle) >= 45).length, name).toBeGreaterThanOrEqual(28);
    let diagonal = 0;
    for (let i = 1; i < points.length; i++) {
      const p = points[i];
      if (Math.abs(p.position.x - cx) < halfX * .65 && Math.abs(p.position.z - cz) < halfZ * .65
        && Math.min(Math.abs(p.forward.x), Math.abs(p.forward.z)) > .24 && p.curvature.lengthSq() < .00013) {
        diagonal += p.s - points[i - 1].s;
      }
    }
    expect(diagonal / network.base.length, name).toBeGreaterThan(.12);
    const signature = bridge.map(p => {
      const position = p.position;
      expect(points.some(other => other.piece !== p.piece && position.y - other.position.y > 3.5
        && Math.hypot(position.x - other.position.x, position.z - other.position.z) < 4), name).toBe(true);
      return [Math.round((position.x - cx) / halfX * 10), Math.round((position.z - cz) / halfZ * 10)];
    });
    locations.add(JSON.stringify(signature));
    bridgeCounts.add(bridge.length);
  }
  expect(locations.size).toBe(4);
  expect(bridgeCounts.size).toBeGreaterThanOrEqual(2);
}, 25_000);

it('closes a 2500-piece circuit with bridges for varied lane counts, seeds and densities', () => {
  for (const [name, lanes, density] of [['98765', 1, 70], ['81', 2, 25], ['55', 3, 100], ['46219', 4, 70]] as const) {
    const { layout, network } = generate(2500, 9, lanes, trackSeed(name), { density });
    expect(network.closed, name).toBe(true);
    expect(network.problems.size).toBe(0);
    expect(layout.pieces.length).toBeGreaterThanOrEqual(2500);
    expect(layout.pieces.length).toBeLessThanOrEqual(2524);
    expect(layout.pieces.some(piece => piece.kind === 'bridge'), name).toBe(true);
    expect(fitsBoard(network, layout.board!, layout.boardSize)).toBe(true);
  }
}, 30_000);

it('uses the centre of the terrain on a 100-piece mountain route', () => {
  for (const seed of ['98765', '16418', '81']) {
    const world = { ...defaults, seed, theme: 'alpine' as const, terrain: 85 };
    const plans = planTracks(100, 10, 4, 50, trackSeed(seed), [], false, world, 'auto', routeDefaults);
    let route = plans.next();
    while (!route.done) route = plans.next();
    const { layout, network } = route.value;
    expect(network.closed, seed).toBe(true);
    expect(layout.boardSize).toBe(BOARD_SIZE);
    expect(layout.board).toEqual(centerBoard(network));
    const [cx, cz] = layout.board!;
    const b = boardBounds(network);
    const halfX = (b.maxX - b.minX) / 2, halfZ = (b.maxZ - b.minZ) / 2;
    const points = network.base.points;
    const depth = (point: typeof points[number]) => Math.max(
      Math.abs(point.position.x - cx) / halfX, Math.abs(point.position.z - cz) / halfZ);
    let central = 0;
    for (let i = 1; i < points.length; i++) if (depth(points[i]) < .5) central += points[i].s - points[i - 1].s;
    expect(points.some(p => depth(p) < .24), seed).toBe(true);
    expect(central / network.base.length, seed).toBeGreaterThan(.13);
  }
}, 25_000);

it('keeps required parts while selecting a route through the centre', () => {
  const examples: { seed: string; count: number; selection: readonly Kind[]; magnet?: number }[] = [
    { seed: '98765', count: 100, selection: generatorPalette, magnet: 50 },
    { seed: '123', count: 400, selection: ['bank90'] },
    { seed: '16418', count: 400, selection: ['verticalHairpin'] },
    { seed: '16418', count: 400, selection: generatorPalette },
    { seed: '46219', count: 2500, selection: generatorPalette },
  ];
  for (const { seed, count, selection, magnet = 90 } of examples) {
    const plans = planTracks(count, 10, 4, magnet, trackSeed(seed), selection, false, undefined, 'auto', routeDefaults);
    let route = plans.next();
    while (!route.done) route = plans.next();
    const { layout, network } = route.value;
    expect(network.closed, seed).toBe(true);
    expect(network.problems.size).toBe(0);
    expect(layout.pieces.length).toBeGreaterThanOrEqual(count);
    expect(layout.pieces.length).toBeLessThanOrEqual(count + 24);
    expect(selection.every(kind => layout.pieces.some(piece => piece.kind === kind)), seed).toBe(true);
    expect(infieldShare(network), seed + ' ' + selection.join(',')).toBeGreaterThan(.16);
    if (selection.length > 1 || selection[0] === 'bank90') {
      expect(layout.pieces.some(piece => piece.kind === 'bridge'), seed).toBe(true);
    }
  }
}, 70_000);
