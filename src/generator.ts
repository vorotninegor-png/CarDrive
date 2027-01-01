import { sectionFootprint } from './route-footprint';
import { parseRouteOptions, type RouteOptions, type RouteStyle } from './route-options';
import { placeInLandscape } from './landscape-route';
import { planWorld, type WorldPlan } from './world-plan';
import { isElevationModule } from './track-shapes';
import { randomWorld, type WorldSettings } from './world-layout';
import { catalogRoute, routeTurns } from './catalog-route';
import { diagonalRoute } from './diagonal-route';
import { firstUnsafeBoost, safeBoost } from './boost-safety';
import { BOARD_SIZE, boardBounds, centerBoard, fitsBoard } from './board';
import { isDriveable } from './dynamics';
import { compileLayout, type Network } from './network';
import { CORNER_CUT, SOCKET_UNIT, splitStockTurn, stockPiece, straightUnits, turnKinds } from './stock';
import { compile, CLOSURE_BUDGET, kinds, MAX_PIECES, MIN_PIECES, generatorPalette, palette, type Kind, type Layout, type Piece } from './track';

export const profiles = { auto: 'Авто по окружению', circuit: 'Гоночное кольцо', stunt: 'Конструктор с трюками' } as const;
export type TrackProfile = keyof typeof profiles;

export type Generated = { layout: Layout; network: Network };
type Point = [number, number];
type Slot = { size: number } | { piece: Piece };
type Crossing = { edge: number; offset: number; elevated: boolean; exact?: true };

const COMPACT_SIDE = 400;
const MAX_SIDE = Math.floor((BOARD_SIZE - 40) / 2);
const routeSide = (count: number, legacy: boolean) => legacy ? COMPACT_SIDE
  : Math.min(MAX_SIDE, Math.max(COMPACT_SIDE, Math.round(count * .28)));
const CUTS = CORNER_CUT * 2;
const grades: Partial<Record<Kind, number>> = {
  bridge: 2, tunnel: 2, boost: 3, wave: 3, chicane: 4, vertical: 4, jump: 5,
  spiral: 5, loop: 6, asyncLoop: 7, doubleLoop: 8, barrel: 8, taperLoop: 9, mergeTaper: 10, wovenLoop: 9, swapJump: 8,
};

export function trackSeed(value: string) {
  let hash = 2166136261;
  for (const byte of new TextEncoder().encode(value.trim())) hash = Math.imul(hash ^ byte, 16777619);
  return hash >>> 0;
}

