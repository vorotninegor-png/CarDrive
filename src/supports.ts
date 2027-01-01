import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import type { Network } from './network';
import type { Kind, TrackPoint } from './track';

export const ROAD_HALF_WIDTH = .86;
export const DECK_DEPTH = .23;
const CELL = 4;
const DEFAULT_FLOOR = -.69;
const skipFrames = new Set<Kind>(['loop', 'asyncLoop', 'doubleLoop', 'barrel', 'shuffle']);
const up = new Vector3(0, 1, 0);

export interface SupportBox {
  center: Vector3;
  size: Vector3;
  rotation: Quaternion;
}
type Span = { bounds: Box3; from: number; to: number };

function addDeckCorners(box: Box3, point: TrackPoint, top: number, bottom = DECK_DEPTH) {
  for (const side of [-ROAD_HALF_WIDTH, ROAD_HALF_WIDTH]) {
    const edge = point.position.clone().addScaledVector(point.right, side);
    box.expandByPoint(edge.clone().addScaledVector(point.up, -bottom));
    box.expandByPoint(edge.addScaledVector(point.up, top));
  }
}

export function tableSurface(network: Network, kinds: readonly Kind[]) {
  const box = new Box3();
  for (const lane of network.courses) for (const point of lane.points) {
    addDeckCorners(box, point, kinds[point.piece] === 'tunnel' ? 1.58 : .32, DECK_DEPTH + .04);
  }
  return Math.min(DEFAULT_FLOOR, box.min.y - .08);
}

function boxBounds(box: SupportBox) {
  const bounds = new Box3();
  for (const x of [-.5, .5]) for (const y of [-.5, .5]) for (const z of [-.5, .5]) {
    bounds.expandByPoint(new Vector3(x, y, z).multiply(box.size).applyQuaternion(box.rotation).add(box.center));
  }
  return bounds;
}

export function trackSupports(network: Network, kinds: readonly Kind[], floor: number, table: boolean) {
  const { base } = network;
  const cells = new Map<string, Span[]>();
  const frames = new Map<number, SupportBox[]>();
  function visit(box: Box3, cell: (key: string) => boolean) {
    for (let x = Math.floor(box.min.x / CELL); x <= Math.floor(box.max.x / CELL); x++) {
      for (let z = Math.floor(box.min.z / CELL); z <= Math.floor(box.max.z / CELL); z++) if (cell(x + ':' + z)) return true;
    }
    return false;
  }
  for (const lane of network.courses) {
    for (let i = 0; i + 1 < lane.points.length; i++) {
      const a = lane.points[i], b = lane.points[i + 1];
      const top = kinds[a.piece] === 'tunnel' ? 1.58 : .86;
      const bounds = new Box3();
      addDeckCorners(bounds, a, top);
      addDeckCorners(bounds, b, top);
      bounds.expandByScalar(.04);
      const span: Span = { bounds, from: base.points[i].s, to: base.points[i + 1].s };
      visit(bounds, key => {
        let spans = cells.get(key);
        if (!spans) { spans = []; cells.set(key, spans); }
        spans.push(span);
        return false;
      });
    }
  }

  function blocked(part: SupportBox, distance: number) {
    const bounds = boxBounds(part);
    return visit(bounds, key => (cells.get(key) ?? []).some(span => {
      const separation = Math.max(span.from - distance, distance - span.to, 0);
      // The beam attaches to the underside of this local road span.
      if (separation < 2 || base.closed && base.length - separation < 2) return false;
      return bounds.intersectsBox(span.bounds);
    }));
  }

  const basis = new Matrix4();
  let last = -Infinity;
  for (let i = 0; i + 1 < base.points.length; i++) {
    const p = base.points[i];
    if (p.stunt && !p.gap && !base.points[i-1]?.gap && !base.points[i+1]?.gap && p.s - last >= 9) {
      const parts: SupportBox[] = [];
      let previous: Vector3 | undefined;
      for (const route of [...network.courses].sort((a,b) => a.points[i].lane! - b.points[i].lane!)) {
        const rail = route.points[i];
        const top = rail.position.clone().addScaledVector(rail.up, -.16);
        const height = top.y - floor;
        if (height < .3 || !table && height < 1) continue;
        // Brace the towers in bays below the lowest adjacent shoulder.
        if (previous && previous.distanceTo(top) > 3) {
          const reach = Math.min(previous.y,top.y) - floor - 1.5;
          const bays = Math.ceil(reach / 8);
          for (let k=0; k<bays && reach>2; k++) for (const sign of [0,1]) {
            const a = previous.clone().setY(floor + (k+sign) * reach/bays);
            const b = top.clone().setY(floor + (k+1-sign) * reach/bays);
            const axis = b.clone().sub(a);
            parts.push({ center: a.lerp(b,.5), size: new Vector3(.20,axis.length(),.2),
              rotation: new Quaternion().setFromUnitVectors(up,axis.normalize()) });
          }
        }
        previous = top;
        const rotation = new Quaternion().setFromAxisAngle(up, Math.atan2(p.forward.x,p.forward.z));
        parts.push({ center: top.clone().addScaledVector(up,-height/2), size: new Vector3(.38,height,.4), rotation },
          { center: top.clone().addScaledVector(up,.075-height), size: new Vector3(.85,.15,.85), rotation },
          { center: top, size: new Vector3(1.6,.24,.46),
            rotation: new Quaternion().setFromRotationMatrix(basis.makeBasis(rail.right,rail.up,rail.forward)) });
      }
      if (parts.length && !parts.some(part=>blocked(part,p.s))) {
        frames.set(i,parts);
        last = p.s;
      }
    }
    if (p.stunt || p.gap || p.s - last < (p.position.y > .7 ? 9 : 16) || p.up.y < .75 || !table && p.position.y < .7
      || skipFrames.has(kinds[p.piece])) continue;
    const first = network.courses[0].points[i].position, lastRail = network.courses[network.count - 1].points[i].position;
    const width = Math.abs(first.clone().sub(lastRail).dot(p.right)) + ROAD_HALF_WIDTH * 2;
    const beam: SupportBox = {
      center: p.position.clone().addScaledVector(p.up, -DECK_DEPTH - .10),
      size: new Vector3(width * .95, .15, .46),
      rotation: new Quaternion().setFromRotationMatrix(basis.makeBasis(p.right, p.up, p.forward)),
    };
    const parts = [beam];
    let reachesFloor = true;
    for (const sign of [-1, 1]) {
      const contact = p.position.clone().addScaledVector(p.right, sign * width * .38)
        .addScaledVector(p.up, -DECK_DEPTH - .175);
      const yaw = Math.atan2(p.forward.x, p.forward.z);
      const rotation = new Quaternion().setFromAxisAngle(up, yaw);
      const slopeAllowance = (.16 * Math.abs(p.right.y) + .18 * Math.abs(p.forward.y)) / p.up.y;
      const ceiling = contact.y - slopeAllowance;
      const height = ceiling - floor;
      if (height < .18) { reachesFloor = false; break; }
      parts.push({
        center: new Vector3(contact.x, floor + height / 2, contact.z),
        size: new Vector3(.32, height, .36), rotation,
      }, {
        center: new Vector3(contact.x, floor + .07, contact.z),
        size: new Vector3(.64, .14, .75), rotation,
      });
    }
    if (!reachesFloor || parts.some(part => blocked(part, p.s))) continue;
    frames.set(i, parts);
    last = p.s;
  }
  return frames;
}
