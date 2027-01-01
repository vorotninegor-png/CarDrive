/// <reference types="vite/client" />
import {
  BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Vector3,
} from 'three';
import type { Network } from './network';
import { surfaceGrain } from './surface-texture';
import { buildTerrain, readTerrain, terrainInput, type TerrainData } from './terrain-field';
import TerrainWorker from './terrain-worker?worker&inline';
import type { Theme, WorldSettings } from './world-layout';
import { worldEffect, worldTier, randomWorld } from './world-layout';
import { landscapeNoise } from './terrain-noise';
import { waterView } from './water-view';

const grain = surfaceGrain(133821, .87);
const tiles = 6;
const size = 48;
const baseStep = 4;
const clamp = (n: number) => Math.min(1, Math.max(0, n));
type FrameLight = Parameters<ReturnType<typeof waterView>['update']>[0];

const dry = new Set<Theme>(['canyon', 'desert', 'coast']);
function terrainMaterial(tier: number, cloudOffset: { value: number }, cloudStrength: { value: number }, valleyMist: { value: number }) {
  const material = new MeshStandardMaterial({ roughness: .91, vertexColors: true });
  if (tier === 0) return material;
  material.onBeforeCompile = shader => {
    shader.uniforms.terrainGrain = { value: grain };
    shader.uniforms.cloudOffset = cloudOffset;
    shader.uniforms.cloudStrength = cloudStrength;
    shader.uniforms.valleyMist = valleyMist;
    shader.vertexShader = 'varying vec3 terrainPoint;\n' + shader.vertexShader.replace('#include <worldpos_vertex>',
      '#include <worldpos_vertex>\nterrainPoint = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = 'varying vec3 terrainPoint;\nuniform sampler2D terrainGrain;\nuniform float cloudOffset, cloudStrength, valleyMist;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>', `
      #include <color_fragment>
      vec3 weights = abs(normalize(cross(dFdx(terrainPoint), dFdy(terrainPoint))));
      weights = pow(weights, vec3(3.0));
      weights /= max(.001, weights.x + weights.y + weights.z);
      float surfaceGrain = dot(weights, vec3(
        texture2D(terrainGrain, terrainPoint.zy*.21).r,
        texture2D(terrainGrain, terrainPoint.xz*.19).r,
        texture2D(terrainGrain, terrainPoint.xy*.21).r));
      float layering = sin(terrainPoint.y*1.17 + texture2D(terrainGrain, terrainPoint.xz*.041).r*3.4);
      float slopeDetail = (1.0-weights.y)*layering*.075;
      vec2 c = terrainPoint.xz*.0023 + vec2(cloudOffset*.0028,cloudOffset*.0013);
      float cloudShade = smoothstep(.10,.59,sin(c.x+sin(c.y*1.3))*sin(c.y-.7*sin(c.x*.91)));
      diffuseColor.rgb *= (.79 + surfaceGrain*.38 + slopeDetail)*(1.0-cloudShade*cloudStrength);
      `).replace('#include <roughnessmap_fragment>',
      '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor * (.78 + surfaceGrain*.28), .4, 1.0);')
      .replace('#include <normal_fragment_maps>', tier < 2 ? '#include <normal_fragment_maps>' : `
      #include <normal_fragment_maps>
      vec3 dpdx = dFdx(vViewPosition), dpdy = dFdy(vViewPosition);
      vec3 dx = cross(dpdy, normal), dy = cross(normal, dpdx);
      float det = dot(dpdx, dx);
      float fine = surfaceGrain*.009 + slopeDetail*.022;
      normal = normalize(max(.0000001, abs(det))*normal + sign(det)*(dFdx(fine)*dx + dFdy(fine)*dy));
      `).replace('#include <fog_fragment>', `
      #include <fog_fragment>
      #ifdef USE_FOG
        if (valleyMist > 0.00001) {
          float path = min(1700.0, distance(cameraPosition, terrainPoint));
          float density = 0.0;
          for (int i = 0; i < 4; i++) {
            float t = (float(i)+.5)*.25;
            float altitude = mix(cameraPosition.y, terrainPoint.y, t);
            density += exp(-max(0.0,altitude)*.023) * .25;
          }
          gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, 1.0-exp(-valleyMist*path*density));
        }
      #endif
      `);
  };
  material.customProgramCacheKey = () => 'terrain-triplanar-' + (tier >= 2 ? 'bump' : 'flat');
  return material;
}

function buildView(data: TerrainData, network: Network, world: WorldSettings, theme: Theme, board: [number, number],
  floor: number, groundColor: number, group: Group) {
  const field = readTerrain(data);
  const tier = worldTier(world.quality);
  const textureTier = world.textureDetail === undefined ? tier : Math.round(world.textureDetail / 20);
  const cloudOffset = { value: 0 }, cloudStrength = { value: 0 }, valleyMist = { value: 0 };
  const ground = terrainMaterial(textureTier, cloudOffset, cloudStrength, valleyMist);
  const water = waterView(data, floor, worldEffect(world, 'reflections') ? Math.max(4, tier) : Math.min(tier, 3));
  const forest = new Color(groundColor), moss = new Color(dry.has(theme) ? 0xbfa471 : 0x87915a);
  const sediments = new Color(dry.has(theme) ? 0xbb865b : 0x746753);
  const rock = new Color(dry.has(theme) ? 0xa57b60 : 0x8e8a82);
  const snow = new Color(0xe4edf1), shade = new Color(), color = new Color();
  const noise = landscapeNoise(Math.floor(randomWorld(world.seed + ':material')() * 2 ** 32));
  const { step, left, near, height, divisions, heightAt } = field;
  const stride = divisions + 1;
  const trail = new Set<number>();
  for (const point of network.base.points) {
    const x = Math.floor((point.position.x - left) / (size * step));
    const z = Math.floor((point.position.z - near) / (size * step));
    if (x >= 0 && x < tiles && z >= 0 && z < tiles) trail.add(z * tiles + x);
  }

  function paint(x: number, z: number, y: number, slope: number, concavity: number) {
    const patch = clamp(.5 + noise.fractal(x / 84, z / 84) * 1.24);
    const moisture = clamp(.58 + noise.simplex(x / 128 + 13, z / 106) * .46 - y * .005);
    const stone = clamp((slope - (dry.has(theme) ? .18 : .28)) * 1.85);
    const snowCover = clamp((y - data.snowline) / 34 + patch * .37 - slope * .35);
    return color.copy(forest).lerp(moss, patch * .62).lerp(sediments, (1 - moisture) * .5)
      .lerp(rock, stone).lerp(snow, snowCover * (theme === 'snow' ? .92 : .80))
      .multiplyScalar(clamp(.96 + concavity * .038 + patch * .12));
  }
  function geometry(positions: number[], colors: number[], faces: number[], normals?: number[]) {
    const mesh = new BufferGeometry();
    mesh.setAttribute('position', new Float32BufferAttribute(positions, 3));
    mesh.setAttribute('color', new Float32BufferAttribute(colors, 3));
    mesh.setIndex(faces);
    if (normals) mesh.setAttribute('normal', new Float32BufferAttribute(normals, 3));
    else mesh.computeVertexNormals();
    return mesh;
  }

  const cells: { col: number; row: number; active?: Mesh<BufferGeometry, MeshStandardMaterial>; lod: number; desired: number }[] = [];
  for (let row = 0; row < tiles; row++) for (let col = 0; col < tiles; col++) cells.push({ col, row, lod: NaN, desired: 0 });
  function section(cell: typeof cells[number], lod: number) {
    const x0 = left + cell.col * size * step, z0 = near + cell.row * size * step;
    const slices = size / lod, width = slices + 1;
    const positions: number[] = [], colors: number[] = [], faces: number[] = [], normals: number[] = [];
    function border(axis: number, fixed: number, vertical: boolean) {
      // Neighbouring LODs share this line, so changing one tile never opens a seam.
      const unit = baseStep * step;
      const offset = (axis - (vertical ? near : left)) / unit;
      const first = axis - unit * (offset - Math.floor(offset));
      const a = vertical ? heightAt(fixed, first) : heightAt(first, fixed);
      const b = vertical ? heightAt(fixed, first + unit) : heightAt(first + unit, fixed);
      return a + (b - a) * (axis - first) / unit;
    }
    const normal = new Vector3();
    for (let j = 0; j <= slices; j++) for (let i = 0; i <= slices; i++) {
      const x = x0 + i * step * lod, z = z0 + j * step * lod;
      const original = heightAt(x, z);
      const elevation = !i || i === slices ? border(z, x, true) : !j || j === slices ? border(x, z, false) : original;
      const [a, b, c, d] = [heightAt(x - step, z), heightAt(x + step, z), heightAt(x, z - step), heightAt(x, z + step)];
      normal.set(a - b, step * 2, c - d).normalize();
      normals.push(normal.x, normal.y, normal.z);
      positions.push(x, floor + elevation + .014, z);
      const shade = paint(x, z, elevation, Math.hypot(a - b, c - d) / (step * 2), elevation - (a + b + c + d) / 4);
      colors.push(shade.r, shade.g, shade.b);
      if (i < slices && j < slices) {
        const index = j * width + i;
        faces.push(index, index + width, index + 1, index + 1, index + width, index + width + 1);
      }
    }
    const land = new Mesh(geometry(positions, colors, faces, normals), ground);
    land.receiveShadow = true;
    if (cell.active) { cell.active.geometry.dispose(); cell.active.removeFromParent(); }
    cell.active = land; cell.lod = lod;
    group.add(land);
  }
  const roadLod = tier >= 2 ? 1 : 2;
  for (const [index, cell] of cells.entries()) section(cell, trail.has(index) ? roadLod : baseStep);

  const edge: number[] = [];
  for (let i = 0; i < divisions; i += baseStep) edge.push(i);
  for (let j = 0; j < divisions; j += baseStep) edge.push(j * stride + divisions);
  for (let i = divisions; i > 0; i -= baseStep) edge.push(divisions * stride + i);
  for (let j = divisions; j > 0; j -= baseStep) edge.push(j * stride);
  const distant: number[] = [], distantColors: number[] = [], distantFaces: number[] = [];
  const horizon = ['alpine', 'snow', 'canyon', 'tropical'].includes(theme) ? 510 : theme === 'desert' ? 135 : 220;
  const scales = Array.from({ length: 19 }, (_, i) => 1 + .092 * i);
  for (const [ring, spread] of scales.entries()) for (const [k, index] of edge.entries()) {
    const x = left + index % stride * step, z = near + Math.floor(index / stride) * step;
    const px = board[0] + (x - board[0]) * spread, pz = board[1] + (z - board[1]) * spread;
    const peaks = noise.ridge((px - left) / 432 + 31, (pz - near) / 448);
    const rolling = .40 + noise.fractal(px / 430, pz / 430);
    const inland = Math.min(1, ring / 4);
    const fadeOut = Math.min(1, (scales.length - 1 - ring) / 5);
    const farHeight = horizon * world.terrain / 100 * (peaks * .72 + rolling * .44) * fadeOut;
    const elevation = ring === 0 ? height[index] : height[index] * (1 - inland) + farHeight * inland;
    distant.push(px, floor + .014 + elevation, pz);
    shade.copy(paint(px, pz, elevation, ring ? Math.min(1, peaks) : 0, 0));
    distantColors.push(shade.r, shade.g, shade.b);
    if (ring) {
      const at = ring * edge.length + k, before = at - edge.length;
      const offset = k + 1 === edge.length ? 1 - edge.length : 1;
      distantFaces.push(before, before + offset, at, before + offset, at + offset, at);
    }
  }
  const surround = new Mesh(geometry(distant, distantColors, distantFaces), ground);
  group.add(surround, water.group);
  let frameCount = 0;
  let previousDetail = -1;
  const centers = cells.map(cell => new Vector3(left + (cell.col + .5) * size * step, floor, near + (cell.row + .5) * size * step));
  return {
    heightAt, field,
    update(cameras: Vector3[], light: FrameLight, frameAverage: number, overview: boolean, effects: boolean) {
      cloudOffset.value = light.time;
      cloudStrength.value = effects && worldEffect(world, 'clouds') ? light.daylight * .21 : 0;
      valleyMist.value = effects && tier >= 3 ? (world.weather === 'fog' ? .0032 : .00047) : 0;
      water.update(light, effects && worldEffect(world, 'reflections') && !overview && cameras.length === 1 && frameAverage < .028,
        effects && worldEffect(world, 'waves'));
      const detail = Math.max(0, tier - (frameAverage > .038 ? 2 : frameAverage > .026 ? 1 : 0));
      if (++frameCount % 8 === 1 || previousDetail !== detail) {
        previousDetail = detail;
        for (const [index, cell] of cells.entries()) {
          const center = centers[index];
          const distance = Math.min(...cameras.map(camera => Math.hypot(center.x - camera.x, center.z - camera.z)));
          const near = !overview && distance < (detail >= 4 ? 400 : 295) && detail > 0;
          cell.desired = near && detail === 5 && distance < 170 ? .5 : near && detail >= 2 ? 1
            : trail.has(index) ? roadLod : near || !overview && detail >= 3 && distance < 720 ? 2 : 4;
        }
      }
      const next = cells.find(cell => cell.desired > 0 && cell.desired !== cell.lod);
      if (next && (frameAverage < .046 || frameCount % 3 === 0)) section(next, next.desired);
    },
    dispose() {
      for (const tile of cells) tile.active?.geometry.dispose();
      surround.geometry.dispose();
      ground.dispose();
      water.dispose();
      group.clear();
    },
  };
}

export function terrainView(network: Network, world: WorldSettings, theme: Theme, board: [number, number],
  floor: number, groundColor: number, loaded: (terrain: ReturnType<typeof buildView>) => void) {
  const surface = new Group();
  const input = terrainInput(network, world, theme, board, floor);
  let worker: Worker | undefined;
  let cancelled = false;
  let land: ReturnType<typeof buildView> | undefined;
  const finish = (data: TerrainData) => {
    worker?.terminate(); worker = undefined;
    if (cancelled || land) return;
    land = buildView(data, network, world, theme, board, floor, groundColor, surface);
    loaded(land);
  };
  const recover = () => {
    if (!cancelled) finish(buildTerrain(input));
  };
  try {
    worker = new TerrainWorker();
    worker.onmessage = (event: MessageEvent<TerrainData>) => finish(event.data);
    worker.onerror = event => { event.preventDefault(); recover(); };
    worker.postMessage(input);
  } catch {
    setTimeout(recover, 0);
  }
  return { surface, update(cameras: Vector3[], light: FrameLight, frameAverage: number, overview: boolean, effects: boolean) {
    land?.update(cameras, light, frameAverage, overview, effects);
  }, dispose() {
    cancelled = true;
    worker?.terminate();
    land?.dispose();
    surface.removeFromParent();
  } };
}