function makeRandom(seed: number) {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function footprint(count: number, level: number, quantum: number, entrance: number, attempt: number, random: () => number, side: number) {
  const edge = (size: number) => CUTS + Math.max(0, Math.min(
    Math.floor((side - CUTS) / quantum), Math.round((size - CUTS) / quantum),
  )) * quantum;
  if (count <= 18 || attempt % 6 === 5) {
    const a = edge(CUTS + entrance + (entrance ? 0 : quantum * (attempt % 3 + 1)));
    const b = edge(CUTS + (attempt % 8 + 1) * quantum);
    return { points: [[0, 0], [0, a], [b, a], [b, 0]] as Point[], crossing: -1 };
  }
  if (count >= 75 && count < 500 && level >= 5 && attempt % 6 === 0 && quantum === 1 && entrance < 140) {
    const w = 184 + Math.floor(random() * 12);
    const h = 173 + Math.floor(random() * 13);
    const knee = 56 + Math.floor(random() * 13);
    const points: Point[] = [[w, 0], [w, h], [119, h], [119, knee], [74, knee], [74, h], [0, h],
      [0, -h], [-77, -h], [-77, -knee], [-124, -knee], [-124, -h], [-w, -h], [-w, 0]];
    return { points, crossing: points.length - 1 };
  }
  if (count < 360 && level >= 3 && attempt % 4 === 0 && quantum === 1 && entrance < 140) {
    const w = Math.min(196, 68 + Math.floor(count / 2));
    const h = Math.min(190, Math.max(94, 56 + entrance));
    return { points: [[w, 0], [w, h], [0, h], [0, -h], [-w, -h], [-w, 0]] as Point[], crossing: 5 };
  }
  const rowCapacity = 12;
  const rows = Math.min(rowCapacity, 2 * Math.max(1, Math.ceil((count * (level > 5 ? 2.9 : 3.7)) / (680 - level * 15))) + 2 * Math.floor(attempt / 7));
  const width = edge(Math.min(side, Math.max(90 + entrance, 92 + count / rows * (5.5 + attempt * .22))));
  const left = Math.max(1, 1 + Math.round((CUTS / 2) / quantum)) * quantum;
  const span = Math.max(CUTS + quantum, edge((side - quantum) / Math.max(1, rows - 1)));
  const points: Point[] = [[0, 0], [width, 0]];
  let x = width;
  for (let i = 1; i < rows; i++) {
    const y = i * span;
    points.push([x, y]);
    const setback = quantum * Math.floor(random() * Math.min(8, Math.max(1, (width - left - CUTS) / (4 * quantum))));
    x = i === rows - 1 ? 0 : i % 2 ? left + setback : width - setback;
    points.push([x, y]);
  }
  if ((rows - 1) * span > side) return null;
  return { points, crossing: -1 };
}

function wovenFootprint(count: number, level: number, random: () => number, addHairpin: boolean, side: number, staggered = false) {
  const rows = Math.min(staggered && count < 800 ? 8 : 12, 6 + 2 * Math.floor(count / 120) + (level >= 8 && count >= 130 ? 2 : 0) + (count >= 200 ? 2 : 0));
  const center = Math.floor(side / 2) - 16 + Math.floor(random() * 32);
  const bands = rows - 1;
  const spans = Math.floor((side - 4 - bands * 4) / 8);
  const heights = [0];
  for (let i = 1; i < rows; i++) heights.push(i * 4 + 8 * Math.round(i * spans / bands));
  if (staggered) {
    // Give the diagonal connections room without moving the underpass sockets off their grid.
    for (let i = 1; i < rows - 1; i++) {
      const offset = 8 * (Math.floor(random() * 5) - 2);
      const min = heights[i - 1] + CUTS + 8;
      const max = heights[i + 1] - CUTS - 8;
      if (heights[i] + offset >= min && heights[i] + offset <= max) heights[i] += offset;
    }
  }
  const height = heights.at(-1)!;
  const widths = Array.from({ length: rows - 1 }, (_, i) => {
    const margin = Math.floor(random() * (staggered ? 82 : 44));
    const outer = i % 2 ? 8 + margin : side - 8 - margin;
    const sign = i % 2 ? -1 : 1;
    return center + sign * (3 + 8 * Math.round((Math.abs(outer - center) - 3) / 8));
  });
  if (addHairpin) heights[2] = heights[1] + CUTS;
  const points: Point[] = [[center, 0], [widths[0], 0]];
  const crossings: Crossing[] = [];
  for (let row = 1; row < rows; row++) {
    const y = heights[row];
    const from = widths[row - 1];
    const to = row === rows - 1 ? center : widths[row];
    points.push([from, y], [to, y]);
    if (row < rows - 1) crossings.push({ edge: points.length - 2, offset: Math.abs(from - center), elevated: true });
  }
  for (let row = rows - 2; row >= 1; row--) {
    crossings.push({ edge: points.length - 1, offset: height - heights[row], elevated: false });
  }
  return { points, crossing: -1, crossings };
}

function crossedFootprint(random: () => number, side: number) {
  const width = () => Math.floor(side * (.39 + random() * .10));
  const height = () => Math.floor(side * (.40 + random() * .09));
  const right = width(), left = width(), north = height(), south = height();
  const notch = (edge: number, depth: number) => {
    const near = Math.round(edge * (.28 + random() * .10));
    return [near, near + CUTS + 12 + Math.floor(random() * 15), Math.round(depth * (.34 + random() * .36))];
  };
  const [rn, rf, rd] = notch(right, north);
  const [ln, lf, ld] = notch(left, south);
  const points: Point[] = [[right, 0], [right, north], [rf, north], [rf, rd], [rn, rd], [rn, north], [0, north],
    [0, -south], [-ln, -south], [-ln, -ld], [-lf, -ld], [-lf, -south], [-left, -south], [-left, 0]];
  const crossings: Crossing[] = [{ edge: 6, offset: north, elevated: false },
    { edge: points.length - 1, offset: left, elevated: true }];
  return { points, crossing: -1, crossings };
}

// Integer socket coordinates in three different families. The start is later placed
// on a 45° section, so these crossing axes are diagonal relative to the board.
const infieldShapes: Point[][] = [
  [[210, 0], [210, 180], [125, 180], [125, 70], [57, 70], [57, 180], [0, 180],
    [0, -205], [-88, -205], [-88, -90], [-160, -90], [-160, -205], [-217, -205], [-217, 0]],
  [[220, 0], [220, 168], [-87, 168], [-87, -170], [124, -170], [124, 72], [-215, 72], [-215, 0]],
  [[225, 20], [225, 195], [-68, 195], [-68, -190], [132, -190], [132, -42], [-214, -42], [-214, 20]],
];

const crossingShapes: Point[][] = [...infieldShapes,
  [[-218, -142], [-218, 154], [113, 154], [113, -115], [-105, -115], [-105, 42], [229, 42], [229, -142]],
  [[-218, -133], [-218, 172], [207, 172], [207, -180], [-105, -180], [-105, 73], [123, 73], [123, -133]],
  [[-222, -50], [-222, 165], [141, 165], [141, -193], [-100, -193], [-100, 80],
    [235, 80], [235, -119], [49, -119], [49, -50]],
  [[-218, -143], [-218, 182], [-38, 182], [-38, -71], [236, -71], [236, 119], [87, 119], [87, -143]],
];

function shapeDetours(points: Point[], target: number, random: () => number) {
  const xs = points.map(point => point[0]), zs = points.map(point => point[1]);
  const boundary = [Math.min(...xs) - 12, Math.max(...xs) + 12, Math.min(...zs) - 12, Math.max(...zs) + 12];
  const margin = 33;
  for (let pass = 0; points.length < target && pass < 26; pass++) {
    let best: { edge: number; detour: Point[]; score: number } | undefined;
    const edges = points.map((from, i) => {
      const to = points[(i + 1) % points.length];
      return { from, to, length: Math.abs(to[0] - from[0]) + Math.abs(to[1] - from[1]) };
    });
    for (const [edge, { from, to, length }] of edges.entries()) {
      if (length < 152) continue;
      const dx = (to[0] - from[0]) / length, dz = (to[1] - from[1]) / length;
      for (let trial = 0; trial < 10; trial++) {
        const width = 51 + Math.floor(random() * Math.min(81, length - 146));
        const space = length - width - 96;
        if (space < 0) continue;
        const start = 48 + Math.floor(random() * (space + 1));
        const depth = (trial % 2 ? 1 : -1) * (43 + Math.floor(random() * Math.min(90, width * .76)));
        const a: Point = [from[0] + dx * start, from[1] + dz * start];
        const d: Point = [a[0] + dx * width, a[1] + dz * width];
        const b: Point = [a[0] + dz * depth, a[1] - dx * depth];
        const c: Point = [d[0] + dz * depth, d[1] - dx * depth];
        const minX = Math.min(a[0], c[0]), maxX = Math.max(a[0], c[0]);
        const minZ = Math.min(a[1], c[1]), maxZ = Math.max(a[1], c[1]);
        if (minX < boundary[0] || maxX > boundary[1] || minZ < boundary[2] || maxZ > boundary[3]) continue;
        if (edges.some((other, i) => i !== edge
          && Math.min(other.from[0], other.to[0]) <= maxX + margin && Math.max(other.from[0], other.to[0]) >= minX - margin
          && Math.min(other.from[1], other.to[1]) <= maxZ + margin && Math.max(other.from[1], other.to[1]) >= minZ - margin)) continue;
        const score = random() + Math.abs(depth) / 245 + width / 270;
        if (!best || score > best.score) best = { edge, detour: [a, b, c, d], score };
      }
    }
    if (!best) break;
    points.splice(best.edge + 1, 0, ...best.detour);
  }
  return points;
}

function diagonalFootprint(family: number, side: number, random: () => number, expanded = false, turns = 0) {
  const original = (expanded ? crossingShapes : infieldShapes)[family];
  const template = expanded && random() < .5 ? [...original].reverse() : original;
  // Vary the sockets independently along the two axes while keeping each leg straight.
  const coordinate = (axis: 0 | 1) => {
    const sockets = new Map([...new Set(template.map(point => point[axis]))]
      .map(value => [value, Math.round(value * (side / 440) + 14 * (random() - .5))]));
    return (value: number) => sockets.get(value)!;
  };
  const x = coordinate(0), z = coordinate(1);
  const points = shapeDetours(template.map(point => [x(point[0]), z(point[1])]), turns, random);
  const legs = points.map(([a, b], edge) => {
    const [c, d] = points[(edge + 1) % points.length];
    return { edge, x: a, z: b, dx: c - a, dz: d - b };
  });
  const intersections = legs.filter(leg => leg.dx).flatMap(across => legs.filter(leg => leg.dz).flatMap(along => {
    const dx = (along.x - across.x) / across.dx;
    const dz = (across.z - along.z) / along.dz;
    return dx > 0 && dx < 1 && dz > 0 && dz < 1
      ? [[{ edge: across.edge, offset: Math.abs(along.x - across.x) },
        { edge: along.edge, offset: Math.abs(across.z - along.z) }] as const] : [];
  }));
  const spacing = (index: number, crossings: Crossing[]) => {
    const leg = legs[index];
    const edgeLength = Math.abs(leg.dx || leg.dz);
    let end = CORNER_CUT;
    for (const crossing of crossings.filter(hit => hit.edge === index).sort((a, b) => a.offset - b.offset)) {
      const half = (crossing.elevated ? straightUnits.bridge! : 2 * straightUnits.straight!) / 2;
      if (crossing.offset - half < end) return false;
      end = crossing.offset + half;
    }
    return end <= edgeLength - CORNER_CUT;
  };
  const first = Math.floor(random() * 2 ** intersections.length);
  const layouts = 2 ** intersections.length;
  for (let alternative = 0; alternative < layouts; alternative++) {
    const mask = (first + alternative) % layouts;
    const crossings = intersections.flatMap(([a, b], index): Crossing[] => {
      const elevated = Boolean(mask & 2 ** index);
      return [{ ...a, elevated, exact: true }, { ...b, elevated: !elevated, exact: true }];
    });
    if (legs.every(leg => spacing(leg.edge, crossings))) return { points, crossing: -1, crossings };
  }
}

function diagonalLinks(plan: Slot[], lanes: number, level: number, random: () => number, diagonalStart = false, run?: 'long' | 'straight'): Slot[] | undefined {
  const kind = level >= 7 && random() < .65 ? 'bank45' : 'flat45';
  const sign = random() < .5 ? 1 : -1;
  const diagonal = run ?? (random() < .45 ? 'long' : 'straight');
  const spanParts: Kind[] = diagonalStart ? ['long', 'straight'] : [diagonal];
  const bend = (direction: number) => [
    stockPiece(kind, direction), ...spanParts.map(part => stockPiece(part)), stockPiece(kind, -direction),
    stockPiece(kind, -direction), ...spanParts.map(part => stockPiece(part)), stockPiece(kind, direction),
  ];
  // Opposite headings cancel the equal socket advance, including its fractional part.
  const advance = compile(bend(sign), false, lanes).points.at(-1)!.position.z;
  const span = Math.round(advance / SOCKET_UNIT);
  let heading = 0;
  const slots: { index: number; heading: number; size: number }[] = [];
  for (const [index, slot] of plan.entries()) {
    if ('size' in slot) {
      if (slot.size >= span) slots.push({ index, heading, size: slot.size });
    } else if (['turn', 'bank', 'hairpin', 'flat45', 'bank45'].includes(slot.piece.kind)) {
      heading = (heading + slot.piece.angle + 360) % 360;
    }
  }
  const pairs = slots.flatMap(a => slots.filter(b => b.index > a.index && (a.heading + 180) % 360 === b.heading)
    .map(b => ({ a, b, score: random() })));
  const pair = pairs.sort((a, b) => a.score - b.score)[0];
  if (!pair) return;
  const change = (slot: typeof pair.a, direction: number, start = false): Slot[] => {
    const before = Math.floor((slot.size - span) * (.15 + random() * .7));
    const pieces = bend(direction);
    if (start) {
      pieces[1] = stockPiece(lanes > 1 ? 'shuffle' : 'long');
      pieces[2] = stockPiece('start');
    }
    return [{ size: before }, ...pieces.map(piece => ({ piece })), { size: slot.size - span - before }];
  };
  return plan.flatMap((slot, index) => index === pair.a.index ? change(pair.a, sign, diagonalStart)
    : index === pair.b.index ? change(pair.b, random() < .5 ? 1 : -1) : [slot]);
}

function gcd(a: number, b: number): number { return b ? gcd(b, a % b) : a; }

function rectangle(count: number, entrance: number, parts: Kind[], hairpins: boolean) {
  const budget = count - (hairpins ? 2 : 4);
  if (budget < 0 || budget > (COMPACT_SIDE - CUTS) * 4) return null;
  const max = COMPACT_SIDE - CUTS;
  const reachable: number[][] = [[0]];
  const sizes = [...new Set(parts.map(kind => straightUnits[kind]!))];
  for (let span = 1; span <= max; span++) {
    const options = new Uint8Array(Math.min(span, budget) + 1);
    for (const size of sizes) if (size <= span) {
      for (const previous of reachable[span - size]) if (previous < budget) options[previous + 1] = 1;
    }
    reachable.push(Array.from(options.keys()).filter(n => options[n]));
  }
  // Opposite edges have the same socket span, even when filled with different mixes.
  const side = new Map<number, number>();
  if (hairpins) side.set(0, 0);
  else for (let span = 1; span <= max; span++) {
    for (const a of reachable[span]) for (const b of reachable[span]) {
      if (a + b <= budget && !side.has(a + b)) side.set(a + b, span);
    }
  }
  for (let span = Math.max(entrance, 1); span <= max; span++) {
    for (const a of reachable[span - entrance]) for (const b of reachable[span]) {
      const width = side.get(budget - a - b);
      if (width !== undefined) return { points: [[0, 0], [0, span + CUTS],
        [width + CUTS, span + CUTS], [width + CUTS, 0]] as Point[], crossing: -1 };
    }
  }
  return null;
}

function connect(points: Point[], bridge: number, entry: Piece[], turn: () => Kind, allowHairpin: boolean,
  features: ReadonlyMap<number, Kind>, underpass: Piece[], crossings: Crossing[]): Slot[] | null {
  const slots: Slot[] = [];
  for (const [i, a] of points.entries()) {
    const b = points[(i + 1) % points.length], c = points[(i + 2) % points.length];
    const x = b[0] - a[0], z = b[1] - a[1];
    const direction = Math.sign(z * (c[0] - b[0]) - x * (c[1] - b[1]));
    if (!direction) return null;
    const edgeLength = Math.abs(x) + Math.abs(z);
    let size = edgeLength - CUTS;
    if (i === 0) {
      for (const piece of entry) {
        slots.push({ piece });
        size -= straightUnits[piece.kind]!;
      }
    }
    const feature = features.get(i);
    if (feature && size >= straightUnits[feature]!) {
      slots.push({ piece: stockPiece(feature) });
      size -= straightUnits[feature]!;
    }
    if (bridge >= 0 && i === (bridge === 13 ? 6 : 2)) {
      const reserved = underpass.reduce((sum, piece) => sum + straightUnits[piece.kind]!, 0);
      const approach = (size - reserved) / 2;
      if (!reserved || !Number.isInteger(approach) || approach < 0) return null;
      slots.push({ size: approach }, ...underpass.map(piece => ({ piece })));
      size = approach;
    }
    if (i === bridge) {
      const bridgeSize = straightUnits.bridge!;
      const approach = (size - bridgeSize) / 2;
      if (!Number.isInteger(approach) || approach < 0) return null;
      slots.push({ size: approach }, { piece: stockPiece('bridge') });
      size = approach;
    }
    const reserved = crossings.filter(crossing => crossing.edge === i).sort((a, b) => a.offset - b.offset);
    let consumed = edgeLength - CORNER_CUT - size;
    for (const crossing of reserved) {
      const pieces = crossing.elevated ? [stockPiece('bridge')] : underpass;
      const span = pieces.reduce((sum, piece) => sum + straightUnits[piece.kind]!, 0);
      const space = crossing.offset - span / 2 - consumed;
      const approach = crossing.elevated || crossing.exact ? space : 8 * Math.round(space / 8);
      if (!span || approach < 0 || !Number.isInteger(approach)) return null;
      slots.push({ size: approach }, ...pieces.map(piece => ({ piece })));
      consumed += approach + span;
      size -= approach + span;
    }
    if (size < 0) return null;
    slots.push({ size }, { piece: stockPiece(turn(), direction) });
  }
  if (allowHairpin) {
    for (let i = slots.length - 2; i >= 1; i--) {
      const before = slots[i - 1], span = slots[i], after = slots[i + 1];
      if ('piece' in before && 'size' in span && span.size === 0 && 'piece' in after
        && Math.abs(before.piece.angle) === 90 && before.piece.angle === after.piece.angle
        && before.piece.kind !== 'spiral' && after.piece.kind !== 'spiral') {
        slots.splice(i - 1, 3, { piece: stockPiece('hairpin', Math.sign(before.piece.angle)) });
      }
    }
  }
  return slots;
}

function fill(slots: Slot[], count: number, parts: Kind[], level: number, random: () => number, allowance = 0) {
  const segments = slots.filter((slot): slot is { size: number } => 'size' in slot);
  let remaining = count - (slots.length - segments.length);
  if (remaining < 0) return null;

  const budget = remaining + allowance;
  const sizes = [...new Set(parts.map(kind => straightUnits[kind]!))];
  const max = Math.max(0, ...segments.map(slot => slot.size));
  const options: number[][] = [[0]];
  const marks: Uint8Array[] = [Uint8Array.of(1)];
  for (let size = 1; size <= max; size++) {
    const set = new Uint8Array(size + 1);
    for (const unit of sizes) if (unit <= size) {
      for (const n of options[size - unit]) set[n + 1] = 1;
    }
    marks.push(set);
    options.push(Array.from(set.keys()).filter(n => set[n]));
  }
  const suffix: Uint8Array[] = Array(segments.length + 1);
  suffix[segments.length] = new Uint8Array(budget + 1);
  suffix[segments.length][0] = 1;
  for (let i = segments.length - 1; i >= 0; i--) {
    const row = new Uint8Array(budget + 1);
    for (const n of options[segments[i].size]) {
      for (let rest = 0; rest + n <= budget; rest++) if (suffix[i + 1][rest]) row[n + rest] = 1;
    }
    suffix[i] = row;
  }
  while (remaining <= budget && !suffix[0][remaining]) remaining++;
  if (remaining > budget) return null;

  const unitPool = sizes.map(size => ({ size, kinds: parts.filter(k => straightUnits[k] === size) }));
  const result: Piece[] = [];
  const use = new Map<Kind, number>();
  let segment = 0;
  let totalSize = segments.reduce((sum, item) => sum + item.size, 0);
  for (const slot of slots) {
    if ('piece' in slot) { result.push(slot.piece); continue; }
    let size = slot.size;
    const valid = options[size].filter(n => suffix[segment + 1][remaining - n]);

    const share = totalSize ? remaining * size / totalSize : 0;
    let needed = valid.reduce((a, b) => Math.abs(a - share) <= Math.abs(b - share) ? a : b);
    remaining -= needed;
    totalSize -= size;
    segment++;
    while (needed) {
      const available = unitPool.filter(item => marks[size - item.size]?.[needed - 1]);
      const { size: unit, kinds: alternatives } = available[Math.floor(random() * available.length)];
      const basic = alternatives.find(k => !grades[k]);
      const special = alternatives.filter(k => grades[k] && (use.get(k) ?? 0) < (1 + Math.floor(count / 160)));
      const chosen = special.length && (!basic || random() < level / 14)
        ? special[Math.floor(random() * special.length)] : basic ?? alternatives[0];
      result.push(stockPiece(chosen, random() < .5 ? 1 : -1));
      use.set(chosen, (use.get(chosen) ?? 0) + 1);
      size -= unit;
      needed--;
    }
  }
  return result;
}

function decorate(plan: Slot[], choices: Kind[], level: number, random: () => number) {
  const features: Kind[] = ['chicane', 'bridge', 'spiral', 'asyncLoop'];
  const feasible = features.filter(kind => choices.includes(kind));
  if (!feasible.length) return plan;
  let index = Math.floor(random() * feasible.length), used = 0;
  return plan.flatMap(slot => {
    if (!('size' in slot) || slot.size < 54 || used >= 5 + level * 2) return [slot];
    for (let n = 0; n < feasible.length; n++) {
      const kind = feasible[index++ % feasible.length];
      const span = straightUnits[kind]!;
      if (slot.size >= span + 6) {
        used++;
        const approach = Math.floor((slot.size - span) / 2);
        return [{ size: approach }, { piece: stockPiece(kind, used % 2 ? 1 : -1) }, { size: slot.size - approach - span }];
      }
    }
    return [slot];
  });
}

function reserve(plan: Slot[], required: ReadonlySet<Kind>, attempt: number, lanes: number) {
  const slots = plan.slice();
  for (const kind of turnKinds) {
    if (!required.has(kind) || slots.some(slot => 'piece' in slot && slot.piece.kind === kind)) continue;
    const replacements = slots.map((slot, i) => ({ slot, i })).filter(({ slot }) => 'piece' in slot
      && (slot.piece.kind === 'turn' || slot.piece.kind === 'bank')
      && (!required.has(slot.piece.kind) || slots.filter(other => 'piece' in other && other.piece.kind === slot.piece.kind).length > 1));
    if (!replacements.length) return null;
    const { i, slot } = replacements[attempt % replacements.length];
    if ('piece' in slot) slots[i] = { piece: stockPiece(kind, Math.sign(slot.piece.angle)) };
  }
  const missing = [...required].flatMap(kind => {
    const target = kind === 'swapJump' && lanes > 1 ? 2 : kind === 'wovenLoop' ? lanes : 1;
    const available = slots.filter(slot => 'piece' in slot && slot.piece.kind === kind).length;
    return Array<Kind>(Math.max(0, target - available)).fill(kind);
  })
    .sort((a, b) => (straightUnits[b] ?? 0) - (straightUnits[a] ?? 0));
  for (const [n, kind] of missing.entries()) {
    const span = straightUnits[kind];
    if (!span || kind === 'start' || kind === 'shuffle') return null;
    const gaps = slots.map((slot, i) => ('size' in slot ? { i, size: slot.size } : { i, size: -1 }))
      .filter(gap => gap.size >= span).sort((a, b) => a.size - b.size);
    if (!gaps.length) return null;
    const gap = gaps[(attempt + n) % Math.min(6, gaps.length)];
    const start = Math.floor((gap.size - span) / 2);
    slots.splice(gap.i, 1, { size: start }, { piece: stockPiece(kind, n % 2 ? -1 : 1) }, { size: gap.size - start - span });
  }
  return slots;
}

function placeBoosts(layout: Layout, network: Network, magnet: number) {
  const pieces = layout.pieces;
  let changed = false;
  const open = pieces.map((piece, index) => piece.kind === 'straight' ? index : -1).filter(index => index >= 0);
  for (const [index, piece] of pieces.entries()) {
    if (piece.kind !== 'boost' || safeBoost(network, index, magnet)) continue;
    const replacement = open.findIndex(position => safeBoost(network, position, magnet));
    changed = true;
    pieces[index] = stockPiece('straight');
    if (replacement >= 0) pieces[open.splice(replacement, 1)[0]] = piece;
  }
  return changed ? compileLayout(layout) : network;
}

class RouteExhausted extends Error {}

export function infieldShare(network: Network) {
  const points = network.base.points;
  if (!network.base.length) return 0;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const { position: { x, z } } of points) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
  }
  const centerX = (minX + maxX) / 2, centerZ = (minZ + maxZ) / 2;
  const halfX = (maxX - minX) * .25, halfZ = (maxZ - minZ) * .25;
  let inner = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    if (Math.abs((a.position.x + b.position.x) / 2 - centerX) < halfX
      && Math.abs((a.position.z + b.position.z) / 2 - centerZ) < halfZ) inner += b.s - a.s;
  }
  return inner / network.base.length;
}

