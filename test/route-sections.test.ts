import { expect, it } from 'vitest';
import { fitsBoard } from '../src/board';
import { infieldShare, planTracks, stuntParts } from '../src/generator';
import { routeDefaults, type RouteOptions } from '../src/route-options';
import { stockPiece } from '../src/stock';

function generate(count: number, level: number, lanes: number, seed: number, options: Partial<RouteOptions> = {}) {
  const search = planTracks(count, level, lanes, 80, seed, [], false, undefined, 'auto', { ...routeDefaults, ...options });
  let result = search.next();
  while (!result.done) result = search.next();
  return result.value;
}

it('plans distinct closed routes on 1–4 lanes up to 2500 stock pieces', () => {
  const zones = [];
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
    zones.push(layout.boardSize);
  }
  expect(new Set(zones).size).toBeGreaterThanOrEqual(3);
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
  expect(dense.layout.boardSize).toBeLessThan(spacious.layout.boardSize!);
}, 20_000);
