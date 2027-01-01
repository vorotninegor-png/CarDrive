import type { Kind, TrackPoint } from './track';

export const tunnelKinds = {
  tunnelRock: 'Короткий скальный проход', tunnelMountain: 'Горный тоннель',
  tunnelWinding: 'Извилистый тоннель', tunnelRise: 'Тоннель с подъёмом',
  tunnelFall: 'Тоннель со спуском', tunnelTurn: 'Тоннель с поворотом',
  tunnelSplit: 'Два параллельных тоннеля',
} as const;

export const tunnelSpans = {
  tunnelRock: 12, tunnelMountain: 36, tunnelWinding: 32, tunnelRise: 24, tunnelFall: 24, tunnelSplit: 44,
} as const;

export const isTunnel = (kind?: Kind) => kind === 'tunnel' || !!kind && Object.hasOwn(tunnelKinds, kind);

export function tunnelOffset(lane: number, count: number, t: number) {
  if (count < 2) return 0;
  const u = Math.max(0, Math.min(1, (t - .05) / .24, (.95 - t) / .24));
  return (lane < Math.floor(count / 2) ? -1 : 1) * 2.4 * u ** 3 * (10 + u * (-15 + 6 * u));
}

export function tunnelGroups(count: number, split: boolean) {
  return split && count > 1 ? [[0, Math.floor(count / 2)], [Math.floor(count / 2), count]] : [[0, count]];
}

export type TunnelMesh = { positions: number[]; indices: number[] };

type Section = readonly (readonly [number, number])[];
export function tunnelSurface(mesh: TunnelMesh, a: TrackPoint, b: TrackPoint, first: Section, second: Section, offsetA: number, offsetB: number) {
  const start = mesh.positions.length / 3;
  const size = first.length;
  for (const [point, offsets, shift] of [[a, first, offsetA], [b, second, offsetB]] as const) {
    for (const [x, y] of offsets) {
      const o = x + shift;
      mesh.positions.push(point.position.x + point.right.x * o + point.up.x * y,
        point.position.y + point.right.y * o + point.up.y * y,
        point.position.z + point.right.z * o + point.up.z * y);
    }
  }
  for (let i = 0; i + 1 < size; i++) {
    const n = start + i;
    mesh.indices.push(n, n + size, n + 1, n + 1, n + size, n + size + 1);
  }
}

export function tunnelArch(half: number): Section {
  return [[-half, -.28], [-half, 1.55], [-half * .84, 2.24], [-half * .45, 2.60],
    [half * .45, 2.60], [half * .84, 2.24], [half, 1.55], [half, -.28]];
}

export function tunnelRockface(half: number, altitude: number, phase: number): Section {
  const height = 2.92 + altitude;
  return [[-half - 12 - altitude * .45, -.55], [-half - 7, height * .38], [-half - 1.3, height * .77],
    [-half * .54, height * (.91 + .05 * Math.sin(phase))], [half * .39, height],
    [half + 1.6, height * .75], [half + 6, height * .42],
    [half + 12 + altitude * .53, -.55]];
}