function* planExact(count: number, level: number, lanes: number, magnet: number, seed: number,
  selection: readonly Kind[], legacyShuffle: boolean, attempts: number, world?: WorldSettings, profile: TrackProfile = 'auto', landscape?: WorldPlan, route?: RouteOptions): Generator<number, Generated> {
  const required = new Set(selection);
  if (required.has('shuffle') && lanes === 1) throw new Error('Для детали «Перемешивание» нужны две дорожки или больше.');
  if (required.size > count) throw new Error('Увеличьте число элементов, чтобы поместились все выбранные детали.');
  const potential = (legacyShuffle ? palette : generatorPalette).filter(kind => straightUnits[kind] && kind !== 'start' && kind !== 'shuffle'
    && ((grades[kind] ?? 1) <= level || required.has(kind))
    && (route?.stunts !== 0 || required.has(kind) || !stuntParts.includes(kind)));
  // Reject unsafe modules individually, then check the same physics over the assembled lanes.
  const safe = potential.filter(kind => {
    const piece = stockPiece(kind);
    const net = compileLayout({ name: kinds[kind], pieces: [piece], lanes }, true, legacyShuffle);
    return !net.problems.size && net.courses.every(rail => isDriveable(rail.points, magnet, true));
  });
  const unsafe = potential.filter(kind => required.has(kind) && !safe.includes(kind));
  if (unsafe.length) throw new Error('При текущем сцеплении или ширине не подходят детали: ' + unsafe.map(kind => kinds[kind]).join(', ') + '.');
  const mountainRoad = !legacyShuffle && Boolean(landscape?.natural || world?.theme && ['alpine', 'snow', 'canyon', 'forest', 'conifer', 'tropical', 'coast', 'plains'].includes(world.theme));
  const closedCircuit = !legacyShuffle && (profile === 'circuit' || profile === 'auto' && mountainRoad);
  const roadParts = new Set<Kind>(['short', 'straight', 'long', 'bridge', 'tunnel', 'chicane']);
  const choices = safe.filter(kind => (grades[kind] ?? 1) <= level && kind !== 'wovenLoop' && kind !== 'swapJump'
    && (!closedCircuit || roadParts.has(kind) || required.has(kind)));
  const quantum = safe.map(k => straightUnits[k]!).reduce(gcd);
  let reason = '';
  let bestCatalog: Generated | undefined;
  let catalogShare = -1;
  let bestRoute: { route: Generated; cost: number } | undefined;
  let validPlacements = 0;
  function fitToLandscape(layout: Layout, network: Network) {
    if (!landscape) return { layout, network };
    const bounds = route && required.size ? boardBounds(network) : undefined;
    const placement = placeInLandscape(landscape, network, layout.pieces.map(piece => piece.kind),
      bounds ? center => infieldPlacementCost(network, layout.pieces, bounds, center) : undefined);
    layout.board = placement.center;
    const naturallyRaised = layout.pieces.some(piece => piece.kind === 'raisedSpan');
    const cost = placement.cost - infieldShare(network) * 55 - (naturallyRaised && ['alpine', 'snow'].includes(landscape.theme) ? 14 : 0);
    if (!bestRoute || cost < bestRoute.cost) bestRoute = { route: { layout, network }, cost };
    validPlacements++;
    if (validPlacements >= (required.size > 18 ? 1 : count > 1600 ? 2 : 4)) return bestRoute.route;
  }
  const worldRandom = world && randomWorld(world.seed + ':relief-route');
  const highland = route?.elevation !== 0 && world && world.terrain >= 24 && (['alpine', 'snow', 'canyon', 'forest', 'conifer', 'tropical', 'coast', 'plains'].includes(world.theme)
    || world.theme === 'random' && worldRandom!() < .60);
  const expandedSide = routeSide(count, legacyShuffle);
  const expandedAttempts = expandedSide > COMPACT_SIDE && attempts === 30 ? 3 : 0;
  const denseCatalog = Boolean(route && selection.length > 12 && count >= 100 && count < 160);
  const preferInfield = !legacyShuffle && (level >= 3 || Boolean(route && selection.length))
    && count >= (route && selection.length ? 100 : 180) && (attempts === 30 || denseCatalog);
  const diagonalAttempts = preferInfield ? 10 : 0;
  const needsCatalog = !legacyShuffle && selection.some(kind => routeTurns.includes(kind) || isElevationModule(kind));
  const crossingAttempts = preferInfield && !needsCatalog && !required.has('hairpin') ? 12 : 0;
  const infieldAttempts = preferInfield ? needsCatalog ? (denseCatalog && attempts < 30 ? 18 : route && required.size > 12 ? 54 : 32) : crossingAttempts + diagonalAttempts + 6 : 0;
  const preferredAttempts = expandedAttempts + infieldAttempts;
  for (let pass = 0; pass < attempts + preferredAttempts; pass++) {
    const preferred = pass < preferredAttempts;
    const expanded = preferred && pass >= crossingAttempts && pass < crossingAttempts + expandedAttempts;
    const attempt = preferred ? pass : pass - preferredAttempts;
    const sideLimit = expanded ? expandedSide : COMPACT_SIDE;
    const checkInfield = preferred && preferInfield;
    const diagonalStart = checkInfield && attempt < crossingAttempts;
    const useDiagonalLinks = checkInfield && !required.has('hairpin') && (diagonalStart
      || attempt < crossingAttempts + expandedAttempts + diagonalAttempts);
    yield pass + 1;
    const random = makeRandom(seed + attempt * 4099);
    if (needsCatalog) {
      if (!preferred && bestRoute) return bestRoute.route;
      if (!preferred && bestCatalog) {
        if (route) fitToLandscape(bestCatalog.layout, bestCatalog.network);
        return bestCatalog;
      }
      const arrangement = !checkInfield ? 0 : attempt < 28 ? 5 + attempt : attempt < 32 ? 1 + attempt % 4 : 5 + attempt % 25;
      const pieces = catalogRoute(count, lanes, required, random, arrangement, Boolean(route));
      if (!pieces) { if (checkInfield) continue; break; }
      const layout: Layout = { name: 'Трасса ' + count + ' × ' + level, pieces, lanes };
      let network = compileLayout(layout);
      layout.board = centerBoard(network);
      if (network.closed && fitsBoard(network, layout.board)) network = placeBoosts(layout, network, magnet);
      if (network.closed && fitsBoard(network, layout.board) && firstUnsafeBoost(layout, network, magnet) < 0
        && [...required].every(kind => pieces.some(piece => piece.kind === kind))
        && network.courses.every(route => isDriveable(route.points, magnet, true))) {
        const share = infieldShare(network);
        if (!route && (!checkInfield || share >= .18)) {
          const fit = fitToLandscape(layout, network);
          if (fit) return fit;
        }
        const features = route && infieldFeatures(network, pieces, boardBounds(network));
        const quality = share + (features ? features.diagonal * .85 + features.bridgeCenter * .066
          - features.nearest * .16 + Math.min(60, pieces.filter(piece => Math.abs(piece.angle) >= 45).length) * .0025 : 0);
        if (quality > catalogShare) { bestCatalog = { layout, network }; catalogShare = quality; }
        if (route && features && features.nearest < .22 && share >= .19 && features.diagonal >= .08
          && (features.bridgeCenter > .6 || !required.has('bridge'))) {
          fitToLandscape(layout, network);
          return { layout, network };
        }
      }
      reason = network.issue || (!fitsBoard(network, layout.board)
        ? `Компоновка выбранных деталей выходит за пределы площадки ${BOARD_SIZE} × ${BOARD_SIZE} м.`
        : 'С выбранными деталями не найден безопасный маршрут для всех дорожек.');
      continue;
    }
    if (!checkInfield && !legacyShuffle && !required.size && (level >= 5 || count < 60 || highland) && attempt < 4) {
      const randomRoute = seed + attempt * 4099;
      const routes = [diagonalRoute(count, level, lanes, makeRandom(randomRoute))];
      if (level >= 5 && count >= 42 && count <= 200) {
        const technical = diagonalRoute(count, level, lanes, makeRandom(randomRoute), false, true);
        routes.unshift(technical);
      }
      if (level >= 7 && count >= 42 && count <= 200) routes.unshift(diagonalRoute(count, level, lanes, makeRandom(randomRoute), true));
      if ((highland || level >= 6 && seed % 3 !== 0) && count >= 70 && count <= 1100) {
        routes.unshift(diagonalRoute(count, level, lanes, makeRandom(randomRoute), false, count <= 200, true));
      }
      for (const diagonal of routes) {
        if (!diagonal) continue;
        const layout: Layout = { name: 'Трасса ' + count + ' × ' + level, pieces: diagonal, lanes };
        const network = compileLayout(layout);
        layout.board = centerBoard(network);
        if (network.closed && fitsBoard(network, layout.board) && network.courses.every(route => isDriveable(route.points, magnet, true))) {
          const fit = fitToLandscape(layout, network);
          if (fit) return fit;
        }
      }
    }
    const entry: Piece[] = [];
    if (!diagonalStart && !legacyShuffle && lanes > 1) entry.push(stockPiece('shuffle'));
    if (!diagonalStart && (required.has('start') || (count >= 12 ? attempt % 7 < 5 : lanes === 1 && attempt % 3 === 0))) entry.push(stockPiece('start'));
    if (legacyShuffle && lanes > 1) entry.push(stockPiece('shuffle'));
    const entrance = entry.reduce((sum, piece) => sum + straightUnits[piece.kind]!, 0);
    const useRectangle = !checkInfield && attempt >= 12 && attempt % 3 !== 2;
    const woven = !diagonalStart && (count >= 70 || required.has('hairpin') && count >= 32) && (level >= 3 || required.has('bridge'))
      && choices.includes('bridge') && (checkInfield || attempt % 7 < 5) && !useRectangle
      ? wovenFootprint(count, level, random, required.has('hairpin'), sideLimit, useDiagonalLinks) : undefined;
    const crossing = diagonalStart && choices.includes('bridge') ? diagonalFootprint(
      (seed + Math.floor(attempt / 4)) % infieldShapes.length,
      Math.max(590, Math.min(840, Math.ceil(count / 3))), random) : undefined;
    if (diagonalStart && !crossing) continue;
    const crossed = !diagonalStart && useDiagonalLinks && attempt % 3 !== seed % 3 && choices.includes('bridge')
      ? crossedFootprint(random, sideLimit) : undefined;
    const interior = crossing ?? crossed ?? woven;
    let shape = interior ?? (useRectangle ? rectangle(count - entry.length, entrance, choices, required.has('hairpin') && !required.has('turn') && !required.has('bank'))
      : footprint(count, level, quantum, entrance, attempt, random, sideLimit));
    if (!interior && !useRectangle && required.has('hairpin') && attempt % 8 === 7) {
      const side = CUTS + quantum * Math.min(Math.floor((sideLimit - CUTS) / quantum), Math.ceil((entrance + count * (2 + attempt % 5)) / quantum));
      shape = { points: [[0, 0], [0, side], [CUTS, side], [CUTS, 0]], crossing: -1 };
    }
    if (!shape || shape.crossing >= 0 && !choices.includes('bridge')) continue;
    if (!legacyShuffle && random() < .5) shape = { ...shape, points: shape.points.map(([x, z]) => [-x, z]) };
    const features = new Map<number, Kind>();
    if (shape.crossing === 13) {
      if (safe.includes('spiral')) features.set(0, 'spiral');
      const loop = (['doubleLoop', 'asyncLoop', 'loop'] as const).find(kind => safe.includes(kind) && grades[kind]! <= level);
      if (loop) features.set(2, loop);
    }
    const plan = connect(shape.points, shape.crossing, entry, () =>
      level >= 3 && random() < (level - 2) / 12 ? turnKinds[1] : turnKinds[0],
    required.has('hairpin') || level >= 6, features, safe.includes('straight') ? (interior ? [stockPiece('straight'), stockPiece('straight')] : [stockPiece('straight')])
      : safe.includes('long') ? [stockPiece('long')]
      : safe.includes('short') ? Array.from({ length: 8 }, () => stockPiece('short')) : [], interior?.crossings ?? []);
    if (!plan) continue;
    const linked = useDiagonalLinks ? diagonalLinks(plan, lanes, level, random, diagonalStart) : plan;
    if (!linked) continue;
    const mandatory = reserve(linked, required, attempt, lanes);
    if (!mandatory) continue;
    const terraceCount = closedCircuit && (highland || level >= 7) && level >= 4
      ? (landscape && count >= 340 ? 3 : 1) : 0;
    const terraces = new Set<number>();
    for (let section = 0; section < terraceCount; section++) {
      const first = Math.floor(mandatory.length * section / terraceCount);
      const last = Math.floor(mandatory.length * (section+1) / terraceCount);
      const at = mandatory.findIndex((slot,index) => index >= first && index < last && 'size' in slot && slot.size >= 84);
      if (at >= 0) terraces.add(at);
    }
    const graded = !terraces.size ? mandatory : mandatory.flatMap((slot, index): Slot[] => {
      if (!terraces.has(index) || !('size' in slot)) return [slot];
      const margin = Math.floor((slot.size - 64) / 2);
      return [{ size: margin }, ...(['climb', 'raisedSpan', 'descent'] as const).map(kind => ({ piece: stockPiece(kind) })),
        { size: slot.size - margin - 64 }];
    });
    const speedZones = new Set(graded.flatMap((slot, i) => 'size' in slot && slot.size >= straightUnits.long! + 12
      ? [{ index: i, size: slot.size }] : []).sort((a, b) => b.size - a.size)
      .slice(0, count >= 160 ? 2 : 1).map(slot => slot.index));
    const paced = closedCircuit ? graded.flatMap((slot, index): Slot[] => {
      if (!speedZones.has(index) || !('size' in slot)) return [slot];
      const length = straightUnits.long!;
      const approach = Math.floor((slot.size - length) / 2);
      return [{ size: approach }, { piece: stockPiece('long') }, { size: slot.size - approach - length }];
    }) : graded;
    const decorated = interior && attempt < 10 && !closedCircuit ? decorate(paced, choices, level, random) : paced;
    let pieces = fill(decorated, count, choices, level, random)
      ?? (decorated === mandatory ? null : fill(mandatory, count, choices, level, random));
    if (!pieces && count <= 40) {
      const base = fill(mandatory, count - 1, choices, level, random);
      if (base) {
        for (const [i, piece] of base.entries()) {
          const pair = splitStockTurn(piece);
          if (!pair) continue;
          pieces = [...base.slice(0, i), ...pair, ...base.slice(i + 1)];
          break;
        }
      }
    }
    const assembled = pieces;
    if (!assembled || [...required].some(kind => !assembled.some(piece => piece.kind === kind))) continue;
    pieces = assembled;
    if (diagonalStart) {
      const start = pieces.findIndex(piece => piece.kind === 'start');
      pieces = pieces.slice(start).concat(pieces.slice(0, start));
    } else if (!legacyShuffle && lanes > 1) pieces.push(pieces.shift()!);
    const layout: Layout = { name: 'Трасса ' + count + ' × ' + level, pieces, lanes };
    let network = compileLayout(layout, true, legacyShuffle);
    if (!network.closed) { reason = network.issue; continue; }
    layout.board = centerBoard(network);
    if (!fitsBoard(network, layout.board)) { reason = 'Маршрут вышел за границы площадки.'; continue; }
    if (checkInfield && infieldShare(network) < .10) continue;
    if (!network.courses.every(rail => isDriveable(rail.points, magnet, true))) {
      reason = 'Для одной из дорожек нет безопасного темпа.'; continue;
    }
    if (!legacyShuffle) {
      network = placeBoosts(layout, network, magnet);
      if (!network.closed || firstUnsafeBoost(layout, network, magnet) >= 0
        || [...required].some(kind => !pieces.some(piece => piece.kind === kind))) {
        reason = 'Не найден безопасный участок для ускорителя.';
        continue;
      }
    }
    const fit = fitToLandscape(layout, network);
    if (fit) return fit;
  }
  if (bestRoute) return bestRoute.route;
  if (bestCatalog) {
    fitToLandscape(bestCatalog.layout, bestCatalog.network);
    return bestCatalog;
  }
  throw new RouteExhausted('Не удалось собрать ' + count + ' деталей с заданными условиями на площадке. ' + (reason || 'Попробуйте увеличить число деталей или снять часть отметок.'));
}

