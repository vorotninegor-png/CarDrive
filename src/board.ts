import type { Network } from './network';

export const LEGACY_BOARD_SIZE = 2520;
export const BOARD_SIZE = LEGACY_BOARD_SIZE * 2;
export type BoardCenter = [number, number];

export function boardBounds(network: Network) {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const rail of network.courses) for (const { position } of rail.points) {
    minX = Math.min(minX, position.x);
    minZ = Math.min(minZ, position.z);
    maxX = Math.max(maxX, position.x);
    maxZ = Math.max(maxZ, position.z);
  }
  return { minX, minZ, maxX, maxZ };
}

export function centerBoard(network: Network): BoardCenter {
  if (!network.base.points.length) return [0, 0];
  const { minX, minZ, maxX, maxZ } = boardBounds(network);
  return [(minX + maxX) / 2, (minZ + maxZ) / 2];
}

export function fitsBoard(network: Network, center: BoardCenter, size = BOARD_SIZE) {
  const { minX, minZ, maxX, maxZ } = boardBounds(network);
  const limit = size / 2 - 1;
  return minX >= center[0] - limit && maxX <= center[0] + limit
    && minZ >= center[1] - limit && maxZ <= center[1] + limit;
}
