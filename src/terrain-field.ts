import { biomeSampler, habitat, type BiomePlan } from './biomes';
import type { Network } from './network';
import { LEGACY_BOARD_SIZE } from './board';
import { randomWorld, type Theme, type WorldSettings } from './world-layout';
import { erodeTerrain } from './terrain-noise';
import { fade, landform } from './landform';
import { planWorld } from './world-plan';
import type { Kind } from './track';

const baselineDivisions = 288;
type WaterPoint = { x: number; z: number; width: number; level?: number };
export type Lake = { x: number; z: number; radiusX: number; radiusZ: number; level: number; ice?: boolean };
export type Ocean = { coast: { x: number; z: number }[]; level: number };
export type TerrainInput = { samples: Float32Array; seed: string; terrain: number; theme: Theme; board: [number, number]; floor: number; size: number; biomes?: BiomePlan };
export type TerrainData = { height: Float32Array; roadDistance: Float32Array; river: WaterPoint[]; stream?: WaterPoint[]; lake?: Lake; dryRiver?: WaterPoint[]; ocean?: Ocean; frost?: boolean; left: number; near: number; snowline: number; size: number; divisions: number };
export const grounded = new Set<Kind>(['start','short','straight','long','turn','bank','hairpin','flat45','flat90','flat135','flat180',
  'bank45','bank90','bank135','bank180','climb','descent','steepClimb','steepDescent','riseTurn','fallTurn','levelLink','boost','shuffle','wave','chicane']);
const wetlands = new Set<Theme>(['alpine', 'snow', 'forest', 'conifer', 'canyon', 'coast', 'plains', 'tropical']);

export function terrainInput(network: Network, world: WorldSettings, theme: Theme, board: [number, number], floor: number, kinds?: readonly Kind[], size = LEGACY_BOARD_SIZE): TerrainInput {
  const samples: number[] = [];
  for (const route of network.courses) {
    let last = -Infinity;
    for (const { position: p, s, right, up, gap, piece } of route.points) {
      // Preserve airspace under the jump as well as space beneath the deck.
      if (s - last < 2.8) continue;
      last = s;
      samples.push(p.x, p.z, gap ? floor : p.y - Math.abs(right.y) * 1.05, gap ? 1 : 0,
        !gap && up.y > .84 && kinds && grounded.has(kinds[piece]) ? 1 : 0, kinds?.[piece] === 'bridge' ? 1 : 0);
    }
  }
  return { samples: Float32Array.from(samples), seed: world.seed, terrain: world.terrain, theme, board, floor, size };
}

function sample(data: Float32Array, col: number, row: number, divisions: number) {
  const stride = divisions + 1;
  const i = Math.max(0, Math.min(divisions - 1, Math.floor(col)));
  const j = Math.max(0, Math.min(divisions - 1, Math.floor(row)));
  const u = Math.max(0, Math.min(1, col - i)), v = Math.max(0, Math.min(1, row - j)), a = j * stride + i;
  return u + v <= 1 ? data[a] * (1 - u - v) + data[a + 1] * u + data[a + stride] * v
    : data[a + stride + 1] * (u + v - 1) + data[a + 1] * (1 - v) + data[a + stride] * (1 - u);
}