function chamferSections(plan: Slot[], lanes: number, level: number, random: () => number, diagonalStart = false) {
  const turn = level >= 8 ? 'bank45' : 'flat45';
  for (const straight of ['long', 'straight'] as const) {
    if (diagonalStart && straight === 'straight') break;
    const runs: Kind[] = diagonalStart && lanes > 1 ? ['long', 'straight'] : [straight];
    const connector = (direction: number) => [stockPiece(turn, direction),
      ...runs.map(kind => stockPiece(kind)), stockPiece(turn, direction)];
    const advance = compile(connector(1), false, lanes).points.at(-1)!.position.z;
    const trim = Math.round(advance / SOCKET_UNIT) - CORNER_CUT;
    const available: { index: number; heading: number; direction: number }[] = [];
    let heading = 0;
    for (const [index, slot] of plan.entries()) {
      if (!('piece' in slot)) continue;
      const { kind, angle } = slot.piece;
      if (kind !== 'turn' && kind !== 'bank' && kind !== 'hairpin') {
        if (kind === 'flat45' || kind === 'bank45') heading = (heading + angle + 360) % 360;
        continue;
      }
      const before = plan[index - 1], after = plan[index + 1];
      if (kind !== 'hairpin' && before && 'size' in before && before.size >= trim
        && after && 'size' in after && after.size >= trim) {
        available.push({ index, heading, direction: Math.sign(angle) });
      }
      heading = (heading + angle + 360) % 360;
    }
    const links = available.flatMap(a => available.filter(b => b.index >= a.index + 3
      && b.direction === a.direction && b.heading === (a.heading + 180) % 360).map(b => [a, b]));
    if (!links.length) continue;
    const selected = links[Math.floor(random() * links.length)];
    const replacement = new Map(selected.map(corner => [corner.index, connector(corner.direction)]));
    if (diagonalStart) {
      const start = replacement.get(selected[0].index)!;
      if (lanes > 1) start.splice(1, 2, stockPiece('shuffle'), stockPiece('start'));
      else start.splice(1, 1, stockPiece('start'), ...Array.from({ length: 6 }, () => stockPiece('straight')));
    }
    // Socket advances on reciprocal headings cancel exactly. Each corner is local to its own sector.
    return plan.flatMap((slot, index): Slot[] => {
      const bends = replacement.get(index);
      if (bends) return bends.map(piece => ({ piece }));
      if ('size' in slot && (replacement.has(index - 1) || replacement.has(index + 1))) return [{ size: slot.size - trim }];
      return [slot];
    });
  }
}

