import {
  BufferGeometry, Color, ConeGeometry, CylinderGeometry, Float32BufferAttribute, IcosahedronGeometry, Quaternion, Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { randomWorld } from './world-layout';

const up = new Vector3(0, 1, 0), tint = new Color();
const point = (x: number, y: number, z: number) => new Vector3(x, y, z);
function colored(geometry: BufferGeometry, hex: number, bottom = 1) {
  const shape = geometry.index ? geometry.toNonIndexed() : geometry;
  if (shape !== geometry) geometry.dispose();
  const positions = shape.getAttribute('position'), colors = new Float32Array(positions.count * 3);
  shape.computeBoundingBox();
  const min = shape.boundingBox!.min.y, span = shape.boundingBox!.max.y - min || 1;
  for (let i = 0; i < positions.count; i++) {
    tint.setHex(hex).multiplyScalar(bottom + (1 - bottom) * (positions.getY(i) - min) / span);
    colors.set(tint.toArray(), i * 3);
  }
  shape.deleteAttribute('uv');
  shape.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return shape;
}

function combine(parts: BufferGeometry[]) {
  const result = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return result;
}

function branch(a: Vector3, b: Vector3, radius: number, taper: number, sides: number) {
  const axis = b.clone().sub(a);
  const rotation = new Quaternion().setFromUnitVectors(up, axis.clone().normalize());
  const center = a.clone().lerp(b, .5);
  return new CylinderGeometry(radius * taper, radius, axis.length(), sides, 1)
    .applyQuaternion(rotation).translate(center.x, center.y, center.z);
}

function cluster(center: Vector3, x: number, y: number, z: number, seed: string, detail: number) {
  const rng = randomWorld(seed);
  const mesh = new IcosahedronGeometry(1, detail);
  const positions = mesh.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    const p = point(positions.getX(i), positions.getY(i), positions.getZ(i));
    const noise = Math.sin(p.x * 17 + p.z * 11) * Math.cos(p.y * 13 + p.z * 15);
    const variation = 1 + .21 * noise;
    positions.setXYZ(i, p.x * x * variation, p.y * y * (.90 + .10 * variation), p.z * z * variation);
  }
  mesh.rotateY(rng() * Math.PI * 2).translate(center.x, center.y, center.z).computeVertexNormals();
  return mesh;
}

function hardwood(variant: number, lite: boolean) {
  const rng = randomWorld('hardwood:' + variant);
  const apex = point(.21, 5.6 + variant * .36, -.16);
  const parts: BufferGeometry[] = [colored(branch(point(0, 0, 0), apex, .24, .12, lite ? 5 : 8), 0x9b775c, .50)];
  const crown: BufferGeometry[] = [];
  const count = lite ? 5 : 12;
  for (let i = 0; i < count; i++) {
    const angle = i * 2.4 + rng() * .32, layer = i / count;
    const spread = (.83 + 1.65 * Math.sin(.18 + layer * 2.71)) * (.76 + rng() * .26);
    const center = point(Math.cos(angle) * spread, 2.65 + layer * 3.5, Math.sin(angle) * spread);
    const from = point(apex.x * .5, center.y - 1.1 - rng() * .62, apex.z * .5);
    parts.push(colored(branch(from, center, .13 - layer * .065, .18, lite ? 4 : 6), 0x957356, .59));
    const span = (1.66 - layer * .50) * (lite ? 1.12 : 1);
    crown.push(colored(cluster(center, span, span * (variant === 1 ? 1.18 : .82), span * .92, String(i), lite ? 0 : 1),
      [0x93aa65, 0xa2b877, 0x8fa16b][(i + variant) % 3], .48));
    if (!lite && i % 2 === 0) crown.push(colored(cluster(center.clone().multiplyScalar(1.09),
      span * .71, span * .75, span * .73, 'outer:' + i, 0), 0xa3bc70, .62));
  }
  return { wood: combine(parts), leaves: combine(crown) };
}
function conifer(lite: boolean) {
  const parts = [colored(branch(point(0, 0, 0), point(0, 7.3, 0), .23, .09, lite ? 5 : 8), 0xa07959, .61)];
  const crown: BufferGeometry[] = [];
  const layers = lite ? 4 : 8;
  for (let i = 0; i < layers; i++) {
    const t = i / layers, height = 1.7 + t * 5.52, width = (1 - t * .84) * 2.18;
    const geometry = new ConeGeometry(width, 2.05 - t * .54, lite ? 6 : 12).translate(0, height, 0);
    geometry.rotateY(i * .83);
    crown.push(colored(geometry, i % 2 ? 0x92ad7e : 0x779777, .54));
    if (!lite && i < 6) for (let j = 0; j < 5; j++) {
      const angle = j * 1.257 + i * .71;
      const tip = point(Math.cos(angle) * width, height - 1.1, Math.sin(angle) * width);
      const inner = point(tip.x * .35, height - .64, tip.z * .35);
      parts.push(colored(branch(point(0, height - .62, 0), tip, .07, .13, 5), 0x97795c, .59));
      crown.push(colored(cluster(inner.lerp(tip, .54), width * .50, .33, width * .48, 'pine:' + j, 0), 0x8eaa76, .68));
    }
  }
  return { wood: combine(parts), leaves: combine(crown) };
}