export function buildTerrain({ samples, seed, terrain, theme, board, floor, size, biomes }: TerrainInput): TerrainData {
  const divisions = Math.round(baselineDivisions * size / LEGACY_BOARD_SIZE);
  const stride = divisions + 1, step = size / divisions;
  const left = board[0] - size / 2, near = board[1] - size / 2;
  const distances = new Float32Array(stride ** 2).fill(160);
  const gradingRadius = 191;
  const bench = new Float32Array(stride ** 2);
  const benchDistance = new Float32Array(stride ** 2).fill(Infinity);
  const search = Math.ceil(gradingRadius / step);
  const ceiling = new Float32Array(stride ** 2).fill(Infinity);
  const bridgeClearance = new Float32Array(stride ** 2);
  for (let at = 0; at < samples.length; at += 6) {
    const x = samples[at], z = samples[at + 1], y = samples[at + 2];
    const col = Math.round((x - left) / step), row = Math.round((z - near) / step);
    const solid = samples[at + 4] === 1;
    const clearance = Math.max(0, y - (solid ? .46 : .78) - floor);
    for (let j = Math.max(0, row - search); j <= Math.min(divisions, row + search); j++) {
      for (let i = Math.max(0, col - search); i <= Math.min(divisions, col + search); i++) {
        const index = j * stride + i;
        const distance = Math.hypot(left + i * step - x, near + j * step - z);
        if (distance > gradingRadius) continue;
        distances[index] = Math.min(distances[index], distance);
        if (samples[at + 5] && distance < 15) bridgeClearance[index] = Math.max(bridgeClearance[index], clearance);
        const setback = samples[at + 3] ? 25 : solid ? 13 : 21;
        if (solid && distance < benchDistance[index]) { benchDistance[index] = distance; bench[index] = clearance; }
        const cut = Math.max(0, distance - setback);
        const grading = cut * .49 + 350 * fade((distance - 85) / (gradingRadius - 85));
        // A smooth valley shoulder avoids the sawtooth cliff left by ending the grading at the search boundary.
        ceiling[index] = Math.min(ceiling[index], clearance + grading);
      }
    }
  }
  const rng = randomWorld(seed + ':water');
  const { amplitude, high, phaseX, phaseZ, noise, height: natural } = landform(seed, theme, terrain, board, size);
  const height = new Float32Array(distances.length);
  const landscape = planWorld({ theme, terrain, seed, quality: 'high', density: 0, foliage: 0, time: 'day', weather: 'clear' }, size);
  if (!amplitude) return { height, roadDistance: distances, river: [], left, near, size, divisions, snowline: Infinity };
  const weights = biomes && biomes.sites.length > 1 ? biomeSampler(biomes) : undefined;
  for (let j = 0; j <= divisions; j++) for (let i = 0; i <= divisions; i++) {
    const x=left+i*step, z=near+j*step;
    const h=natural(x,z);
    let value=h;
    if (biomes && weights && h>4) {
      const mix=weights(x,z);
      let relief=0;
      for(let k=0;k<mix.length;k++) relief+=mix[k]*habitat[biomes.sites[k].type].relief;
      const inland = theme==='coast' ? fade((board[0]+landscape.shore(z-board[1])-x-45)/370) : 1;
      value=h*(1+(relief-1)*inland);
    }
    height[j*stride+i]=value;
  }
  erodeTerrain(height, stride, step, high ? 8 : 5);
  for (let i = 0; i < height.length; i++) {
    const shoulder = 1 - fade((benchDistance[i] - 9) / 43);
    const blend = fade((distances[i] - 13) / (gradingRadius - 13));
    const native = height[i] * (.11 + .89 * blend) + 1.1 * (1 - blend);
    height[i] = Math.min(ceiling[i], native * (1 - shoulder) + bench[i] * shoulder);
  }
  const probe = (data: Float32Array, x: number, z: number) => sample(data, (x - left) / step, (z - near) / step, divisions);
  const river: WaterPoint[] = [];
  let lake: Lake | undefined;
  let stream: WaterPoint[] | undefined;
  const plannedCrossing = (x: number, z: number) => probe(bridgeClearance, x, z) > 2.9 && probe(ceiling, x, z) > 2.6;
  if (terrain > 10 && wetlands.has(theme)) {
    // Look for a continuous corridor free of rails, preferring natural valleys and nearby water.
    let best = -Infinity;
    for (const offset of [0, -.046, .046, .32, -.32, .40, -.40, .23, -.23, .14, -.14]) {
      let segment: WaterPoint[] = [];
      let cost = 0;
      const save = () => {
        const score = segment.length - cost * .021 - Math.abs(offset) * 112;
        if (segment.length >= 12 && score > best) { best = score; river.splice(0, river.length, ...segment); }
        segment = [];
        cost = 0;
      };
      let previousX: number | undefined;
      for (let j = 6; j < divisions - 6; j++) {
        const z = near + j * step;
        const sway = noise.perlin(phaseX, j / 43 + phaseZ) + noise.perlin(phaseX + 8, j / 17 + phaseZ) * .22;
        const planned = landscape.channelAt(z - board[1]);
        const desired = Math.abs(offset) < .1 && Number.isFinite(planned)
          ? board[0] + planned + offset * size : board[0] + offset * size + 121 * sway;
        const width = 8.5 + 6.5 * (noise.simplex(j / 35 + phaseX, phaseZ) + 1) / 2;
        const current = previousX ?? desired;
        let x: number | undefined, bestLocal = Infinity;
        for (const shift of [0, -3.2, 3.2, -6.4, 6.4]) {
          const candidate = current + shift;
          if (probe(distances, candidate, z) <= width + 31 && !plannedCrossing(candidate, z)) continue;
          const downriver = probe(height, candidate, z) + probe(height, candidate, z + step * 3) * .31;
          const score = downriver + Math.abs(candidate - desired) * .21 + Math.abs(shift) * .66;
          if (score < bestLocal) { x = candidate; bestLocal = score; }
        }
        if (x !== undefined) {
          segment.push({ x, z, width });
          cost += probe(height, x, z);
          previousX = x;
        } else { save(); previousX = undefined; }
      }
      save();
    }
    const smoothed = river.map((point, index) => {
      const x = (river[Math.max(0,index-2)].x + 2 * river[Math.max(0,index-1)].x + 4 * point.x
        + 2 * river[Math.min(river.length-1,index+1)].x + river[Math.min(river.length-1,index+2)].x) / 10;
      return probe(distances, x, point.z) > point.width + 26 || plannedCrossing(x, point.z) ? { ...point, x } : point;
    });
    river.splice(0, river.length, ...smoothed);
    const middle = landscape.lake && river.length ? river.reduce((best,p,i) =>
      Math.abs(p.z - board[1] - landscape.lake!.z) < Math.abs(river[best].z - board[1] - landscape.lake!.z) ? i : best, 0)
      : Math.floor(river.length * (.26 + rng() * .33));
    const lakeIndex = river.reduce((best, point, index) => {
      if (index < river.length * .16 || index > river.length * .84) return best;
      const score = (p: WaterPoint, i: number) => probe(distances, p.x, p.z) - Math.abs(i - middle) * .68
        - probe(height, p.x, p.z) * .32;
      return score(point, index) > score(river[best], best) ? index : best;
    }, middle);
    const lakeCenter = river[lakeIndex];
    if (lakeCenter && theme !== 'canyon') {
      const maxRadius = probe(distances, lakeCenter.x, lakeCenter.z) - 16;
      const radius = Math.min(theme === 'snow' ? 162 : theme === 'coast' ? 100 : 88, maxRadius * .70);
      if (radius > 14) lake = { x: lakeCenter.x, z: lakeCenter.z, radiusX: radius, radiusZ: radius * 1.33, level: .60, ice: theme === 'snow' || Boolean(biomes && weights && weights(lakeCenter.x,lakeCenter.z)
        .some((w,i)=>w>.79 && biomes.sites[i].type==='snow')) };
    }
    for (const [i, point] of river.entries()) {
      // The visible bed is a descending watercourse, with a level reach through the lake.
      point.level = !lake
        ? .72 - .21 * i / Math.max(1, river.length - 1)
        : .60 + .11 * Math.sign(lakeIndex - i) * fade((Math.abs(point.z - lake.z) - lake.radiusZ * .83) / 210);
      const col = Math.round((point.x - left) / step), row = Math.round((point.z - near) / step);
      for (let j = Math.max(0, row - 8); j <= Math.min(divisions, row + 8); j++) for (let i = Math.max(0, col - 8); i <= Math.min(divisions, col + 8); i++) {
        const distance = Math.hypot(left + i * step - point.x, near + j * step - point.z);
        const index = j * stride + i;
        const bank = Math.min(height[index], Math.max(.14, distance - point.width) * .076);
        const bankBlend = fade((distance - point.width - 5) / (high ? 56 : 36));
        const shoulder = Math.max(0, distance - point.width) * .49;
        height[index] = Math.min(height[index], bank * (1 - bankBlend) + Math.min(height[index], shoulder + height[index] * bankBlend) * bankBlend);
        if (distance < point.width + 2) height[index] = Math.min(height[index], .12);
      }
    }
    if (lake) {
      const pool = lake;
      for (let j = 0; j <= divisions; j++) for (let i = 0; i <= divisions; i++) {
        const index = j * stride + i;
        if (distances[index] < 21) continue;
        const dx = (left + i * step - pool.x) / pool.radiusX, dz = (near + j * step - pool.z) / pool.radiusZ;
        const uneven = .071 * Math.sin(Math.atan2(dz, dx) * 3 + .8) + .048 * Math.cos(Math.atan2(dz, dx) * 5 + .4);
        const distance = Math.hypot(dx, dz) / (1 + uneven);
        if (distance > 1.35) continue;
        height[index] = Math.min(height[index], fade((distance - .82) / .53) ** 2 * height[index]);
      }
    }
  }
  if (river.length > 32 && ['alpine', 'tropical', 'snow', 'coast', 'conifer', 'forest'].includes(theme)) {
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
  const ocean = theme === 'coast' ? {
    level: .27,
    coast: Array.from({ length: 233 }, (_, i) => {
      const z = board[1] + (i - 116) * size / baselineDivisions * 3;
      return { x: board[0] + landscape.shore(z - board[1]), z };
    }),
  } : undefined;
  return { height, roadDistance: distances, river: theme === 'canyon' ? [] : river, dryRiver: theme === 'canyon' ? river : undefined,
    stream, lake, ocean, frost: theme === 'snow', left, near, size, divisions, snowline: theme === 'snow' ? amplitude * .16 : theme === 'alpine' ? amplitude * .79 + 12 : Infinity };
}

export function readTerrain(data: TerrainData) {
  const step = data.size / data.divisions;
  return { ...data, step, heightAt: (x: number, z: number) => sample(data.height, (x - data.left) / step, (z - data.near) / step, data.divisions),
    roadAt: (x: number, z: number) => sample(data.roadDistance, (x - data.left) / step, (z - data.near) / step, data.divisions) };
}

export function terrainField(network: Network, world: WorldSettings, theme: Theme, board: [number, number], floor = -.69) {
  return readTerrain(buildTerrain(terrainInput(network, world, theme, board, floor)));
}
