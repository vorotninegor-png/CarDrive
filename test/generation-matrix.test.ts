import { expect, it } from 'vitest';
import { buildTrack, infieldShare } from '../src/generator';
import { CLOSURE_BUDGET, generatorPalette } from '../src/track';
import { routeTurns } from '../src/catalog-route';
import { BOARD_SIZE, fitsBoard } from '../src/board';

it('generates short, medium and long routes at every difficulty', () => {
  for (const count of [8, 100, 1000, 2000, 2500]) for (let difficulty = 1; difficulty <= 10; difficulty++) {
    const lanes = (difficulty - 1) % 4 + 1;
    const { network, layout } = buildTrack(count, difficulty, lanes, 75, 984321 + count + difficulty * 13);
    const label = count + ' / ' + difficulty + ' / ' + lanes;
    expect(layout.pieces.length, label).toBeGreaterThanOrEqual(count);
    expect(layout.pieces.length, label).toBeLessThanOrEqual(count + CLOSURE_BUDGET);
    expect(network.count, label).toBe(lanes);
    expect(network.closed, label + ' ' + network.issue).toBe(true);
    expect(fitsBoard(network, layout.board!), label).toBe(true);
  }
}, 30_000);

it('checks requested sizes with multiple seeds and actual modern modules', () => {
  for (const count of [20, 50, 100, 250, 500, 1000]) for (const seed of [31253, 84566]) {
    for (const [difficulty, lanes] of [[2, 1], [6, 2], [10, 4]]) {
      const { layout, network } = buildTrack(count, difficulty, lanes, 75, seed);
      expect(layout.pieces).toHaveLength(count);
      expect(network.closed).toBe(true);
      expect(fitsBoard(network, layout.board!)).toBe(true);
    }
  }
  for (const kind of routeTurns) {
    let generated: ReturnType<typeof buildTrack>;
    try { generated = buildTrack(50, 7, 4, 75, 46219, [kind]); }
    catch (cause) { throw new Error('Cannot generate ' + kind, { cause }); }
    const { layout, network } = generated;
    expect(network.closed, kind).toBe(true);
    expect(layout.pieces.some(piece => piece.kind === kind), kind).toBe(true);
  }
  expect(generatorPalette).toContain('verticalHairpin');
}, 30000);


it('forms continuous elevated routes and extends a short minimum to close them', async () => {
  const { stockPiece } = await import('../src/stock');
  const { compileLayout } = await import('../src/network');
  const { elevationModules } = await import('../src/track-shapes');
  for (const lanes of [1, 2, 3, 4]) for (const kind of Object.keys(elevationModules) as (keyof typeof elevationModules)[]) {
    const part = stockPiece(kind);
    const single = compileLayout({ name: kind, lanes, pieces: [part, stockPiece('straight')] });
    const socket = single.base.points[single.base.offsets[1]];
    expect(socket.position.y, kind).toBeCloseTo(part.rise!, 6);
    expect(socket.forward.y, kind).toBeCloseTo(0, 5);
    expect(socket.up.y, kind).toBeCloseTo(1, 6);
    expect(single.problems.size, kind).toBe(0);
  }
  for (const kind of Object.keys(elevationModules) as (keyof typeof elevationModules)[]) {
    const result = buildTrack(100, 8, 4, 75, 46219, [kind]);
    expect(result.network.closed, kind).toBe(true);
    expect(result.layout.pieces.some(piece => piece.kind === kind), kind).toBe(true);
  }
  const extended = buildTrack(8, 7, 4, 75, 46219, ['raisedSpan']);
  expect(extended.layout.pieces.length).toBeGreaterThan(8);
  expect(extended.network.closed).toBe(true);
  const heightOfDeck = extended.network.base.points.filter(point => extended.layout.pieces[point.piece].kind === 'raisedSpan');
  expect(heightOfDeck.length).toBeGreaterThan(0);
  expect(heightOfDeck.every(point => point.position.y >= 5.99)).toBe(true);
});

it('uses the expanded 2520 m board for a long circuit', () => {
  const { network, layout } = buildTrack(2500, 10, 4, 75, 98765, ['bridge']);
  const xs = network.base.points.map(point => point.position.x);
  const zs = network.base.points.map(point => point.position.z);
  expect(BOARD_SIZE).toBe(2520);
  expect(Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs))).toBeGreaterThan(840);
  expect(fitsBoard(network, layout.board!)).toBe(true);
});