export const stuntParts: readonly Kind[] = ['jump', 'vertical', 'spiral', 'loop', 'asyncLoop', 'barrel',
  'doubleLoop', 'taperLoop', 'mergeTaper', 'mergeTaperTurn', 'doubleLoopExit', 'verticalHairpin', 'wovenLoop', 'swapJump'];

function fillSections(plan: Slot[], options: RouteOptions, count: number, level: number,
  safe: ReadonlySet<Kind>, random: () => number) {
  const styles: RouteStyle[] = options.styles.length ? options.styles : ['mixed'];
  const terrain = options.elevation / 100;
  const tricks = options.stunts / 100;
  const batches = new Map<number, Slot[]>();
  const sections = plan.map((slot, i) => ({ slot, i })).flatMap(({ slot, i }) =>
    'size' in slot && slot.size >= 30 ? [{ size: slot.size, i }] : []);
  const ranked = sections.sort((a, b) => b.size - a.size);
  const insert = (pieces: Piece[], advance: number, middle: boolean) => {
    const eligible = ranked.filter(section => !batches.has(section.i) && section.size >= advance + (middle ? 6 : 3));
    if (!eligible.length) return false;
    const target = eligible[Math.floor(random() * Math.min(eligible.length, middle ? 4 : 2))];
    const before = middle ? Math.round((target.size - advance) * (.26 + random() * .48)) : 0;
    batches.set(target.i, [{ size: before }, ...pieces.map(piece => ({ piece })), { size: target.size - advance - before }]);
    return true;
  };
  const has = (style: RouteStyle) => styles.includes(style);
  // Place speed sections before allocating the shorter technical zones.
  const speedRuns = has('speed') ? 1 + Math.floor(count / 330) : has('mixed') ? 1 + Math.floor(count / 740) : 0;
  for (let i = 0; i < speedRuns; i++) {
    if (!insert([stockPiece('long'), stockPiece('long')], 112, false)) insert([stockPiece('long')], 56, false);
  }
  const mountainRuns = terrain === 0 ? 0 : has('mountain') ? 1 + Math.floor(terrain * count / 185)
    : has('mixed') ? Math.floor(terrain * count / 200 + .5) : Math.floor(terrain * count / 620);
  for (let i = 0; i < mountainRuns; i++) {
    const steep = level >= 5 && terrain > .55 && random() < terrain;
    const up = stockPiece(steep ? 'steepClimb' : 'climb');
    const down = stockPiece(steep ? 'steepDescent' : 'descent');
    const span = stockPiece('raisedSpan');
    const sequence = i % 3 === 2 ? [down, span, up] : [up, span, down];
    insert(sequence, (up.length + down.length + span.length) / SOCKET_UNIT, true);
  }
  const technical = has('technical') || has('mountain') || has('mixed');
  const corners = technical ? Math.max(1, Math.round((options.winding / 100) * (1 + level / 4 + count / 150))) : 0;
  if (safe.has('chicane')) {
    for (let i = 0; i < corners; i++) insert([stockPiece('chicane', random() < .5 ? 1 : -1)], straightUnits.chicane!, true);
  }
  const stunts = tricks === 0 ? 0 : has('stunt') ? Math.max(1, Math.round(tricks * (2 + count / 105)))
    : has('mixed') ? Math.round(tricks * count / 500) : 0;
  const attractions: Kind[] = ['jump', 'loop', 'barrel', 'spiral', 'vertical', 'asyncLoop', 'taperLoop'];
  const available = attractions.filter(kind => safe.has(kind) && (grades[kind] ?? 1) <= Math.max(level, has('stunt') ? 6 : 1));
  const first = Math.floor(random() * available.length);
  for (let i = 0; i < stunts && available.length; i++) {
    const kind = available[(first + i) % available.length];
    insert([stockPiece(kind)], straightUnits[kind]!, true);
  }
  return plan.flatMap((slot, index) => batches.get(index) ?? [slot]);
}

