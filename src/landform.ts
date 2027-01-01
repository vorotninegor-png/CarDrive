import { BOARD_SIZE } from './board';
import { landscapeNoise } from './terrain-noise';
import { randomWorld, type Theme } from './world-layout';

const elevations: Partial<Record<Theme, number>> = {
  circuit: 15, city: 10, industrial: 13, alpine: 325, canyon: 244, snow: 309, forest: 91,
  plains: 61, coast: 164, tropical: 220, desert: 107, conifer: 184,
};
export const fade = (value: number) => {
  const t = Math.min(1, Math.max(0, value));
  return t * t * t * (10 + t * (-15 + t * 6));
};

export function landform(seed: string, theme: Theme, terrain: number, board: [number, number]) {
  const rng = randomWorld(seed + ':terrain');
  const noise = landscapeNoise(Math.floor(rng() * 2 ** 32));
  const phaseX = rng() * 30, phaseZ = rng() * 30;
  const bearing = rng() * Math.PI * 2, sin = Math.sin(bearing), cos = Math.cos(bearing);
  const amplitude = (elevations[theme] ?? 0) * terrain / 100;
  const high = ['alpine', 'snow', 'tropical', 'canyon', 'conifer'].includes(theme);
  function height(x: number, z: number) {
    if (!amplitude) return 0;
    const px = (x - board[0]) / BOARD_SIZE, pz = (z - board[1]) / BOARD_SIZE;
    const u = px * cos + pz * sin, v = -px * sin + pz * cos;
    const axis = u - .21 * noise.perlin(phaseX, v * 3.2 + phaseZ);
    const ring = 1 - Math.exp(-((axis * 2.85) ** 2));
    const hills = .48 + noise.fractal(u * 3.9 + phaseX, v * 3.1 + phaseZ) * .93;
    const domainX = u * 4.7 + phaseX + noise.perlin(px * 2.4, pz * 2.5) * .48;
    const domainZ = v * 3.0 + phaseZ + noise.perlin(px * 3.1 + 8.2, pz * 2.7) * .43;
    const strata = noise.ridge(domainX, domainZ);
    const gullies = Math.abs(noise.perlin(domainX * 1.7 + 12, domainZ * 1.7));
    const contours = Math.exp(-(((axis - .38) * 2.5) ** 2)) * (.66 + noise.perlin(v * 2.2 + 3.1, phaseX));
    const bulk = high ? .027 + hills * (.20 + ring * .88) + ring * (strata - .50) * .34 + contours * .28
      : .027 + hills ** 2 * (.60 + .21 * ring);
    const micros = noise.fractal(domainX * 2.8 + 4, domainZ * 2.8) * (high ? .060 : .045);
    let shape = bulk + micros - (.065 - .065 * fade(gullies * 4.8)) * ring;
    if (theme === 'canyon') {
      const shelves = shape * 9;
      shape = shape * .62 + (.5 + Math.floor(shelves) + .66 * fade((shelves % 1 - .16) * 1.5)) / 9 * .38;
    }
    if (theme === 'coast') shape *= .28 + .72 * fade((u + .45) / .64);
    return amplitude * Math.max(.012, shape);
  }
  return { height, amplitude, high, phaseX, phaseZ, noise };
}
