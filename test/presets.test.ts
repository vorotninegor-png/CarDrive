import { expect, it } from 'vitest';
import { fitsBoard } from '../src/board';
import { compileLayout } from '../src/network';
import { presetTracks } from '../src/preset-tracks';
import { isTunnel } from '../src/tunnels';

it('builds ten distinct fixed circuits with a full lap through all four lanes', () => {
  const layouts = presetTracks();
  expect(layouts).toEqual(presetTracks());
  expect(new Set(layouts.map(track => track.name)).size).toBe(10);
  expect(new Set(layouts.map(track => track.world?.theme)).size).toBe(5);
  for (const track of layouts) {
    const network = compileLayout(track);
    expect(network.closed, track.name + ' ' + network.issue).toBe(true);
    expect(fitsBoard(network, track.board!), track.name).toBe(true);
    expect(track.pieces.at(-1)?.kind).toBe('shuffle');
    expect(track.pieces.some(piece => piece.kind === 'bridge'), track.name).toBe(true);
    expect(track.pieces.some(piece => isTunnel(piece.kind)), track.name).toBe(true);
    expect(network.base.points.some(point => point.position.y > 4)).toBe(true);
    expect(network.permutation).toEqual([3, 0, 1, 2]);
  }
});
