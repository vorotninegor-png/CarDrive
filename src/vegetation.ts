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
function conifer(lite: boolean, fir = false) {
  const parts = [colored(branch(point(0, 0, 0), point(0, 7.3, 0), .23, .09, lite ? 5 : 8), 0xa07959, .61)];
  const crown: BufferGeometry[] = [];
  const layers = lite ? 4 : 8;
  for (let i = 0; i < layers; i++) {
    const t = i / layers, height = 1.7 + t * 5.52, width = (1 - t * (fir ? .91 : .84)) * (fir ? 1.69 : 2.18);
    const geometry = new ConeGeometry(width, (fir ? 1.69 : 2.05) - t * .54, lite ? 6 : 12).translate(0, height, 0);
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

function rockFace(variant: number, height: number) {
  const edges = 19, layers = 12;
  const points: number[] = [], indices: number[] = [];
  const random = randomWorld('rock-face:' + variant);
  const lobes = Array.from({ length: edges }, () => .78 + random() * .42);
  for (let ring = 0; ring <= layers; ring++) {
    const t = ring / layers;
    const profile = ring === layers ? .27 : 1 - t * .42 + Math.sin(t * 11) * .096;
    for (let side = 0; side < edges; side++) {
      const angle = side / edges * Math.PI * 2;
      const stratum = .1 * Math.sin(ring * 1.56 + Math.cos(angle * 2.2));
      const fracture = side === 3 || side === 11 ? .80 : 1;
      const width = (profile * lobes[side] + stratum) * fracture;
      const y = t * height + Math.sin(angle + t) * .28 + (random() - .5) * .25;
      points.push(Math.cos(angle)*width*1.52+t*.42, y-.34, Math.sin(angle)*width-t*.27);
      if (ring) {
        const a = (ring - 1) * edges + side, b = (ring - 1) * edges + (side + 1) % edges;
        indices.push(a,b,a+edges,b,b+edges,a+edges);
      }
    }
  }
  const cap = points.length / 3;
  points.push(.42,height-.37,-.29);
  for (let side = 0; side < edges; side++) indices.push(layers*edges+side,layers*edges+(side+1)%edges,cap);
  const mesh = new BufferGeometry();
  mesh.setAttribute('position', new Float32BufferAttribute(points, 3));
  mesh.setIndex(indices);
  mesh.computeVertexNormals();
  return colored(mesh, 0xbfbaae, .52);
}

function fern() {
  const random = randomWorld('fern');
  const positions: number[] = [], indices: number[] = [];
  for (let f = 0; f < 8; f++) {
    const angle = f * 2.40, x = Math.cos(angle), z = Math.sin(angle);
    const length = .64 + random()*.58;
    for (let i = 1; i < 10; i++) {
      const t = i / 10;
      const height = Math.sin(Math.PI * t * .79) * .72;
      const extension = Math.sin(Math.PI*t)*.20;
      const d = t*length;
      const first = positions.length/3;
      positions.push(x*d,height,z*d,x*(d+.15)-z*extension,height-.024,z*(d+.15)+x*extension,
        x*(d+.10),height+.031,z*(d+.10),x*(d+.15)+z*extension,height-.024,z*(d+.15)-x*extension);
      indices.push(first,first+1,first+2,first,first+2,first+3);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return colored(geometry, 0xb9c881, .51);
}

export function naturalShapes() {
  const oak = hardwood(0, false), birch = hardwood(1, false), lowTree = hardwood(0, true);
  const pine = conifer(false), lowPine = conifer(true), fir = conifer(false,true);
  const shrub = combine([[-.48, .50, 0], [.45, .46, .22], [0, .74, -.12], [.12, .39, .46]]
    .map(([x, y, z], i) => colored(cluster(point(x, y, z), .74, .55, .66, 'bush:' + i, 1), 0xb5c77e, .52)));
  const rock = colored(cluster(point(0, .46, 0), 1.1, .9, .92, 'rock', 1), 0xc1b8ae, .62);
  const outcrop = combine([rockFace(0,3.8),rockFace(1,2.7).rotateY(.73).translate(-.88,-.3,.52),
    rockFace(2,2.14).rotateY(1.63).translate(1.14,-.27,-.55)]);
  return { oakWood: oak.wood, oakLeaves: oak.leaves, birchWood: birch.wood, birchLeaves: birch.leaves,
    lowWood: lowTree.wood, lowLeaves: lowTree.leaves, pineWood: pine.wood, pineLeaves: pine.leaves,
    lowPineWood: lowPine.wood, lowPineLeaves: lowPine.leaves, firWood: fir.wood, firLeaves: fir.leaves,
    shrub, rock, outcrop, fern: fern(), blades: tuft(), reeds: tuft(true) };
}