function infieldFeatures(network: Network, pieces: Piece[], bounds: ReturnType<typeof boardBounds>, center?: [number, number]) {
  const { minX, maxX, minZ, maxZ } = bounds;
  const halfX = Math.max(1, (maxX - minX) / 2), halfZ = Math.max(1, (maxZ - minZ) / 2);
  const [centerX, centerZ] = center ?? [(maxX + minX) / 2, (maxZ + minZ) / 2];
  const location = (x: number, z: number) => Math.max(Math.abs(x - centerX) / halfX, Math.abs(z - centerZ) / halfZ);
  const points = network.base.points;
  let diagonal = 0, bridges = 0, bridgeCenter = 0, inner = 0, nearest = Infinity;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const position = b.position;
    const depth = location(position.x, position.z);
    nearest = Math.min(nearest, depth);
    if (depth < .50) inner += b.s - a.s;
    if (depth < .72 && Math.min(Math.abs(b.forward.x), Math.abs(b.forward.z)) > .24
      && b.curvature.lengthSq() < .00013) diagonal += (b.s - a.s) * (1 - depth / 2);
    if (a.piece === b.piece && a.t < .5 && b.t >= .5 && pieces[b.piece].kind === 'bridge') {
      bridges++;
      bridgeCenter += Math.max(0, 1 - depth);
    }
  }
  return { diagonal: diagonal / network.base.length, inner: inner / network.base.length, nearest, bridges, bridgeCenter };
}

