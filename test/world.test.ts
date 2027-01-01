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
    if (theme === 'circuit') expect(generated.objects.some(item => item.kind === 'pit')).toBe(true);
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

it('keeps terrain level near every rail and rebuilds the same hills and river from the world seed', async () => {
  const { terrainField } = await import('../src/terrain-field');
  const { network, layout } = buildTrack(40, 4, 4, 60, 718);
  const world = { ...defaults, theme: 'alpine' as const, seed: 'Альпы', terrain: 90 };
  const field = terrainField(network, world, world.theme, layout.board!);
  expect(field.height).toEqual(terrainField(network, world, world.theme, layout.board!).height);
  expect(Math.max(...field.height)).toBeGreaterThan(10);
  expect(field.river.length).toBeGreaterThan(8);
  expect(field.river.every(p => field.heightAt(p.x, p.z) < .20)).toBe(true);
  for (const route of network.courses) for (const point of route.points) {
    expect(field.heightAt(point.position.x, point.position.z)).toBeLessThan(.02);
  }
  expect(terrainField(network, { ...world, terrain: 0 }, world.theme, layout.board!).height.every(h => h === 0)).toBe(true);
});

it('grades alpine terrain beneath an elevated circuit without covering the lowest rail', async () => {
  const { planTracks } = await import('../src/generator');
  const { terrainField } = await import('../src/terrain-field');
  const { tableSurface } = await import('../src/supports');
  const world = { ...defaults, theme: 'alpine' as const, seed: 'Трасса в долине', terrain: 87 };
  const planning = planTracks(100, 7, 4, 75, 16418, [], false, world);
  let result = planning.next();
  while (!result.done) result = planning.next();
  const { network, layout } = result.value;
  expect(layout.pieces.some(piece => piece.kind === 'raisedSpan')).toBe(true);
  const floor = tableSurface(network, layout.pieces.map(piece => piece.kind));
  const terrain = terrainField(network, world, world.theme, layout.board!, floor);
  expect(Math.max(...terrain.height)).toBeGreaterThan(24);
  let risesAlongTrack = false;
  for (const course of network.courses) for (const point of course.points) {
    if (point.gap) continue;
    const { x, z, y } = point.position;
    const ground = floor + terrain.heightAt(x, z);
    expect(ground + .22 + Math.abs(point.right.y) * .86).toBeLessThan(y);
    if (ground > floor + 1.8 && y > 3) risesAlongTrack = true;
  }
  expect(risesAlongTrack).toBe(true);
});

it('builds different seeded ridgelines and water bodies while preserving the jump corridor', async () => {
  const { terrainField } = await import('../src/terrain-field');
  const { network, layout } = buildTrack(100, 8, 4, 75, 918, ['swapJump']);
  const world = { ...defaults, theme: 'tropical' as const, seed: 'Побережье 29', terrain: 94, quality: 'extreme' as const,
    textureDetail: 90, effects: { clouds: false, reflections: true } };
  const land = terrainField(network, world, world.theme, layout.board!);
  const other = terrainField(network, { ...world, seed: 'Побережье 30' }, world.theme, layout.board!);
  expect(land.height).not.toEqual(other.height);
  expect(land.river.length).toBeGreaterThan(30);
  expect(land.lake).toBeDefined();
  expect(land.heightAt(land.lake!.x, land.lake!.z)).toBeLessThan(land.lake!.level);
  for (const point of network.base.points.filter(point => point.gap)) {
    expect(land.heightAt(point.position.x, point.position.z)).toBeLessThan(.02);
  }
  const restored = parseLayout(JSON.stringify({ format: 'cardrive-track-1', ...layout, world }));
  expect(restored.world?.quality).toBe('extreme');
  expect(restored.world?.effects).toEqual({ clouds: false, reflections: true });
  expect(restored.world?.textureDetail).toBe(90);
});

it('forms smooth connected mountains and grades the shoulder safely against the stock road', async () => {
  const { landform } = await import('../src/landform');
  const { buildTerrain, terrainInput, readTerrain } = await import('../src/terrain-field');
  const { tableSurface } = await import('../src/supports');
  const { network, layout } = buildTrack(180, 8, 4, 75, 918, ['bridge']);
  const settings = { ...defaults, theme: 'alpine' as const, seed: 'Горный перевал', terrain: 94, quality: 'extreme' as const };
  const board = layout.board!;
  const natural = landform(settings.seed, settings.theme, settings.terrain, board);
  const relief = Array.from({ length: 60 }, (_, i) => natural.height(board[0] - 1400 + i * 49, board[1] + 42));
  expect(Math.max(...relief) - Math.min(...relief)).toBeGreaterThan(50);
  expect(Math.max(...relief.slice(1).map((height, i) => Math.abs(height - relief[i])))).toBeLessThan(62);
  const kinds = layout.pieces.map(part => part.kind);
  const floor = tableSurface(network, kinds);
  const data = readTerrain(buildTerrain(terrainInput(network, settings, settings.theme, board, floor, kinds)));
  for (const route of network.courses) for (const point of route.points) {
    if (!point.gap) expect(floor + data.heightAt(point.position.x, point.position.z) + .21 + Math.abs(point.right.y) * .70)
      .toBeLessThan(point.position.y);
  }
  expect(data.river.every((point,i) => !i || point.level! <= data.river[i-1].level! + .00001)).toBe(true);
});

