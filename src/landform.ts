import { LEGACY_BOARD_SIZE } from './board';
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

export function landform(seed: string, theme: Theme, terrain: number, board: [number, number], size = LEGACY_BOARD_SIZE) {
  const rng = randomWorld(seed + ':terrain');
  const noise = landscapeNoise(Math.floor(rng() * 2 ** 32));
  const phaseX = rng() * 30, phaseZ = rng() * 30;
  const bearing = rng() * Math.PI * 2, sin = Math.sin(bearing), cos = Math.cos(bearing);
  const amplitude = (elevations[theme] ?? 0) * terrain / 100;
  const high = ['alpine', 'snow', 'tropical', 'canyon', 'conifer'].includes(theme);
  // A single coastal edge, indented by coves and headlands instead of a flooded inland valley.
  const shore = (z: number) => size * (.245 + .062 * noise.perlin(phaseX, z / 690 + phaseZ)
    + .087 * noise.simplex(phaseX + 7, z / 1070 + phaseZ)
    + .021 * Math.cos(z / 240 + phaseZ));
  function height(x: number, z: number) {
    if (!amplitude) return 0;
    const px = (x - board[0]) / size, pz = (z - board[1]) / size;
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
      const warped = axis + .08 * noise.simplex(v * 7.3 + phaseZ, phaseX);
      const canyon = Math.min(Math.abs(warped), Math.abs(axis - .28 - .14 * Math.sin(v * 7)));
      const table = .40 + .43 * fade((canyon - .026) / .21) + hills * .21;
      const benches = table * 6.1;
      const plateau = (Math.floor(benches) + fade((benches % 1 - .31) / .46)) / 6.1;
      const walls = fade((canyon - .02) / (.10 + .024 * Math.sin(v * 19)));
      const spires = Math.max(0, noise.simplex(domainX * 2.8, domainZ * 2.8) - .33) ** 2 * 1.3;
      shape = .026 + hills * .085 + walls * (.7 * plateau + .18 * table + strata * .10)
        + spires * fade((canyon - .045) / .11);
    }
    if (theme === 'coast') {
      const coast = shore(z - board[1]) - (x - board[0]);
      const coastalShelf = .16 + .53 * fade((coast - 22) / 113) + hills * .26;
      const land = amplitude * (coastalShelf + shape * .34);
      const beach = 17 + 22 * noise.perlin(phaseX + 10, pz * 10 + phaseZ);
      if (coast > 0) return .72 + coast * .071 + land * fade((coast - beach) / 78) * Math.exp(-coast / 2300);
      const isles = Math.max(0, noise.simplex(pz * 11.6 + phaseZ, px * 6.4 + phaseX) - .52);
      return .055 + isles ** 2 * 170 * fade((-coast - 105) / 145) * (1 - fade((-coast - 420) / 295));
    }
    if (theme === 'snow') {
      const glacier = Math.exp(-((axis * 8.4) ** 2)) * fade((v + .14) * 2.7);
      shape = shape * (1 - glacier * .51) + .066 * glacier;
    }
    return amplitude * Math.max(.012, shape);
  }
  return { height, shore, amplitude, high, phaseX, phaseZ, noise };
}