it('uses the infield on 400-piece circuits, including routes with chosen modules', () => {
  for (const seed of [16418, 98765, 46219]) {
    for (const selection of [[], ['flat45', 'mergeTaper', 'bridge']] as const) {
      const { layout, network } = buildTrack(400, 10, 4, 75, seed, selection);
      const turns = layout.pieces.filter(piece => piece.kind === 'flat45' || piece.kind === 'bank45');
      const bridges = layout.pieces.filter(piece => piece.kind === 'bridge');
      expect(turns.length).toBeGreaterThanOrEqual(selection.length ? 2 : 8);
      expect(bridges.length).toBeGreaterThanOrEqual(1);
      expect(turns.every(piece => piece.stock && piece.radius === 28)).toBe(true);
      expect(bridges.every(piece => piece.stock && piece.length === 84)).toBe(true);
      expect(fitsBoard(network, layout.board!)).toBe(true);
      expect(network.closed).toBe(true);
      expect(network.problems.size).toBe(0);
      expect(layout.pieces.length).toBeGreaterThanOrEqual(400);
      expect(selection.every(kind => layout.pieces.some(piece => piece.kind === kind))).toBe(true);
      expect(infieldShare(network), String(seed) + ' / ' + selection.join(',')).toBeGreaterThanOrEqual(.10);
    }
  }
}, 20000);

it('places actual diagonal overpasses at different locations across the infield', () => {
  const signatures = new Set<string>();
  const crossingCounts = new Set<number>();
  for (const seed of [16418, 98765, 46219, 123, 124, 125, 126, 127, 128]) {
    const { layout, network } = buildTrack(400, 10, 4, 75, seed);
    const { points, offsets } = network.base;
    const [centerX, centerZ] = layout.board!;
    const crossings = layout.pieces.flatMap((piece, index) => {
      if (piece.kind !== 'bridge') return [];
      const midpoint = points.slice(offsets[index], offsets[index + 1]).find(point => point.t >= .5);
      if (!midpoint || Math.min(Math.abs(midpoint.forward.x), Math.abs(midpoint.forward.z)) < .6) return [];
      const lower = points.find(point => point.piece !== index
        && Math.hypot(point.position.x - midpoint.position.x, point.position.z - midpoint.position.z) < 3
        && midpoint.position.y - point.position.y > 3
        && Math.abs(point.forward.dot(midpoint.forward)) < .25);
      return lower ? [[Math.round((midpoint.position.x - centerX) / 25), Math.round((midpoint.position.z - centerZ) / 25)]] : [];
    });
    expect(crossings.length, 'Seed ' + seed).toBeGreaterThanOrEqual(1);
    expect(network.closed).toBe(true);
    expect(network.problems.size).toBe(0);
    expect(fitsBoard(network, layout.board!)).toBe(true);
    signatures.add(JSON.stringify(crossings));
    crossingCounts.add(crossings.length);
  }
  expect(signatures.size).toBeGreaterThanOrEqual(6);
  expect(crossingCounts.size).toBeGreaterThanOrEqual(3);
}, 25000);

it('routes the complete catalog through the center of the mountain circuit', async () => {
  const { defaults } = await import('../src/world-layout');
  const { planTracks } = await import('../src/generator');
  const world = { ...defaults, theme: 'alpine' as const, seed: 'Горный перевал', terrain: 94 };
  const plan = planTracks(400, 10, 4, 90, 16418, generatorPalette, false, world);
  let result = plan.next();
  while (!result.done) result = plan.next();
  const { layout, network } = result.value;
  expect(network.closed).toBe(true);
  expect(network.problems.size).toBe(0);
  expect(infieldShare(network)).toBeGreaterThanOrEqual(.18);
  expect(generatorPalette.every(kind => layout.pieces.some(piece => piece.kind === kind))).toBe(true);
}, 22000);

it('builds a race-speed profile without automatic stunt pieces and keeps the selected ones', async () => {
  const { planTracks } = await import('../src/generator');
  for (const types of [[], ['loop']] as const) {
    const plan = planTracks(400, 9, 4, 75, 918, types, false, undefined, 'circuit');
    let node = plan.next();
    while (!node.done) node = plan.next();
    const { network, layout } = node.value;
    expect(network.closed).toBe(true);
    expect(network.problems.size).toBe(0);
    expect(layout.pieces.some(piece => piece.kind === 'long' && piece.length === 112)).toBe(true);
    expect(layout.pieces.some(piece => piece.kind === 'loop')).toBe(types.includes('loop' as never));
    expect(layout.pieces.some(piece => ['spiral', 'barrel', 'doubleLoop', 'swapJump', 'boost'].includes(piece.kind))).toBe(false);
  }
});
