import { expect, it } from 'vitest';
import { buildTrack } from '../src/generator';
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
