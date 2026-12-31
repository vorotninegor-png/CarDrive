import type { Network } from './network';
import { BOARD_SIZE } from './board';
import { randomWorld, type Theme, type WorldSettings } from './world-layout';

const divisions = 96;
const stride = divisions + 1;
const step = BOARD_SIZE / divisions;
const fade = (value: number) => {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
};
const relief: Partial<Record<Theme, number>> = {
  circuit: 2, city: 3, industrial: 3, alpine: 36, canyon: 31, snow: 26, forest: 16,
};

export function terrainField(network: Network, world: WorldSettings, theme: Theme, board: [number, number]) {
  const [left, near] = board.map(axis => axis - BOARD_SIZE / 2);
  const distances = new Float32Array(stride ** 2).fill(120);
  for (const route of network.courses) {
    let last = -Infinity;
    for (const { position: p, s } of route.points) {
      if (s - last < 3) continue;
      last = s;
      const col = Math.round((p.x - left) / step), row = Math.round((p.z - near) / step);
      for (let j = Math.max(0, row - 5); j <= Math.min(divisions, row + 5); j++) {
        for (let i = Math.max(0, col - 5); i <= Math.min(divisions, col + 5); i++) {
          const index = j * stride + i;
          distances[index] = Math.min(distances[index], Math.hypot(left + i * step - p.x, near + j * step - p.z));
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
    const broad = .5 + .5 * Math.sin(col / 9 + phase[0]) * Math.cos(row / 11 + phase[1]);
    const detail = .5 + .5 * Math.sin(col / 4 + row / 5 + phase[2]);
    const shoulder = fade((distances[index] - 18) / 28);
    height[index] = amplitude * shoulder * broad ** 1.55 * (.61 + .39 * detail);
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
      for (let i = 3; i <= 76; i++) {
        const z = near + i * step;
        const x = board[0] + side * (BOARD_SIZE * .40 + 22 * Math.sin(i / 10 + phase[0]));
        if (probe(distances, x, z) > 27) current.push({ x, z });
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