function infieldPlacementCost(network: Network, pieces: Piece[], bounds: ReturnType<typeof boardBounds>, center: [number, number]) {
  const content = infieldFeatures(network, pieces, bounds, center);
  if (content.nearest > .24 || content.inner < .13 || content.diagonal < .06) return Infinity;
  return content.nearest * 15;
}

const compatibleBends: readonly Kind[] = ['flat45', 'bank45', 'flat90', 'bank90'];

function reserveBends(plan: Slot[], required: ReadonlySet<Kind>, lanes: number) {
  const slots = plan.slice();
  for (const kind of ['flat45', 'bank45'] as const) {
    if (!required.has(kind) || slots.some(slot => 'piece' in slot && slot.piece.kind === kind)) continue;
    const other = kind === 'flat45' ? 'bank45' : 'flat45';
    const available = slots.flatMap((slot, index) => 'piece' in slot && slot.piece.kind === other ? [index] : []);
    if (available.length <= Number(required.has(other))) return;
    const slot = slots[available[0]];
    if ('piece' in slot) slots[available[0]] = { piece: stockPiece(kind, Math.sign(slot.piece.angle)) };
  }
  const wanted = (['flat90', 'bank90'] as const).filter(kind => required.has(kind));
  if (!wanted.length) return slots;
  const end = compile([stockPiece(wanted[0])], false, lanes).points.at(-1)!;
  const trim = Math.round(end.position.z / SOCKET_UNIT) - CORNER_CUT;
  const candidates: { index: number; heading: number; sign: number }[] = [];
  let heading = 0;
  for (const [index, slot] of slots.entries()) {
    if (!('piece' in slot)) continue;
    const { kind, angle } = slot.piece;
    const before = slots[index - 1], after = slots[index + 1];
    if ((kind === 'turn' || kind === 'bank') && before && 'size' in before && before.size >= trim
      && after && 'size' in after && after.size >= trim) candidates.push({ index, heading, sign: Math.sign(angle) });
    if (['flat45','bank45','turn','bank','hairpin'].includes(kind)) heading = (heading + angle + 360) % 360;
  }
  const first = candidates.find(a => candidates.some(b => b.index > a.index + 2 && b.sign === a.sign && b.heading === (a.heading + 180) % 360));
  if (!first) return;
  const second = candidates.find(b => b.index > first.index + 2 && b.sign === first.sign && b.heading === (first.heading + 180) % 360)!;
  for (const [order, corner] of [first, second].entries()) {
    slots[corner.index] = { piece: stockPiece(wanted[order % wanted.length], corner.sign) };
    for (const index of [corner.index - 1, corner.index + 1]) {
      const slot = slots[index];
      if ('size' in slot) slots[index] = { size: slot.size - trim };
    }
  }
  return slots;
}

