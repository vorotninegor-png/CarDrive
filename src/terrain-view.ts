import {
  BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, ShaderMaterial,
} from 'three';
import type { Network } from './network';
import { surfaceGrain } from './surface-texture';
import { terrainField } from './terrain-field';
import type { Theme, WorldSettings } from './world-layout';

const groundGrain = surfaceGrain(133821, .61);

export function terrainView(network: Network, world: WorldSettings, theme: Theme, board: [number, number],
  floor: number, groundColor: number) {
  const field = terrainField(network, world, theme, board, floor);
  const surface = new Group();
  const { divisions, step, left, near, height } = field;
  const stride = divisions + 1;
  const vertices: number[] = [], colors: number[] = [], indices: number[] = [], uv: number[] = [];
  const low = new Color(groundColor), high = low.clone().lerp(new Color(theme === 'canyon' ? 0xb86038 : 0xbac2bd), .36);
  const color = new Color();
  const rock = new Color(theme === 'canyon' ? 0xa96c48 : 0x8a8881);
  const loam = new Color(theme === 'snow' ? 0xaab7c2 : 0x686450);
  for (let j = 0; j <= divisions; j++) for (let i = 0; i <= divisions; i++) {
    const index = j * stride + i;
    const elevation = height[index];
    vertices.push(left + i * step, floor + elevation + .012, near + j * step);
    const slope = Math.hypot(height[index + (i < divisions ? 1 : 0)] - elevation,
      height[index + (j < divisions ? stride : 0)] - elevation) / step;
    const patch = .5 + .5 * Math.cos(i / 3.5 + Math.sin(j / 5)) * Math.sin(j / 4);
    color.copy(low).lerp(loam, patch * .34).lerp(high, Math.min(.65, elevation / 55))
      .lerp(rock, Math.min(.83, Math.max(0, (slope - .18) * 2)));
    uv.push((left + i * step) / 7, (near + j * step) / 7);
    colors.push(color.r, color.g, color.b);
    if (i < divisions && j < divisions) indices.push(index, index + stride, index + 1, index + 1, index + stride, index + stride + 1);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const ground = new MeshStandardMaterial({ roughness: 1, roughnessMap: groundGrain,
    bumpMap: world.quality === 'high' ? groundGrain : null, bumpScale: .042, vertexColors: true });
  const land = new Mesh(geometry, ground);
  land.receiveShadow = true;
  surface.add(land);

  const edge: number[] = [];
  for (let i = 0; i < divisions; i++) edge.push(i);
  for (let j = 0; j < divisions; j++) edge.push(j * stride + divisions);
  for (let i = divisions; i > 0; i--) edge.push(divisions * stride + i);
  for (let j = divisions; j > 0; j--) edge.push(j * stride);
  const surround = new BufferGeometry();
  const distant: number[] = [], distantColors: number[] = [], distantUv: number[] = [], distantFaces: number[] = [];
  const forms = theme === 'alpine' || theme === 'snow' || theme === 'canyon' ? 148 : 43;
  for (let ring = 0; ring < 4; ring++) for (const [k, source] of edge.entries()) {
    const x = vertices[source * 3], z = vertices[source * 3 + 2];
    const spread = [1, 1.23, 1.67, 2.32][ring];
    const px = board[0] + (x - board[0]) * spread, pz = board[1] + (z - board[1]) * spread;
    const theta = k / edge.length * Math.PI * 2;
    const shape = (.5 + .5 * Math.cos(theta * 7 + board[0] * .08)) ** 1.5;
    const dy = ring === 0 ? height[source] : ring === 3 ? -14 : forms * (ring === 1 ? .19 : .9)
      * shape * world.terrain / 100;
    distant.push(px, floor + .012 + dy, pz);
    if (ring === 0) distantColors.push(...colors.slice(source * 3, source * 3 + 3));
    else {
      color.copy(low).lerp(rock, Math.min(.62, dy / 80)).lerp(high, ring * .11);
      distantColors.push(color.r, color.g, color.b);
    }
    distantUv.push(px / 7, pz / 7);
    if (ring > 0) {
      const at = ring * edge.length + k, before = at - edge.length;
      const offset = k + 1 === edge.length ? 1 - edge.length : 1;
      distantFaces.push(before, before + offset, at, before + offset, at + offset, at);
    }
  }
  surround.setAttribute('position', new Float32BufferAttribute(distant, 3));
  surround.setAttribute('color', new Float32BufferAttribute(distantColors, 3));
  surround.setAttribute('uv', new Float32BufferAttribute(distantUv, 2));
  surround.setIndex(distantFaces);
  surround.computeVertexNormals();
  surface.add(new Mesh(surround, ground));

  const waterTime = { value: 0 };
  const flow = new ShaderMaterial({
    uniforms: { uTime: waterTime, deep: { value: new Color(0x244963) }, foam: { value: new Color(0x81b3bc) } },
    vertexShader: `
      varying vec3 waterPoint;
      void main() {
        waterPoint = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 deep, foam;
      varying vec3 waterPoint;
      void main() {
        vec2 p = waterPoint.xz;
        vec3 view = normalize(cameraPosition - waterPoint);
        float a = p.x*.9 + p.y*.31 + uTime*1.6;
        float b = p.y*.51 - p.x*.29 - uTime*2.7;
        vec3 normal = normalize(vec3(.055*cos(a),1.0,.045*cos(b)));
        float fresnel = pow(1.0 - max(0.0, dot(view, normal)), 4.0);
        float glint = pow(max(0.0, dot(reflect(-normalize(vec3(-.55,1.0,.36)),normal),view)), 36.0);
        gl_FragColor = vec4(mix(deep, foam, .22 + .56 * fresnel) + glint * .29, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const river = new BufferGeometry();
  const wet: number[] = [], faces: number[] = [];
  for (const [i, point] of field.river.entries()) {
    const previous = field.river[Math.max(0, i - 1)], next = field.river[Math.min(field.river.length - 1, i + 1)];
    const dx = next.x - previous.x, dz = next.z - previous.z;
    const length = Math.hypot(dx, dz) || 1;
    const width = Math.min(1, i / 2, (field.river.length - 1 - i) / 2) * (4 + Math.sin(i / 5));
    for (const sign of [-1, 1]) wet.push(point.x + sign * dz / length * width, floor + .20, point.z - sign * dx / length * width);
    if (i) faces.push(2 * i - 2, 2 * i, 2 * i - 1, 2 * i - 1, 2 * i, 2 * i + 1);
  }
  if (wet.length) {
    river.setAttribute('position', new Float32BufferAttribute(wet, 3));
    river.setIndex(faces);
    surface.add(new Mesh(river, flow));
  }
  return {
    surface, heightAt: field.heightAt, hasWater: wet.length > 0,
    setTime(time: number) { waterTime.value = time; },
    dispose() {
      surface.removeFromParent();
      geometry.dispose(); surround.dispose(); ground.dispose(); river.dispose(); flow.dispose();
    },
  };
}
