import type { Network } from './network';
import { BOARD_SIZE } from './board';
import { randomWorld, type Theme, type WorldSettings } from './world-layout';
import { erodeTerrain, landscapeNoise } from './terrain-noise';

const divisions = 288;
const stride = divisions + 1;
const step = BOARD_SIZE / divisions;
export const fade = (value: number) => {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
};
const relief: Partial<Record<Theme, number>> = {
  circuit: 22, city: 10, industrial: 13, alpine: 385, canyon: 262, snow: 355, forest: 148,
  plains: 87, coast: 132, tropical: 260, desert: 112, conifer: 226,
};
type WaterPoint = { x: number; z: number; width: number; level?: number };
export type Lake = { x: number; z: number; radiusX: number; radiusZ: number; level: number };
export type TerrainInput = { samples: Float32Array; seed: string; terrain: number; theme: Theme; board: [number, number]; floor: number };
export type TerrainData = { height: Float32Array; river: WaterPoint[]; stream?: WaterPoint[]; lake?: Lake; left: number; near: number; snowline: number };
const wetlands = new Set<Theme>(['alpine', 'snow', 'forest', 'conifer', 'canyon', 'coast', 'plains', 'tropical']);

export function terrainInput(network: Network, world: WorldSettings, theme: Theme, board: [number, number], floor: number): TerrainInput {
  const samples: number[] = [];
  for (const route of network.courses) {
    let last = -Infinity;
    for (const { position: p, s, right, gap } of route.points) {
      // Preserve airspace under the jump as well as space beneath the deck.
      if (s - last < 2.8) continue;
      last = s;
      samples.push(p.x, p.z, gap ? floor : p.y - Math.abs(right.y) * .93, gap ? 1 : 0);
    }
  }
  return { samples: Float32Array.from(samples), seed: world.seed, terrain: world.terrain, theme, board, floor };
}

function sample(data: Float32Array, col: number, row: number) {
  const i = Math.max(0, Math.min(divisions - 1, Math.floor(col)));
  const j = Math.max(0, Math.min(divisions - 1, Math.floor(row)));
  const u = Math.max(0, Math.min(1, col - i)), v = Math.max(0, Math.min(1, row - j)), a = j * stride + i;
  return u + v <= 1 ? data[a] * (1 - u - v) + data[a + 1] * u + data[a + stride] * v
    : data[a + stride + 1] * (u + v - 1) + data[a + 1] * (1 - v) + data[a + stride] * (1 - u);
}