it('connects ordinary stock road to the modeled earth and leaves bridge decks clear', async () => {
  const { roadbedSections } = await import('../src/terrain-roadbed');
  const { buildTerrain, terrainInput, readTerrain } = await import('../src/terrain-field');
  const { tableSurface, DECK_DEPTH } = await import('../src/supports');
  const { network, layout } = buildTrack(180, 8, 4, 75, 918, ['bridge']);
  const world = { ...defaults, theme: 'alpine' as const, seed: 'Каменистая долина', terrain: 94 };
  const kinds = layout.pieces.map(part => part.kind);
  const floor = tableSurface(network, kinds);
  const field = readTerrain(buildTerrain(terrainInput(network, world, world.theme, layout.board!, floor, kinds)));
  const height = (x: number, z: number) => floor + field.heightAt(x, z);
  const sections = roadbedSections(network, kinds, height);
  expect(sections.flat().length).toBeGreaterThan(50);
  for (const row of sections.flat()) {
    const point = network.base.points[row.index];
    expect(kinds[point.piece]).not.toBe('bridge');
    expect(point.gap).toBe(false);
    expect(row.leftBase.y).toBeLessThan(height(row.leftBase.x,row.leftBase.z));
    expect(row.rightBase.y).toBeLessThan(height(row.rightBase.x,row.rightBase.z));
    expect(row.left.clone().sub(network.courses[0].points[row.index].position).dot(network.courses[0].points[row.index].up))
      .toBeCloseTo(-DECK_DEPTH + .014, 5);
  }
  expect(network.base.points.some(point => kinds[point.piece] === 'bridge' && point.position.y > floor + 3)).toBe(true);
});

it('plans five distinct biomes, then places a stock race in the available landscape', async () => {
  const { planWorld } = await import('../src/world-plan');
  const { placeInLandscape } = await import('../src/landscape-route');
  const { planTracks } = await import('../src/generator');
  const { fitsBoard } = await import('../src/board');
  const { terrainField } = await import('../src/terrain-field');
  const placements = new Set<string>();
  for (const theme of ['alpine','conifer','canyon','snow','coast'] as const) {
    const world = { ...defaults, theme, seed: 'Пять биомов', terrain: 94, quality: 'high' as const };
    const plan = planWorld(world);
    expect(plan.natural).toBe(true);
    expect(Number.isFinite(plan.channelAt(0))).toBe(true);
    if (theme === 'coast') {
      expect(plan.heightAt(plan.shore(0)+125,0)).toBeLessThan(1.0);
      expect(plan.heightAt(plan.shore(0)-160,0)).toBeGreaterThan(16);
    }
    const route = planTracks(200, 8, 4, 75, 918, [], false, world, 'circuit');
    let node = route.next();
    while (!node.done) node = route.next();
    const { network, layout } = node.value;
    placements.add(JSON.stringify(layout.pieces.map(p => p.kind)));
    expect(network.closed, theme).toBe(true);
    expect(network.problems.size, theme).toBe(0);
    expect(fitsBoard(network, layout.board!), theme).toBe(true);
    expect(layout.board).toEqual(placeInLandscape(plan, network, layout.pieces.map(p => p.kind)).center);
    const field = terrainField(network, world, theme, layout.board!);
    if (theme === 'canyon') {
      expect(field.river).toHaveLength(0);
      expect(field.dryRiver?.length).toBeGreaterThan(10);
    } else if (theme === 'snow') {
      expect(field.lake?.ice).toBe(true);
    } else if (theme === 'coast') {
      expect(field.ocean?.coast.length).toBeGreaterThan(100);
      expect(field.ocean?.level).toBeLessThan(.30);
    }
  }
  expect(placements.size).toBeGreaterThanOrEqual(3);
}, 30000);

it('fills continuous forest outside a road corridor without crossing the rails', async () => {
  const { forestCanopy } = await import('../src/forest-canopy');
  const { network } = buildTrack(40, 4, 2, 75, 17);
  const trees = forestCanopy('conifer', 'Автодром среди елей', 93, 4, -1260, -1260, 2520,
    (x,z) => 28 + Math.sin(x/210) * 7 + Math.sin(z/210) * 6, () => true, clearance(network));
  expect(trees.length).toBeGreaterThan(7000);
  expect(trees.some(tree => Math.abs(tree.x) > 800 && Math.abs(tree.z) > 800)).toBe(true);
  expect(trees.every(clearance(network))).toBe(true);
});

it('covers the doubled board without coarsening the roadbed height samples', async () => {
  const { BOARD_SIZE, LEGACY_BOARD_SIZE } = await import('../src/board');
  const { buildTerrain, readTerrain, terrainInput } = await import('../src/terrain-field');
  const { layout, network } = buildTrack(40, 4, 2, 75, 918);
  const world = { ...defaults, seed: 'Площадка 5040', theme: 'alpine' as const };
  const board = layout.board!;
  const kinds = layout.pieces.map(piece => piece.kind);
  const field = readTerrain(buildTerrain(terrainInput(network, world, world.theme, board, -.69, kinds, BOARD_SIZE)));
  expect(field.left).toBe(board[0] - 2520);
  expect(field.near).toBe(board[1] - 2520);
  expect(field.divisions).toBe(576);
  expect(field.step).toBe(LEGACY_BOARD_SIZE / 288);
  expect(field.step * field.divisions).toBe(5040);
  expect(Number.isFinite(field.heightAt(board[0] + 2400, board[1] + 2400))).toBe(true);
});
