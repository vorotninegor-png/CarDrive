import {
  BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, ShaderMaterial,
} from 'three';
import type { Network } from './network';
import { terrainField } from './terrain-field';
import type { Theme, WorldSettings } from './world-layout';

export function terrainView(network: Network, world: WorldSettings, theme: Theme, board: [number, number],
  floor: number, groundColor: number) {
  const field = terrainField(network, world, theme, board);
  const surface = new Group();
  const { divisions, step, left, near, height } = field;
  const stride = divisions + 1;
  const vertices: number[] = [], colors: number[] = [], indices: number[] = [];
  const low = new Color(groundColor), high = low.clone().lerp(new Color(theme === 'canyon' ? 0xb86038 : 0xbac2bd), .36);
  const color = new Color();
  for (let j = 0; j <= divisions; j++) for (let i = 0; i <= divisions; i++) {
    const index = j * stride + i;
    const elevation = height[index];
    vertices.push(left + i * step, floor + elevation + .012, near + j * step);
    color.copy(low).lerp(high, Math.min(1, elevation / 18)).multiplyScalar(1 + .045 * Math.sin(i / 3) * Math.sin(j / 3));
    colors.push(color.r, color.g, color.b);
    if (i < divisions && j < divisions) indices.push(index, index + stride, index + 1, index + 1, index + stride, index + stride + 1);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const ground = new MeshStandardMaterial({ roughness: .94, vertexColors: true });
  surface.add(new Mesh(geometry, ground));

  const waterTime = { value: 0 };
  const flow = new ShaderMaterial({
    uniforms: { uTime: waterTime, deep: { value: new Color(0x244963) }, foam: { value: new Color(0x81b3bc) } },
    vertexShader: `
      varying vec2 positionOnRiver;
      void main() {
        positionOnRiver = position.xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 deep, foam;
      varying vec2 positionOnRiver;
      void main() {
        vec2 p = positionOnRiver;
        float ripples = sin(p.x*.9 + p.y*.31 + uTime*1.6) * sin(p.y*.51 - p.x*.29 - uTime*2.7);
        float glint = pow(max(0.0, ripples), 5.0);
        gl_FragColor = vec4(mix(deep, foam, .24 + .38 * glint), 1.0);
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
    surface, heightAt: field.heightAt,
    setTime(time: number) { waterTime.value = time; },
    dispose() {
      surface.removeFromParent();
      geometry.dispose(); ground.dispose(); river.dispose(); flow.dispose();
    },
  };
}