export function buildTerrain({ samples, seed, terrain, theme, board, floor }: TerrainInput): TerrainData {
  const left = board[0] - BOARD_SIZE / 2, near = board[1] - BOARD_SIZE / 2;
  const distances = new Float32Array(stride ** 2).fill(160);
  const gradingRadius = 104;
  const search = Math.ceil(gradingRadius / step);
  const ceiling = new Float32Array(stride ** 2).fill(Infinity);
  for (let at = 0; at < samples.length; at += 4) {
    const x = samples[at], z = samples[at + 1], y = samples[at + 2];
    const col = Math.round((x - left) / step), row = Math.round((z - near) / step);
    const clearance = Math.max(0, y - .78 - floor);
    for (let j = Math.max(0, row - search); j <= Math.min(divisions, row + search); j++) {
      for (let i = Math.max(0, col - search); i <= Math.min(divisions, col + search); i++) {
        const index = j * stride + i;
        const distance = Math.hypot(left + i * step - x, near + j * step - z);
        if (distance > gradingRadius) continue;
        distances[index] = Math.min(distances[index], distance);
        const grading = fade((distance - (samples[at + 3] ? 25 : 21)) / (gradingRadius - 21));
        // A smooth valley shoulder avoids the sawtooth cliff left by ending the grading at the search boundary.
        ceiling[index] = Math.min(ceiling[index], clearance + grading * 620);
      }
    }
  }
  const rng = randomWorld(seed + ':terrain');
  const noise = landscapeNoise(Math.floor(rng() * 2 ** 32));
  const phaseX = rng() * 30, phaseZ = rng() * 30;
  const amplitude = (relief[theme] ?? 0) * terrain / 100;
  const high = ['alpine', 'snow', 'tropical', 'canyon'].includes(theme);
  const height = new Float32Array(distances.length);
  if (!amplitude) return { height, river: [], left, near, snowline: Infinity };
  for (let j = 0; j <= divisions; j++) for (let i = 0; i <= divisions; i++) {
    const x = i / divisions * 5 + phaseX, z = j / divisions * 5 + phaseZ;
    const px = x + noise.simplex(x * .48 + 11, z * .48) * .55;
    const pz = z + noise.simplex(x * .52, z * .52 + 6) * .58;
    const basin = .52 + noise.fractal(px * .80, pz * .78);
    const distance = Math.abs(i / divisions - .5 + noise.perlin(z * .65, 6.7) * .22);
    const ranges = fade((distance - .025) / .37);
    const crests = noise.ridge(px * .83, pz * .85);
    const valley = .16 + ranges * .80;
    const rough = noise.fractal(px * 2.6, pz * 2.3) * .13;
    let profile = high ? .022 + valley * (basin * .30 + crests * (.34 + ranges * .39)) + rough * valley
      : .095 + basin * basin * .68 + rough * .7 + ranges * crests * .18;
    if (theme === 'canyon') {
      const shelves = Math.floor(profile * 11) / 11;
      profile = shelves * .59 + profile * .41;
    }
    if (theme === 'coast') profile *= .34 + .66 * fade((i / divisions - .23) / .57);
    height[j * stride + i] = amplitude * Math.max(.02, profile);
  }
  erodeTerrain(height, stride, step, high ? 8 : 5);
  for (let i = 0; i < height.length; i++) {
    const blend = fade((distances[i] - 18) / (gradingRadius - 18));
    height[i] = Math.min(ceiling[i], height[i] * (.16 + .84 * blend) + 1.8 * (1 - blend));
  }
  const probe = (data: Float32Array, x: number, z: number) => sample(data, (x - left) / step, (z - near) / step);
  const river: WaterPoint[] = [];
  let lake: Lake | undefined;
  let stream: WaterPoint[] | undefined;
  if (terrain > 10 && wetlands.has(theme)) {
    // Look for a continuous corridor free of rails, preferring natural valleys and nearby water.
    let best = -Infinity;
    for (const offset of [.32, -.32, .40, -.40, .23, -.23, .14, -.14]) {
      let segment: WaterPoint[] = [];
      let cost = 0;
      const save = () => {
        const score = segment.length - cost * .021 - Math.abs(offset) * 112;
        if (segment.length >= 12 && score > best) { best = score; river.splice(0, river.length, ...segment); }
        segment = [];
        cost = 0;
      };
      for (let j = 6; j < divisions - 6; j++) {
        const z = near + j * step;
        const sway = noise.perlin(phaseX, j / 43 + phaseZ) + noise.perlin(phaseX + 8, j / 17 + phaseZ) * .22;
        const x = board[0] + offset * BOARD_SIZE + 94 * sway;
        const width = 8.5 + 6.5 * (noise.simplex(j / 35 + phaseX, phaseZ) + 1) / 2;
        if (probe(distances, x, z) > width + 26) {
          segment.push({ x, z, width });
          cost += probe(height, x, z);
        } else save();
      }
      save();
    }
    const lakeCenter = river[Math.floor(river.length * (.26 + rng() * .33))];
    if (lakeCenter && theme !== 'canyon') {
      const maxRadius = probe(distances, lakeCenter.x, lakeCenter.z) - 25;
      const radius = Math.min(theme === 'coast' ? 100 : 63, maxRadius * .63);
      if (radius > 25) lake = { x: lakeCenter.x, z: lakeCenter.z, radiusX: radius, radiusZ: radius * 1.33, level: .64 };
    }
    for (const point of river) {
      const col = Math.round((point.x - left) / step), row = Math.round((point.z - near) / step);
      for (let j = Math.max(0, row - 8); j <= Math.min(divisions, row + 8); j++) for (let i = Math.max(0, col - 8); i <= Math.min(divisions, col + 8); i++) {
        const distance = Math.hypot(left + i * step - point.x, near + j * step - point.z);
        const index = j * stride + i;
        const bank = Math.min(height[index], Math.max(.14, distance - point.width) * .076);
        const bankBlend = fade((distance - point.width - 9) / (high ? 52 : 35));
        height[index] = Math.min(height[index], bank * (1 - bankBlend) + height[index] * bankBlend);
        if (distance < point.width + 2) height[index] = Math.min(height[index], .12);
      }
    }
    if (lake) {
      const pool = lake;
      for (let j = 0; j <= divisions; j++) for (let i = 0; i <= divisions; i++) {
        const index = j * stride + i;
        if (distances[index] < 21) continue;
        const distance = Math.hypot((left + i * step - pool.x) / pool.radiusX, (near + j * step - pool.z) / pool.radiusZ);
        if (distance > 1.35) continue;
        height[index] = Math.min(height[index], fade((distance - .82) / .53) ** 2 * height[index]);
      }
    }
  }
  if (river.length > 32 && ['alpine', 'tropical', 'snow', 'canyon'].includes(theme)) {
    const candidates = river.filter((_, i) => i > 8 && i < river.length - 8 && i % 10 === 0)
      .flatMap(p => [-1, 1].map(side => ({ p, side, height: probe(height, p.x + side * 79, p.z + 26) })))
      .filter(({ p, side, height }) => height > 12 && (!lake || Math.hypot(p.x - lake.x, p.z - lake.z) > lake.radiusZ * 1.5)
        && [15, 29, 48, 65, 81].every(d => probe(distances, p.x + side * d, p.z + d * .33) > 31))
      .sort((a, b) => b.height - a.height);
    const chosen = candidates[0];
    if (chosen) {
      const { p, side } = chosen;
      const source = Math.min(chosen.height * .83, 52);
      stream = [79, 69, 57, 48, 39, 36, 32, 24, 16, 8, 0].map(distance => ({
        x: p.x + side * distance, z: p.z + distance * .33, width: 3.9 + (1 - distance / 79) * 2.8,
        level: .65 + source * (.20 * distance / 79 + .80 * fade((distance - 32) / 9)),
      }));
      for (const point of stream) {
        const col = Math.round((point.x - left) / step), row = Math.round((point.z - near) / step);
        for (let j = Math.max(0, row - 3); j <= Math.min(divisions, row + 3); j++) for (let i = Math.max(0, col - 3); i <= Math.min(divisions, col + 3); i++) {
          const index = j * stride + i;
          const distance = Math.hypot(left + i * step - point.x, near + j * step - point.z);
          if (distances[index] < 20) continue;
          const edge = fade((distance - point.width) / 19);
          height[index] = Math.min(height[index], point.level! - .32 + edge * height[index]);
        }
      }
    }
  }
  return { height, river, stream, lake, left, near, snowline: theme === 'snow' ? amplitude * .12 : amplitude * .38 + 18 };
}

export function readTerrain(data: TerrainData) {
  return { ...data, divisions, step, heightAt: (x: number, z: number) => sample(data.height, (x - data.left) / step, (z - data.near) / step) };
}

export function terrainField(network: Network, world: WorldSettings, theme: Theme, board: [number, number], floor = -.69) {
  return readTerrain(buildTerrain(terrainInput(network, world, theme, board, floor)));
}
