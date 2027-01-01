import { Vector3 } from 'three';
import type { Network } from './network';
import { DECK_DEPTH, ROAD_HALF_WIDTH } from './supports';
import { grounded } from './terrain-field';
import type { Kind } from './track';

export function roadbedSections(network: Network, kinds: readonly Kind[], surfaceAt: (x: number, z: number) => number) {
  const sections: { index: number; left: Vector3; right: Vector3; leftBase: Vector3; rightBase: Vector3 }[][] = [];
  let section: typeof sections[number] = [];
  let previous = -Infinity;
  for (const [index, point] of network.base.points.entries()) {
    const first = network.courses[0].points[index];
    const last = network.courses[network.count - 1].points[index];
    const dryRoad = !point.gap && point.up.y > .83 && grounded.has(kinds[point.piece]);
    const height = point.position.y - surfaceAt(point.position.x, point.position.z);
    const onGround = dryRoad && height <= 1.65;
    if (!onGround) {
      if (section.length > 1) sections.push(section);
      section = [];
      previous = -Infinity;
      continue;
    }
    const next = network.base.points[index + 1];
    if (point.s - previous < 1.9 && next && grounded.has(kinds[next.piece]) && !next.gap) continue;
    previous = point.s;
    const edge = (rail: typeof first, sign: number) => rail.position.clone()
      .addScaledVector(rail.right, sign * (ROAD_HALF_WIDTH + .08))
      .addScaledVector(rail.up, -DECK_DEPTH + .014);
    const left = edge(first, -1), right = edge(last, 1);
    const toe = (top: Vector3, sign: number) => {
      const foot = top.clone().addScaledVector(point.right, sign * Math.min(1.7, .45 + height * .8));
      foot.y = Math.min(top.y, surfaceAt(foot.x, foot.z) - .08);
      return foot;
    };
    section.push({ index, left, right, leftBase: toe(left, -1), rightBase: toe(right, 1) });
  }
  if (section.length > 1) sections.push(section);
  return sections;
}
