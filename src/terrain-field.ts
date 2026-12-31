import type { Network } from './network';
import { BOARD_SIZE } from './board';
import { randomWorld, type Theme, type WorldSettings } from './world-layout';

const divisions = Math.ceil(BOARD_SIZE / 8.75);
const stride = divisions + 1;
const step = BOARD_SIZE / divisions;
const fade = (value: number) => {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
};
const relief: Partial<Record<Theme, number>> = {
  circuit: 8, city: 5, industrial: 5, alpine: 58, canyon: 46, snow: 42, forest: 25,
};

export function terrainField(network: Network, world: WorldSettings, theme: Theme, board: [number, number], floor = -.69) {
  const [left, near] = board.map(axis => axis - BOARD_SIZE / 2);
  const distances = new Float32Array(stride ** 2).fill(120);
  const ceiling = new Float32Array(stride ** 2).fill(160);
  for (const route of network.courses) {
    let last = -Infinity;
    for (const { position: p, s, right, gap } of route.points) {
      if (gap || s - last < 3) continue;
      last = s;
      const col = Math.round((p.x - left) / step), row = Math.round((p.z - near) / step);
      for (let j = Math.max(0, row - 5); j <= Math.min(divisions, row + 5); j++) {
        for (let i = Math.max(0, col - 5); i <= Math.min(divisions, col + 5); i++) {
          const index = j * stride + i;
          const distance = Math.hypot(left + i * step - p.x, near + j * step - p.z);
          distances[index] = Math.min(distances[index], distance);
          const clearance = Math.max(0, p.y - Math.abs(right.y) * .9 - .82 - floor);
          const grading = Math.max(0, distance - 16);
          ceiling[index] = Math.min(ceiling[index], clearance + grading * grading * .035);
        }
      }
    }
  }
  const rng = randomWorld(world.seed + ':terrain');
  const phase = [rng() * 18, rng() * 18, rng() * 18];
  const amplitude = (relief[theme] ?? 0) * world.terrain / 100;
  const height = new Float32Array(distances.length);
  for (let row = 0; row <= divisions; row++) for (let col = 0; col <= divisions; col++) {
    const index = row * stride + col;
    const ridge = .5 + .5 * Math.sin(col / 13 + phase[0]) * Math.cos(row / 15 + phase[1]);
    const basin = .5 + .5 * Math.sin(col / 6 + row / 9 + phase[2]);
    const erosion = .5 + .5 * Math.cos((col + row) / 2.2 + phase[0]) * Math.sin(row / 3.8 + phase[2]);
    const natural = amplitude * (.14 + ridge ** 2 * .86) * (.27 + basin * .59 + erosion * .14);
    height[index] = Math.min(ceiling[index], natural);
  }
  const probe = (data: Float32Array, x: number, z: number) => {
    const col = Math.max(0, Math.min(divisions - .0001, (x - left) / step));
    const row = Math.max(0, Math.min(divisions - .0001, (z - near) / step));
    const i = Math.floor(col), j = Math.floor(row);
    const u = col - i, v = row - j, first = j * stride + i;
    const a = data[first] * (1 - u) + data[first + 1] * u;
    const b = data[first + stride] * (1 - u) + data[first + stride + 1] * u;
    return a * (1 - v) + b * v;
  };

  const river: { x: number; z: number }[] = [];
  if (world.terrain > 10 && ['alpine', 'forest', 'snow', 'canyon'].includes(theme)) {
    for (const side of rng() > .5 ? [1, -1] : [-1, 1]) {
      const current: typeof river = [];
      for (let i = 3; i <= Math.floor(divisions * .8); i++) {
        const z = near + i * step;
        const x = board[0] + side * (BOARD_SIZE * .40 + 22 * Math.sin(i / 10 + phase[0]));
        if (probe(distances, x, z) > 27 || probe(ceiling, x, z) > 4.5) current.push({ x, z });
        else {
          if (current.length > river.length) river.splice(0, river.length, ...current);
          current.length = 0;
        }
      }
      if (current.length > river.length) river.splice(0, river.length, ...current);
    }
    if (river.length < 9) river.length = 0;
    for (const point of river) {
      const col = Math.round((point.x - left) / step), row = Math.round((point.z - near) / step);
      for (let j = Math.max(0, row - 3); j <= Math.min(divisions, row + 3); j++) for (let i = Math.max(0, col - 3); i <= Math.min(divisions, col + 3); i++) {
        const distance = Math.hypot(left + i * step - point.x, near + j * step - point.z);
        height[j * stride + i] *= fade((distance - 14) / 16);
      }
    }
  }
  return { divisions, step, left, near, height, river, heightAt: (x: number, z: number) => probe(height, x, z) };
}