function* planSections(count: number, level: number, lanes: number, magnet: number, seed: number,
  selection: readonly Kind[], options: RouteOptions, landscape?: WorldPlan): Generator<number, Generated | undefined> {
  const required = new Set(selection);
  if (count < 24 || selection.some(kind => (routeTurns.includes(kind) && !compatibleBends.includes(kind)) || isElevationModule(kind))) return;
  if (lanes === 1 && required.has('shuffle')) throw new Error('Для детали «Перемешивание» нужны две дорожки или больше.');
  const safe = new Set<Kind>();
  const candidates: Kind[] = [...new Set<Kind>(['chicane', 'jump', 'loop', 'barrel', 'spiral', 'vertical', 'asyncLoop', 'taperLoop', ...selection])];
  for (const kind of candidates) {
    if (!straightUnits[kind] || kind === 'shuffle') continue;
    const test = compileLayout({ name: kinds[kind], lanes, pieces: [stockPiece(kind)] });
    if (!test.problems.size && test.courses.every(rail => isDriveable(rail.points, magnet, true))) safe.add(kind);
  }
  if (selection.some(kind => straightUnits[kind] && kind !== 'shuffle' && !safe.has(kind))) return;
  const entry = lanes > 1 ? [stockPiece('shuffle'), stockPiece('start')] : [stockPiece('start')];
  const speed = options.styles.length === 1 && options.styles[0] === 'speed';
  let best: { result: Generated; score: number; fillsCenter: boolean } | undefined;
  let inspected = 0, crossed = 0;
  const mixedRoute = !speed && count >= 100;
  for (let attempt = 0; attempt < 24; attempt++) {
    yield attempt + 1;
    const random = makeRandom((seed + attempt * 4099) >>> 0);
    const traversing = count >= 100 && (mixedRoute ? attempt % 4 !== 3 : attempt % 5 === 2);
    const side = Math.round(382 + Math.min(459, count * .183) + (100 - options.density) * 1.71
      + Math.floor(attempt / 4) * (count >= 950 ? 25 : 10));
    const family = (Math.floor(random() * crossingShapes.length) + attempt) % crossingShapes.length;
    const bendTarget = Math.min(crossingShapes[family].length * 5,
      Math.round(count * (.19 + options.winding * .002 + level * .008)));
    const turnBudget = count < 150 && attempt % 4 === 1 ? 0 : bendTarget;
    const shape = traversing ? diagonalFootprint(family, side, random, true, turnBudget) : undefined;
    const points = shape?.points ?? sectionFootprint(count, lanes, level, options, attempt % 7, random);
    const slots = connect(points, -1, shape ? [] : entry, () =>
      !speed && level >= 5 && random() < (level - 4) / 17 ? 'bank' : 'turn',
      !speed && level >= 4, new Map(), [stockPiece('straight'), stockPiece('straight')], shape?.crossings ?? []);
    if (!slots) continue;
    const angled = shape ? chamferSections(slots, lanes, level, random, true)
      ?? diagonalLinks(slots, lanes, level, random, true)
      : count >= 85 ? chamferSections(slots, lanes, level, random)
        ?? (!speed && count >= 180 ? diagonalLinks(slots, lanes, level, random) : undefined) : undefined;
    if (shape && !angled) continue;
    const refined = angled && shape && count >= 180
      ? chamferSections(angled, lanes, level, random) ?? angled : angled;
    const basis = refined ?? slots;
    const sweep = shape && count >= 180 && !speed ? diagonalLinks(basis, lanes, level, random, false, 'long')
      ?? diagonalLinks(basis, lanes, level, random, false, 'straight') : undefined;
    const alternatives = [...new Set([sweep, basis, angled])];
    for (const variant of alternatives) {
      if (!variant) continue;
      const withBends = reserveBends(variant, required, lanes);
      const reserved = withBends && reserve(withBends, required, attempt, lanes);
      if (!reserved) continue;
      const minimum = Math.max(count, required.size);
      // Keep the route sockets in place if the first assignment of sections will not fit.
      let built: Piece[] | null = null;
      for (let assignment = 0; assignment < 2 && !built; assignment++) {
        const zoned = fillSections(reserved, options, count, level, safe, random);
        built = fill(zoned, minimum, ['short', 'straight', 'long'], level, random, count + CLOSURE_BUDGET - minimum);
      }
      if (!built) continue;
      const start = built.findIndex(piece => piece.kind === 'start');
      const pieces = built.slice(start).concat(built.slice(0, start));
      if (lanes > 1 && pieces.at(-1)?.kind !== 'shuffle') continue;
      const layout: Layout = { name: 'Трасса ' + count + ' × ' + level, pieces, lanes };
      let network = compileLayout(layout);
      if (!network.closed || !network.courses.every(route => isDriveable(route.points, magnet, true))) continue;
      if (required.has('boost')) network = placeBoosts(layout, network, magnet);
      if (!network.closed || firstUnsafeBoost(layout, network, magnet) >= 0 || selection.some(kind => !pieces.some(piece => piece.kind === kind))) continue;
      const center = centerBoard(network);
      if (!fitsBoard(network, center)) continue;
      const bounds = boardBounds(network);
      const width = bounds.maxX - bounds.minX, height = bounds.maxZ - bounds.minZ;
      const area = width * height;
      const site = landscape && placeInLandscape(landscape, network, pieces.map(piece => piece.kind),
        mixedRoute ? position => infieldPlacementCost(network, pieces, bounds, position) : undefined);
      finishBoard(layout, network, site ? site.center : center, options.density);
      const features = infieldFeatures(network, pieces, bounds, layout.board);
      const fillsCenter = features.nearest <= .24 && features.inner >= .13 && features.diagonal >= .06;
      const turns = pieces.filter(piece => Math.abs(piece.angle) >= 45).length;
      const windingScore = Math.min(turns, 65) * (speed ? .002 : .022 + options.winding * .0003);
      const score = features.inner * 2.6 + features.diagonal * 4.7 + windingScore
        + (mixedRoute && fillsCenter ? .9 : 0) - features.nearest * .28
        + Math.min(2.5, features.bridgeCenter) * (speed ? .20 : .56) + (shape ? .38 : 0) + (variant === sweep ? .37 : 0)
        - area / (BOARD_SIZE * BOARD_SIZE) * (options.density / 100) ** 2 * 2.4
        - (pieces.length - count) * .018 - (site ? site.cost * .002 : 0);
      const preferred = mixedRoute && fillsCenter;
      if (!best || preferred && !best.fillsCenter || preferred === best.fillsCenter && score > best.score) {
        best = { result: { layout, network }, score, fillsCenter: preferred };
      }
      if (shape && features.bridges > 0 && fillsCenter) crossed++;
      inspected++;
      break;
    }
    if (inspected >= (count > 950 ? 3 : 4) && (!mixedRoute || crossed >= 2 || best?.fillsCenter && attempt >= 11)) break;
  }
  return best?.result;
}

function finishBoard(layout: Layout, network: Network, center: [number, number], density: number) {
  const b = boardBounds(network);
  const span = 2 * Math.max(b.maxX - center[0], center[0] - b.minX, b.maxZ - center[1], center[1] - b.minZ);
  const margin = 26 + (100 - density) * .76 + (layout.lanes ?? 1) * 4;
  layout.board = center;
  layout.boardSize = Math.min(BOARD_SIZE, Math.max(100, Math.ceil((span + margin * 2) / 20) * 20));
}

export function* planTracks(count: number, level: number, lanes: number, magnet: number, seed = Date.now(),
  selection: readonly Kind[] = [], legacyShuffle = false, world?: WorldSettings, profile: TrackProfile = 'auto', route?: RouteOptions): Generator<number, Generated> {
  if (!Number.isInteger(count) || count < MIN_PIECES || count > MAX_PIECES || !Number.isInteger(level) || level < 1 || level > 10
    || !Number.isInteger(lanes) || lanes < 1 || lanes > 4) throw new RangeError('Параметры генерации вне диапазона.');
  const site = world && !legacyShuffle && world.terrain > 10 && world.theme !== 'empty' ? planWorld(world) : undefined;
  const landscape = site?.natural ? site : undefined;
  const min = legacyShuffle ? count : Math.max(count, new Set(selection).size);
  const ceiling = count + (legacyShuffle ? 0 : CLOSURE_BUDGET);
  let attempt = 0;
  let failure = '';
  let reserveRoute: { candidate: Generated; quality: number } | undefined;
  const options = route && !legacyShuffle ? parseRouteOptions(route) : undefined;
  if (options) {
    const plan = planSections(count, level, lanes, magnet, seed, selection, options, landscape);
    let section = plan.next();
    while (!section.done) {
      yield ++attempt;
      section = plan.next();
    }
    if (section.value) return section.value;
    if (count >= 24 && count < 1000 && !selection.length) throw new Error('Не удалось разместить секции. Измените плотность, набор стилей или seed.');
  }
  const denseCatalog = Boolean(options && selection.length > 12 && count >= 100 && count < 136);
  for (let size = min; size <= ceiling; size++) {
    // When the short full catalogue barely fits, leave room for a different return towards the centre.
    if (denseCatalog && reserveRoute && (size - min) % 6 !== 0 && size !== ceiling) continue;
    const candidateSeed = denseCatalog ? (seed + (size - count) * 65537) >>> 0 : seed;
    const candidates = planExact(size, level, lanes, magnet, candidateSeed, selection, legacyShuffle,
      size === count || legacyShuffle ? 30 : 6, world, profile, landscape, options);
    try {
      let candidate = candidates.next();
      while (!candidate.done) {
        yield ++attempt;
        candidate = candidates.next();
      }
      if (options) {
        const { layout, network } = candidate.value;
        finishBoard(layout, network, layout.board ?? centerBoard(network), options.density);
      }
      if (!denseCatalog) return candidate.value;
      const { network, layout } = candidate.value;
      const features = infieldFeatures(network, layout.pieces, boardBounds(network), layout.board);
      if (features.inner >= .14 && features.nearest < .25) return candidate.value;
      const quality = features.inner * 3 + features.diagonal - features.nearest * .35;
      if (!reserveRoute || quality > reserveRoute.quality) reserveRoute = { candidate: candidate.value, quality };
    } catch (error) {
      if (!(error instanceof RouteExhausted)) throw error;
      failure = error.message;
    }
  }
  if (reserveRoute) return reserveRoute.candidate;
  throw new Error(failure || 'Увеличьте минимальную длину трассы для выбранного набора деталей.');
}

export function buildTrack(count: number, difficulty: number, lanes: number, magnet: number, seed = Date.now(),
  selection: readonly Kind[] = [], legacyShuffle = false): Generated {
  const candidates = planTracks(count, difficulty, lanes, magnet, seed, selection, legacyShuffle);
  let result = candidates.next();
  while (!result.done) result = candidates.next();
  return result.value;
}
