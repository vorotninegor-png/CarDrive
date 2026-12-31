import { expect, it } from 'vitest';
import { buildTrack } from '../src/generator';
import { clearance, defaults, themes, worldObjects } from '../src/world-layout';
import { parseLayout } from '../src/storage';

it('generates repeatable themed batches clear of the track without mutating track geometry', () => {
  const { network, layout } = buildTrack(28, 4, 2, 50, 7912);
  const road = JSON.stringify(layout.pieces);
  const free = clearance(network);
  for (const theme of Object.keys(themes) as (keyof typeof themes)[]) {
    const settings = { ...defaults, theme, seed: 'CarDrive', density: 24 };
    const generated = worldObjects(network, settings, layout.board);
    expect(worldObjects(network, settings, layout.board)).toEqual(generated);
    expect(generated.objects.length > 0).toBe(theme !== 'empty');
    expect(generated.objects.every(free)).toBe(true);
    expect(worldObjects(network, { ...settings, density: 0 }, layout.board).objects).toEqual([]);
  }
  expect(free({ kind: 'tree', x: 0, z: 0, angle: 0, scale: 1 })).toBe(false);
  expect(JSON.stringify(layout.pieces)).toBe(road);
  const restored = parseLayout(JSON.stringify({ format: 'cardrive-track-1', ...layout,
    world: { ...defaults, theme: 'city', seed: 'город' },
    decorations: [{ kind: 'rock', x: 48, z: 70, angle: 0, scale: 1 }] }));
  expect(restored.world?.seed).toBe('город');
  expect(restored.decorations?.[0].kind).toBe('rock');
});
