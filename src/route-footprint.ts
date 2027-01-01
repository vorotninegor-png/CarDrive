import type { RouteOptions } from './route-options';
import { CORNER_CUT } from './stock';

export type RoutePoint = [number, number];

const key = (x: number, z: number) => x + 64 * z;
const wrap = (value: number, length: number) => (value + length) % length;

function simplify(loop: RoutePoint[]) {
  return loop.filter(([x, z], i) => {
    const a = loop[wrap(i - 1, loop.length)], b = loop[wrap(i + 1, loop.length)];
    return !(a[0] === x && b[0] === x || a[1] === z && b[1] === z);
  });
}

/** Grow a single cycle by attaching free lattice cells while reserving the rest of the grid. */
export function sectionFootprint(count: number, lanes: number, level: number, options: RouteOptions,
  attempt: number, random: () => number): RoutePoint[] {
  const technical = options.styles.includes('technical') || options.styles.includes('mountain');
  const speed = options.styles.length === 1 && options.styles[0] === 'speed';
  const aspect = Math.floor(random() * 3);
  const width = 3 + (aspect === 1 ? 2 : 0) + Math.min(3, Math.floor(count / 600));
  const height = 3 + (aspect === 2 ? 2 : 0) + Math.min(3, Math.floor(count / 700));
  const loop: RoutePoint[] = [];
  for (let x = 0; x < width; x++) loop.push([x, 0]);
  for (let z = 0; z < height; z++) loop.push([width, z]);
  for (let x = width; x > 0; x--) loop.push([x, height]);
  for (let z = height; z > 0; z--) loop.push([0, z]);
  const used = new Set(loop.map(([x, z]) => key(x, z)));
  const winding = options.winding / 100;
  const budget = Math.max(1, Math.round(count / 19 * (.42 + .58 * winding)));
  const wanted = Math.min(budget, Math.round(2 + count ** .52 / 6
    + options.winding * (speed ? .045 : .095) + level * (technical ? .56 : .25)));
  const center = ([x, z]: RoutePoint) => Math.abs(x - width * .5) / width + Math.abs(z - height * .5) / height;
  let inward = 0;
  for (let i = 0; i < wanted; i++) {
    let best: { score: number; index: number; a: RoutePoint; b: RoutePoint; inside: boolean } | undefined;
    for (const [index, [x, z]] of loop.entries()) {
      const [nextX, nextZ] = loop[(index + 1) % loop.length];
      for (const side of [-1, 1]) {
        const dx = side * (nextZ - z), dz = side * (x - nextX);
        const a: RoutePoint = [x + dx, z + dz], b: RoutePoint = [nextX + dx, nextZ + dz];
        if ([a, b].some(([u, v]) => u < -1 || v < -1 || u > width + 1 || v > height + 1 || used.has(key(u, v)))) continue;
        const inside = center(a) + center(b) < center([x, z]) + center([nextX, nextZ]);
        const needCenter = inward < 2 || options.density >= 50 && i % 3 !== 2;
        const score = (inside === needCenter ? .75 : 0) + (inside ? (1 - center(a)) * .38 : 0) + random();
        if (!best || score > best.score) best = { score, index, a, b, inside };
      }
    }
    if (!best) break;
    used.add(key(...best.a));
    used.add(key(...best.b));
    loop.splice(best.index + 1, 0, best.a, best.b);
    if (best.inside) inward++;
  }
  const corners = simplify(loop);
  const desired = Math.max(45, count * (2.9 - options.density * .013) / loop.length);
  const cell = Math.min(135, Math.max(46 + lanes * 2, Math.round(desired)))
    + Math.round((100 - options.density) * .28) + Math.min(40, attempt * 4);
  // Independent socket spacings retain fixed stock corners and remove mirrored lengths.
  const narrowAxis = technical && level >= 5 && options.winding >= 40 && random() < .65 ? Math.floor(random() * 2) : -1;
  const axis = (limit: number, dimension: number) => {
    const coordinates = [0];
    const pinch = Math.floor(random() * limit);
    for (let i = -1; i <= limit; i++) {
      const span = dimension === narrowAxis && i === pinch ? 2 * CORNER_CUT : 4 + 8 * Math.round((cell * (.86 + random() * .32) - 4) / 8);
      coordinates.push(coordinates.at(-1)! + span);
    }
    return coordinates;
  };
  const xs = axis(width, 0), zs = axis(height, 1);
  const points: RoutePoint[] = corners.map(([x, z]) => [xs[x + 1], zs[z + 1]]);
  const starts = points.map(([x, z], index) => {
    const [nextX, nextZ] = points[(index + 1) % points.length];
    return { index, length: Math.abs(nextX - x) + Math.abs(nextZ - z) };
  }).filter(edge => edge.length >= 2 * CORNER_CUT + (lanes > 1 ? 72 : 16))
    .sort((a, b) => b.length - a.length);
  const start = starts[Math.floor(random() * Math.min(3, starts.length))]?.index ?? 0;
  return [...points.slice(start), ...points.slice(0, start)];
}
