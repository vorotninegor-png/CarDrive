import { LEGACY_BOARD_SIZE } from './board';
import { fade, landform } from './landform';
import { erodeTerrain } from './terrain-noise';
import { randomWorld, resolveTheme, type Theme, type WorldSettings } from './world-layout';

const cells = 80;
const stride = cells + 1;
const riverThemes = new Set<Theme>(['alpine', 'snow', 'forest', 'conifer', 'canyon', 'coast', 'plains', 'tropical']);
const isNatural = new Set<Theme>([...riverThemes, 'desert']);
export type PlannedBasin = { x: number; z: number; radiusX: number; radiusZ: number };

export function planWorld(world: WorldSettings, size = LEGACY_BOARD_SIZE) {
  const step = size / cells, edge = -size / 2;
  const theme = resolveTheme(world);
  const surface = landform(world.seed, theme, world.terrain, [0, 0], size);
  const height = new Float32Array(stride * stride);
  for (let j = 0; j <= cells; j++) for (let i = 0; i <= cells; i++) {
    height[j * stride + i] = surface.height(edge + i * step, edge + j * step);
  }
  erodeTerrain(height, stride, step, surface.high ? 7 : 4);
  function heightAt(x: number, z: number) {
    if (x < edge || x > -edge || z < edge || z > -edge) return surface.height(x, z);
    const u = (x - edge) / step, v = (z - edge) / step;
    const i = Math.min(cells - 1, Math.floor(u)), j = Math.min(cells - 1, Math.floor(v));
    const a = j * stride + i, fx = u - i, fz = v - j;
    return (height[a] * (1 - fx) + height[a + 1] * fx) * (1 - fz)
      + (height[a + stride] * (1 - fx) + height[a + 1 + stride] * fx) * fz;
  }
  const course: number[] = [];
  let lake: PlannedBasin | undefined;
  const water = world.terrain > 10 && riverThemes.has(theme);
  if (water) {
    const rng = randomWorld(world.seed + ':catchment');
    const center = theme === 'coast' ? 45 : rng() < .5 ? 20 : 60;
    const start = center + Math.floor(rng() * 13 - 6);
    const distances = new Float32Array(height.length).fill(Infinity);
    const parent = new Int16Array(height.length).fill(-1);
    distances[2 * stride + start] = 0;
    for (let j = 3; j < cells - 2; j++) {
      for (let i = 4; i <= cells - 4; i++) {
        const at = j * stride + i;
        if (theme === 'coast' && (edge + i * step > surface.shore(edge + j * step) - 30)) continue;
        for (let shift = -2; shift <= 2; shift++) {
          const prior = (j - 1) * stride + i + shift;
          const uphill = Math.max(0, height[at] - height[prior]);
          const score = distances[prior] + height[at] * .23 + uphill * 1.63 + Math.abs(shift) * 1.84
            + Math.abs(i - center) * .17;
          if (score < distances[at]) {
            distances[at] = score;
            parent[at] = i + shift;
          }
        }
      }
    }
    const finish = cells - 3;
    let column = 4;
    for (let i = 5; i <= cells - 4; i++) if (distances[finish * stride + i] < distances[finish * stride + column]) column = i;
    for (let j = finish; j >= 2 && column >= 0; j--) {
      course[j] = edge + column * step;
      column = parent[j * stride + column];
    }
    if (!Number.isFinite(course[2])) course.length = 0;
    else {
      course[0] = course[1] = course[2];
      for (let j = finish + 1; j <= cells; j++) course[j] = course[finish];
      const shifted = course.map((x, j) => {
        const at = (offset: number) => course[Math.max(0, Math.min(cells, j + offset))];
        return (at(-2) + 2 * at(-1) + x * 3 + at(1) * 2 + at(2)) / 9;
      });
      course.splice(0, course.length, ...shifted);
      const middle = Math.floor(cells * (.27 + rng() * .32));
      let low = middle;
      for (let j = middle - 9; j < middle + 9; j++) {
        if (heightAt(course[j], edge + j * step) + Math.abs(j - middle) * 1.3
          < heightAt(course[low], edge + low * step) + Math.abs(low - middle) * 1.3) low = j;
      }
      if (theme !== 'canyon' && theme !== 'coast') {
        const radiusX = (theme === 'snow' ? 135 : theme === 'alpine' ? 74 : 62) + rng() * 47;
        lake = { x: course[low], z: edge + low * step, radiusX, radiusZ: radiusX * (1.25 + .27 * rng()) };
      }
    }
  }
  function channelAt(z: number) {
    if (!course.length) return Infinity;
    const row = Math.max(0, Math.min(cells - .0001, (z - edge) / step));
    const i = Math.floor(row), t = row - i;
    return course[i] + (course[i + 1] - course[i]) * fade(t);
  }
  return { theme, natural: isNatural.has(theme), heightAt, channelAt, lake, shore: surface.shore, amplitude: surface.amplitude };
}

export type WorldPlan = ReturnType<typeof planWorld>;