function tuft(reed = false) {
  const rng = randomWorld(reed ? 'rushes' : 'tuft');
  const positions: number[] = [];
  const faces: number[] = [];
  const levels = reed ? 4 : 3;
  for (let i = 0; i < (reed ? 17 : 13); i++) {
    const angle = rng() * Math.PI * 2, h = (reed ? .9 : .24) + rng() * (reed ? 1.15 : .66);
    const x = Math.cos(angle), z = Math.sin(angle), spread = rng() * .36;
    const first = positions.length / 3;
    for (let j = 0; j <= levels; j++) {
      const t = j / levels;
      const side = (1 - t) * (reed ? .022 : .043);
      const shift = spread + t * t * (reed ? .31 : .58);
      positions.push(x * shift - z * side, h * t, z * shift + x * side, x * shift + z * side, h * t, z * shift - x * side);
      const at = first + j * 2;
      if (j) faces.push(at - 2, at - 1, at, at - 1, at + 1, at);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setIndex(faces); geo.computeVertexNormals();
  return colored(geo, reed ? 0xbfc58c : 0xc4d37e, .46);
}

export function naturalShapes() {
  const oak = hardwood(0, false), birch = hardwood(1, false), lowTree = hardwood(0, true);
  const pine = conifer(false), lowPine = conifer(true);
  const shrub = combine([[-.48, .50, 0], [.45, .46, .22], [0, .74, -.12], [.12, .39, .46]]
    .map(([x, y, z], i) => colored(cluster(point(x, y, z), .74, .55, .66, 'bush:' + i, 1), 0xb5c77e, .52)));
  const rock = colored(cluster(point(0, .46, 0), 1.1, .9, .92, 'rock', 1), 0xc1b8ae, .62);
  const outcrop = combine([[-.5, 1.3, .7], [.12, 1.8, -.37], [1.32, .40, .1]].map(([x, y, z], i) =>
    colored(cluster(point(x, y, z), 1.4, 1.5 - i * .18, 1.24, String(i), 1).rotateZ(.27 + i * .11), 0xc1b8ae, .60)));
  return { oakWood: oak.wood, oakLeaves: oak.leaves, birchWood: birch.wood, birchLeaves: birch.leaves,
    lowWood: lowTree.wood, lowLeaves: lowTree.leaves, pineWood: pine.wood, pineLeaves: pine.leaves,
    lowPineWood: lowPine.wood, lowPineLeaves: lowPine.leaves, shrub, rock, outcrop, blades: tuft(), reeds: tuft(true) };
}
