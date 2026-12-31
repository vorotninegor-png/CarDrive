import { expect, it } from 'vitest';
import { buildTrack } from '../src/generator';
import { generatorPalette } from '../src/track';
import { routeTurns } from '../src/catalog-route';
import { fitsBoard } from '../src/board';

it('generates short, medium and long routes at every difficulty', () => {
  for (const count of [8, 100, 1000, 2500]) for (let difficulty = 1; difficulty <= 10; difficulty++) {
    const lanes = (difficulty - 1) % 4 + 1;
    const { network, layout } = buildTrack(count, difficulty, lanes, 75, 984321 + count + difficulty * 13);
    const label = count + ' / ' + difficulty + ' / ' + lanes;
    expect(layout.pieces, label).toHaveLength(count);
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

