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
  const count = lite ? 5 : 18;
  for (let i = 0; i < count; i++) {
    const angle = i * 2.4 + rng() * .32, layer = i / count;
    const spread = (.83 + 1.65 * Math.sin(.18 + layer * 2.71)) * (.76 + rng() * .26);
    const center = point(Math.cos(angle) * spread, 2.65 + layer * 3.5, Math.sin(angle) * spread);
    const from = point(apex.x * .5, center.y - 1.1 - rng() * .62, apex.z * .5);
    parts.push(colored(branch(from, center, .13 - layer * .065, .18, lite ? 4 : 6), 0x957356, .59));
    const span = (1.66 - layer * .50) * (lite ? 1.12 : 1);
    crown.push(colored(cluster(center, span, span * (variant === 1 ? 1.18 : .82), span * .92, String(i), lite ? 0 : 1),
      [0x93aa65, 0xa2b877, 0x8fa16b][(i + variant) % 3], .48));
    if (!lite) for (let j=0; j<5; j++) {
      const tip = center.clone().add(point(Math.sin(j*2.4+angle)*span*.85, (rng()-.35)*span,Math.cos(j*2.4+angle)*span*.85));
      crown.push(colored(cluster(tip,span*.45,span*.34,span*.43,'twig:'+i+':'+j,0),j%2 ? 0xaaca73 : 0x98b25f,.63));
    }
    if (!lite && i % 2 === 0) crown.push(colored(cluster(center.clone().multiplyScalar(1.09),
      span * .71, span * .75, span * .73, 'outer:' + i, 0), 0xa3bc70, .62));
  }
  return { wood: combine(parts), leaves: combine(crown) };
}
function conifer(lite: boolean, fir=false) {
  const rng=randomWorld('needles:'+fir);
  const wood=[colored(branch(point(0,-.25,0),point(0,6.77,0),.19,.06,lite?5:8),0xa38a74,.56)];
  const pos:number[]=[], uv:number[]=[], colors:number[]=[], indices:number[]=[];
  const layers=lite?8:15, count=lite?6:10, steps=lite?2:5;
  for(let i=0;i<layers;i++) for(let j=0;j<count;j++){
    const t=(i+rng()*.66)/layers;
    const angle=j*2*Math.PI/count+i*2.4+rng()*.34;
    const x=Math.cos(angle),z=Math.sin(angle);
    const height=1.15+t*6.28;
    const length=(fir?2.25:2.74)*(1-t*.92)*(.68+.37*rng());
    const drop=(.18+.94*rng())*(1-t)-t*.29;
    const breadth=(.29+.39*length)*(.86+rng()*.31);
    const tip=point(x*length*.71,height-drop*.83,z*length*.71);
    if(!lite && i<9) wood.push(colored(branch(point(0,height,0),tip,.044,.085,4),0x826950,.6));
    for(let plane=0;plane<(lite?1:3);plane++){
      const start=pos.length/3, roll=(plane-1)*1.04+rng()*.47-.24;
      const tone=(.62+rng()*.38)*(.69+.31*t);
      for(let k=0;k<=steps;k++) for(const side of [-1,1]){
        const u=k/steps;
        const off=side*breadth*(1-.49*u);
        const reach=u*length;
        pos.push(x*reach-z*off*Math.cos(roll),height-drop*u-.24*Math.sin(u*Math.PI)+off*Math.sin(roll),z*reach+x*off*Math.cos(roll));
        uv.push(u,(side+1)/2);
        const shade=tone*(.46+.54*u);
        colors.push(shade*.72,shade*.84,shade*.55);
        if(k && side===1){
          const at=start+k*2;
          indices.push(at-2,at,at-1,at-1,at,at+1);
        }
      }
    }
  }
  const leaves=new BufferGeometry();
  leaves.setAttribute('position',new Float32BufferAttribute(pos,3));
  leaves.setAttribute('color',new Float32BufferAttribute(colors,3));
  leaves.setAttribute('uv',new Float32BufferAttribute(uv,2));
  leaves.setIndex(indices);
  leaves.computeVertexNormals();
  return {wood:combine(wood),leaves};
}

function tuft(reed = false) {
  const rng = randomWorld(reed ? 'rushes' : 'tuft');
  const positions: number[] = [];
  const faces: number[] = [];
  const levels = reed ? 4 : 3;
  for (let i = 0; i < (reed ? 42 : 40); i++) {
    const angle = rng() * Math.PI * 2, h = (reed ? .9 : .24) + rng() * (reed ? 1.15 : .66);
    const x = Math.cos(angle), z = Math.sin(angle), spread = rng() * .36;
    const first = positions.length / 3;
    for (let j = 0; j <= levels; j++) {
      const t = j / levels;
      const side = (1 - t) * (reed ? .014 : .026);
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
  const rock = colored(cluster(point(0, .46, 0), 1.1, .9, .92, 'rock', 3), 0xc1b8ae, .62);
  const outcrop = combine([rockFace(0,3.8),rockFace(1,2.7).rotateY(.73).translate(-.88,-.3,.52),
    rockFace(2,2.14).rotateY(1.63).translate(1.14,-.27,-.55)]);
  const bloom = combine(Array.from({ length: 7 }, (_, i) => {
    const a = i * Math.PI * 2 / 7;
    return colored(cluster(point(.084*Math.sin(a),.01*Math.cos(3*a),.084*Math.cos(a)),.048,.024,.077,'petal',0)
      .translate(-.084*Math.sin(a),0,-.084*Math.cos(a)).rotateY(a).translate(.084*Math.sin(a),0,.084*Math.cos(a)),0xfff1d0,.75);
  }));
  return { bloom, oakWood: oak.wood, oakLeaves: oak.leaves, birchWood: birch.wood, birchLeaves: birch.leaves,
    lowWood: lowTree.wood, lowLeaves: lowTree.leaves, pineWood: pine.wood, pineLeaves: pine.leaves,
    lowPineWood: lowPine.wood, lowPineLeaves: lowPine.leaves, firWood: fir.wood, firLeaves: fir.leaves,
    shrub, rock, outcrop, fern: fern(), blades: tuft(), reeds: tuft(true) };
}
