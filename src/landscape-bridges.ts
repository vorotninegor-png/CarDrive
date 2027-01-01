import {
  BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Mesh, MeshStandardMaterial, Vector3,
} from 'three';
import type { Network } from './network';
import { LANE_SPACE } from './network';
import { DECK_DEPTH, ROAD_HALF_WIDTH } from './supports';
import { grounded } from './terrain-field';
import type { Kind, TrackPoint } from './track';

const cell = 12;
const key = (x: number,z: number) => Math.floor(x/cell) + ':' + Math.floor(z/cell);
export function landscapeBridges(network: Network, kinds: readonly Kind[], surfaceAt: (x: number, z: number) => number) {
  const { base } = network;
  const buckets = new Map<string, TrackPoint[]>();
  let last = -Infinity;
  for (const point of base.points) {
    if (point.s - last < 1.65) continue;
    last = point.s;
    const id = key(point.position.x,point.position.z);
    const group = buckets.get(id);
    if (group) group.push(point);
    else buckets.set(id, [point]);
  }
  const positions: number[] = [], colors: number[] = [], triangles: number[] = [];
  const color = new Color();
  const road = (network.count - 1) * LANE_SPACE / 2 + ROAD_HALF_WIDTH;
  function clear(p: Vector3, piece: number, s: number) {
    for (let x = p.x - cell; x <= p.x + cell; x += cell) for (let z = p.z - cell; z <= p.z + cell; z += cell) {
      if (buckets.get(key(x,z))?.some(point => point.piece !== piece && Math.abs(point.s - s) > 5
        && Math.abs(p.y - point.position.y) < 1.6
        && Math.hypot(p.x-point.position.x,p.z-point.position.z) < road+1.1)) return false;
    }
    return true;
  }
  for (const [piece, kind] of kinds.entries()) {
    if (kind !== 'bridge') continue;
    const start = base.offsets[piece], end = (base.offsets[piece + 1] ?? base.points.length - 1) - 1;
    const center = base.points[Math.floor((start+end)/2)];
    const deckHeight = center.position.y - surfaceAt(center.position.x,center.position.z);
    if (deckHeight < 3.4) continue;
    const length = base.points[end].s - base.points[start].s;
    const arches = deckHeight > 8 ? 2 : 3;
    const sides = [-(road - .22),road - .22];
    for (let section = 0; section < arches; section++) for (const offset of sides) {
      const first = positions.length / 3;
      const steps = 18;
      const rings: { top: Vector3; inner: Vector3; stone: number }[] = [];
      let obstructed = false;
      for (let i = 0; i <= steps; i++) {
        const along = i / steps;
        const s = base.points[start].s + length * (.082 + .836 * (section+along)/arches);
        let low = start, high = end;
        while (high-low > 1) {
          const mid = (low+high) >> 1;
          if (base.points[mid].s < s) low = mid;
          else high = mid;
        }
        const a = base.points[low], b = base.points[high], t = (s-a.s)/Math.max(.00001,b.s-a.s);
        const point = a.position.clone().lerp(b.position,t).addScaledVector(a.right,offset);
        const top = point.clone().addScaledVector(a.up,-DECK_DEPTH + .014);
        const floor = Math.min(top.y, surfaceAt(point.x,point.z) - .18);
        const cap = Math.max(.08, top.y - floor - .53);
        const lift = Math.sin(along*Math.PI)**.72*cap;
        const inner = top.clone(); inner.y = Math.min(top.y-.25, floor+lift);
        if (!clear(inner,piece,s) || !clear(top.clone().lerp(inner,.5),piece,s)) { obstructed = true; break; }
        rings.push({ top,inner,stone: section * 3+i });
      }
      if (obstructed || rings.length !== steps+1) continue;
      for (const [i,ring] of rings.entries()) {
        const point = base.points[Math.round(start+(end-start)*(.082+.836*(section+i/steps)/arches))];
        for (const y of [ring.inner,ring.top]) for (const side of [-.25,.25]) {
          positions.push(y.x + point.right.x*side,y.y + point.right.y*side,y.z + point.right.z*side);
          color.setHex((ring.stone % 4 === 0) ? 0x9e9885 : 0xaba591)
            .multiplyScalar(y===ring.inner ? .82 : 1);
          colors.push(color.r,color.g,color.b);
        }
        if (!i) continue;
        const at = first+i*4;
        for (const [a,b] of [[0,2],[1,3],[0,1],[2,3]]) triangles.push(at+a-4,at+a,at+b-4,at+b-4,at+a,at+b);
      }
    }
  }
  // A cut on the uphill side gets a low retaining face. A drop gets a roadside rail instead.
  for (let a = 0; a+1 < base.points.length; a += 8) {
    const b = Math.min(a+8,base.points.length-1);
    const points = [base.points[a],base.points[b]];
    if (points.some(point => point.gap || point.up.y < .86 || !grounded.has(kinds[point.piece]))) continue;
    if (points[0].position.distanceTo(points[1].position) > 11) continue;
    for (const sign of [-1,1]) {
      const edge = points.map(p => p.position.clone().addScaledVector(p.right,sign*(road+.51)));
      const hillside = points.map((p,i) => {
        const far=edge[i].clone().addScaledVector(p.right,sign*4.8);
        return surfaceAt(far.x,far.z)-edge[i].y;
      });
      const wall = hillside.every(h => h > 1.24);
      const rail = !wall && hillside.every(h => h < -1.32);
      if (!wall && !rail) continue;
      const faces = edge.map((point,i) => {
        const p = points[i];
        const foot = point.clone().addScaledVector(p.right,sign*(wall ? .71 : -.23));
        foot.y = wall ? Math.min(point.y-.12,surfaceAt(foot.x,foot.z)-.04) : point.y+.24;
        const rim = foot.clone();
        rim.y = wall ? Math.min(point.y+1.23,surfaceAt(foot.x+p.right.x*sign*2,foot.z+p.right.z*sign*2)-.08)
          : point.y+.40;
        return [foot,rim];
      });
      if (faces.some(([foot,rim],i) => rim.y-foot.y < .08
        || !clear(rim, points[i].piece, points[i].s))) continue;
      const index = positions.length/3;
      for (const [foot,rim] of faces) for (const p of [foot,rim]) {
        positions.push(p.x,p.y,p.z);
        color.setHex(wall ? 0x918771 : 0xb5b7ad).multiplyScalar(p===rim ? 1 : .79);
        colors.push(color.r,color.g,color.b);
      }
      triangles.push(index,index+2,index+1,index+1,index+2,index+3);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position',new Float32BufferAttribute(positions,3));
  geometry.setAttribute('color',new Float32BufferAttribute(colors,3));
  geometry.setIndex(triangles);
  geometry.computeVertexNormals();
  const material = new MeshStandardMaterial({ roughness:.92,side:DoubleSide,vertexColors:true });
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 pier;\n'+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\npier=position;');
    shader.fragmentShader = 'varying vec3 pier;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      float seam = abs(fract(pier.y*.47)-.5);
      float stains = sin(31.*pier.x+23.*pier.z+sin(pier.y*.94));
      diffuseColor.rgb *= (.76+.24*smoothstep(0.,.02,seam))*(.97+.045*stains);
    `);
  };
  const mesh = new Mesh(geometry,material);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  return { mesh, spans: triangles.length / 6, dispose() { geometry.dispose(); material.dispose(); mesh.removeFromParent(); } };
}
