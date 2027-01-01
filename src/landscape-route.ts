import { BOARD_SIZE, LEGACY_BOARD_SIZE, boardBounds } from './board';
import type { Network } from './network';
import type { Kind } from './track';
import type { WorldPlan } from './world-plan';

type Fit = { center: [number, number]; cost: number };

export function placeInLandscape(plan: WorldPlan, network: Network, kinds: readonly Kind[],
  size = LEGACY_BOARD_SIZE): Fit {
  const { minX, maxX, minZ, maxZ } = boardBounds(network);
  const center: [number, number] = [(minX + maxX) / 2, (minZ + maxZ) / 2];
  const slackX = (size - maxX + minX) / 2 - 1, slackZ = (size - maxZ + minZ) / 2 - 1;
  const positions: [number, number][] = [[0, 0], [205, 0], [-205, 0], [0, 220], [0, -220], [265, 190],
    [265, -190], [-265, 190], [-265, -190], [390, 0], [410, 210], [410, -210]];

  const samples = [];
  let previous = -Infinity;
  for (const point of network.base.points) {
    if (point.s - previous < 18) continue;
    samples.push(point);
    previous = point.s;
  }
  let best: Fit = { center, cost: Infinity };
  for (const [dx, dz] of size === BOARD_SIZE ? positions.slice(0, 1) : positions) {
    const location: [number, number] = [center[0] + dx, center[1] + dz];
    if (Math.abs(dx) > slackX || Math.abs(dz) > slackZ) continue;
    let cost = 0, weight = 0;
    for (const point of samples) {
      const p = point.position, x = p.x - location[0], z = p.z - location[1];
      const bridge = kinds[point.piece] === 'bridge' || kinds[point.piece] === 'raisedSpan';
      const native = plan.heightAt(x,z);
      const cut = Math.max(0, native - p.y - plan.amplitude * .065);
      const landA = plan.heightAt(x - point.forward.x * 17, z - point.forward.z * 17);
      const landB = plan.heightAt(x + point.forward.x * 17, z + point.forward.z * 17);
      const grade = (landB - landA) / 34;
      const riverDistance = Math.abs(x - plan.channelAt(z));
      const basin = plan.lake;
      const underLake = basin && Math.hypot((x - basin.x) / basin.radiusX, (z - basin.z) / basin.radiusZ) < 1;
      const ocean = plan.theme === 'coast' && (x - plan.shore(z)) > -14;
      const besideCoast = plan.theme === 'coast' && x < plan.shore(z) && plan.shore(z) - x < 340;
      const underRiver = plan.theme !== 'canyon' && riverDistance < 27;
      const throughWater = underLake || underRiver;
      cost += cut * (bridge ? .09 : .38) + Math.abs(grade - point.forward.y) * 32;
      cost += ocean ? 245 : throughWater ? (bridge ? -32 : 126) : bridge && riverDistance < 66 ? -9 : 0;
      if (besideCoast) cost -= 16;
      // Avoid trading a sensible route for a marginal placement at the very edge of the board.
      cost += Math.max(0, Math.max(Math.abs(x), Math.abs(z)) - size * .43) * .047;
      weight++;
    }
    cost = cost / Math.max(1, weight) + Math.hypot(dx,dz) * .003;
    if (cost < best.cost) best = { center: location, cost };
  }
  return best;
}
