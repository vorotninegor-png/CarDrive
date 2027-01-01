import { BOARD_SIZE, boardBounds } from './board';
import type { Network } from './network';
import { isTunnel } from './tunnels';
import type { Kind } from './track';
import type { WorldPlan } from './world-plan';

type Fit = { center: [number, number]; cost: number };

export function placeInLandscape(plan: WorldPlan, network: Network, kinds: readonly Kind[]): Fit {
  const { minX, maxX, minZ, maxZ } = boardBounds(network);
  const center: [number, number] = [(minX + maxX) / 2, (minZ + maxZ) / 2];
  const slackX = (BOARD_SIZE - maxX + minX) / 2 - 1, slackZ = (BOARD_SIZE - maxZ + minZ) / 2 - 1;
  const positions: [number, number][] = [[0, 0], [205, 0], [-205, 0], [0, 220], [0, -220], [265, 190],
    [265, -190], [-265, 190], [-265, -190], [390, 0], [410, 210], [410, -210]];
  const samples = [];
  let previous = -Infinity;
  for (const point of network.base.points) {
    if (point.s - previous < 18) continue;
    samples.push(point);
    previous = point.s;
  }
  const anchor = { alpine: [-205, 0], conifer: [0, -220], canyon: [205, 0], snow: [0, 220], coast: [265, 190] }[plan.theme as 'alpine' | 'conifer' | 'canyon' | 'snow' | 'coast'];
  let best: Fit = { center, cost: Infinity };
  for (const [dx, dz] of positions) {
    const location: [number, number] = [center[0] + dx, center[1] + dz];
    if (Math.abs(dx) > slackX || Math.abs(dz) > slackZ) continue;
    let cost = 0, weight = 0;
    const visited = new Set<number>();
    let highRoad = 0;
    let lowRoad = 0;
    for (const point of samples) {
      const p = point.position, x = p.x - location[0], z = p.z - location[1];
      const bridge = kinds[point.piece] === 'bridge' || kinds[point.piece] === 'raisedSpan';
      const native = plan.heightAt(x,z);
      const tunnel = isTunnel(kinds[point.piece]);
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
      cost += cut * (bridge || tunnel ? .09 : .26) + Math.abs(grade - point.forward.y) * 38;
      if (tunnel) cost += Math.max(-35, 18 - native * .6);
      if (point.piece === 0) cost += Math.max(0, native - plan.amplitude * .15) * 1.2;
      if (native > plan.amplitude * .37) highRoad++;
      if (native < plan.amplitude * .15) lowRoad++;
      if (Math.max(Math.abs(x), Math.abs(z)) < BOARD_SIZE * .32) {
        const col = Math.round(x / (BOARD_SIZE * .12));
        const row = Math.round(z / (BOARD_SIZE * .12));
        visited.add(col + 16 * row);
      }
      cost += ocean ? 245 : throughWater ? (bridge ? -32 : 126) : bridge && riverDistance < 66 ? -9 : 0;
      if (besideCoast) cost -= 16;
      // Avoid trading a sensible route for a marginal placement at the very edge of the board.
      cost += Math.max(0, Math.max(Math.abs(x), Math.abs(z)) - BOARD_SIZE * .43) * .047;
      weight++;
    }
    cost = (cost - Math.min(highRoad, lowRoad) * 11) / Math.max(1, weight)
      + (anchor ? Math.hypot(dx - anchor[0], dz - anchor[1]) * .026 : Math.hypot(dx, dz) * .003) - visited.size * .53;
    if (cost < best.cost) best = { center: location, cost };
  }
  return best;
}
