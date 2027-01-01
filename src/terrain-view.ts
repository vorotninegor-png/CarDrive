/// <reference types="vite/client" />
import {
  BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Vector3,
} from 'three';
import type { Network } from './network';
import { landscapeTextures } from './landscape-textures';
import { fade, landform } from './landform';
import type { Kind } from './track';
import { buildTerrain, readTerrain, terrainInput, type TerrainData } from './terrain-field';
import TerrainWorker from './terrain-worker?worker&inline';
import type { Theme, WorldSettings } from './world-layout';
import { worldEffect, worldTier, randomWorld } from './world-layout';
import { landscapeNoise } from './terrain-noise';
import { waterView } from './water-view';
import { landscapeBridges } from './landscape-bridges';
import { roadbedSections } from './terrain-roadbed';

const size = 48;
const baseStep = 4;
const clamp = (n: number) => Math.min(1, Math.max(0, n));
type FrameLight = Parameters<ReturnType<typeof waterView>['update']>[0];

const dry = new Set<Theme>(['canyon', 'desert']);
let atlas: ReturnType<typeof landscapeTextures> | undefined;
const terrainCache = new WeakMap<Network, { key: string; data: TerrainData }>();
function terrainMaterial(tier: number, theme: Theme, cloudOffset: { value: number }, cloudStrength: { value: number }, valleyMist: { value: number }) {
  const material = new MeshStandardMaterial({ roughness: .91, vertexColors: true });
  if (tier === 0) return material;
  atlas ??= landscapeTextures();
  const maps = atlas;
  material.onBeforeCompile = shader => {
    shader.uniforms.albedoAtlas = { value: maps.color };
    shader.uniforms.surfaceAtlas = { value: maps.surface };
    shader.uniforms.normalAtlas = { value: maps.normal };
    shader.uniforms.arid = { value: dry.has(theme) ? 1 : 0 };
    shader.uniforms.redStone = { value: theme === 'canyon' ? 1 : 0 };
    shader.uniforms.cloudOffset = cloudOffset;
    shader.uniforms.cloudStrength = cloudStrength;
    shader.uniforms.valleyMist = valleyMist;
    shader.vertexShader = 'attribute vec4 geology;\nvarying vec4 terrainLayer;\nvarying vec3 terrainPoint;\n' + shader.vertexShader.replace(
      '#include <worldpos_vertex>', '#include <worldpos_vertex>\nterrainPoint = (modelMatrix * vec4(transformed, 1.0)).xyz;\nterrainLayer = geology;');
    shader.fragmentShader = `
      varying vec3 terrainPoint;
      varying vec4 terrainLayer;
      uniform sampler2D albedoAtlas, surfaceAtlas, normalAtlas;
      uniform float cloudOffset, cloudStrength, valleyMist, arid, redStone;
      vec4 terrainTexture(sampler2D atlas, float layer, vec2 uv) {
        vec2 cell = vec2(mod(layer,4.0), floor(layer/4.0));
        vec2 units = vec2(.25,.5);
        vec2 area = units * (256.0/288.0);
        vec2 wrapped = fract(uv);
        return textureGrad(atlas, cell * units + units*(16.0/288.0) + wrapped*area, dFdx(uv)*area, dFdy(uv)*area);
      }
      vec4 layeredMap(sampler2D atlas, float layer, vec3 point, vec3 weights) {
        vec4 horizontal = terrainTexture(atlas, layer, point.xz);
        if (weights.y > .97) return horizontal;
        return horizontal * weights.y + terrainTexture(atlas, layer, point.zy) * weights.x
          + terrainTexture(atlas, layer, point.xy) * weights.z;
      }
    ` + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec3 weights = abs(normalize(cross(dFdx(terrainPoint), dFdy(terrainPoint))));
      weights = pow(weights, vec3(4.0));
      weights /= max(.001, weights.x + weights.y + weights.z);
      float distanceFade = 1.0-smoothstep(220.0,1650.0,distance(cameraPosition,terrainPoint));
      float exposure = clamp(max(terrainLayer.x,(1.0-weights.y)*.65),0.0,1.0);
      float roadVerge = max(0.0,terrainLayer.w);
      float baseLayer = arid > .5 || terrainLayer.w < -.13 ? 4.0 : 0.0;
      float upperLayer = terrainLayer.z > .57 ? 5.0 : exposure > .39 ? 2.0 : roadVerge > .28 ? 3.0
        : terrainLayer.y < .33 && arid < .5 ? 1.0 : 7.0;
      vec3 worldPos = terrainPoint*.218;
      vec2 warp = vec2(sin(terrainPoint.z*.111+sin(terrainPoint.x*.071)),sin(terrainPoint.x*.107+sin(terrainPoint.z*.054)));
      worldPos.xz += warp*.29;
      vec4 lower = layeredMap(albedoAtlas,baseLayer,worldPos,weights);
      vec4 upper = layeredMap(albedoAtlas,upperLayer,worldPos*1.17+3.16,weights);
      vec4 mapA = terrainTexture(surfaceAtlas,baseLayer,worldPos.xz);
      vec4 mapB = terrainTexture(surfaceAtlas,upperLayer,worldPos.xz*1.17+3.16);
      float moistureBand = max((1.0-smoothstep(.07,.35,terrainLayer.y)), smoothstep(.70,.96,terrainLayer.y))*.42;
      float source = max(max(exposure*.99, roadVerge*.76), max(terrainLayer.z, moistureBand));
      float splat = smoothstep(.16,.84,source + (mapB.b-mapA.b)*.26);
      vec4 pbr = mix(mapA,mapB,splat);
      vec3 textureColor = mix(lower.rgb, upper.rgb, splat);
      vec3 tinted = mix(diffuseColor.rgb, textureColor * (.76 + diffuseColor.rgb*.96), .29 + distanceFade*.64);
      vec2 c = terrainPoint.xz*.0023 + vec2(cloudOffset*.0028,cloudOffset*.0013);
      float cloudShade = smoothstep(.10,.59,sin(c.x+sin(c.y*1.3))*sin(c.y-.7*sin(c.x*.91)));
      float strata = .5 + .5*sin(terrainPoint.y*.46 + terrainPoint.x*.017 + terrainPoint.z*.012 + mapB.b*.78);
      tinted *= mix(vec3(1.0), mix(vec3(.91,.67,.49),vec3(1.35,.90,.64),strata), redStone*exposure*.68);
      diffuseColor.rgb = tinted * (.91+.09*pbr.g) * (1.0-cloudShade*cloudStrength);
    `).replace('#include <roughnessmap_fragment>',
      '#include <roughnessmap_fragment>\nroughnessFactor = clamp(pbr.r+.10,.44,1.0);')
      .replace('#include <normal_fragment_maps>', tier < 2 ? '#include <normal_fragment_maps>' : `
      #include <normal_fragment_maps>
      vec3 dpdx = dFdx(vViewPosition), dpdy = dFdy(vViewPosition);
      vec3 dx = cross(dpdy, normal), dy = cross(normal, dpdx);
      float det = dot(dpdx, dx);
      vec3 fineA = terrainTexture(normalAtlas,baseLayer,worldPos.xz).xyz;
      vec3 fineB = terrainTexture(normalAtlas,upperLayer,worldPos.xz*1.17+3.16).xyz;
      vec2 microNormal = (mix(fineA.xy,fineB.xy,splat)*2.0-1.0) * distanceFade*.14;
      float fine = pbr.b*distanceFade*.008;
      normal = normalize(max(.0000001, abs(det))*normal
        + sign(det)*((dFdx(fine)+microNormal.x*length(dpdx))*dx + (dFdy(fine)+microNormal.y*length(dpdy))*dy));
      `).replace('#include <fog_fragment>', `
      #include <fog_fragment>
      #ifdef USE_FOG
        if (valleyMist > 0.00001) {
          float path = min(1700.0, distance(cameraPosition, terrainPoint)), density = 0.0;
          for (int i = 0; i < 4; i++) {
            float t = (float(i)+.5)*.25;
            density += exp(-max(0.0,mix(cameraPosition.y, terrainPoint.y, t))*.023)*.25;
          }
          gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, 1.0-exp(-valleyMist*path*density));
        }
      #endif
      `);
  };
  material.customProgramCacheKey = () => 'landscape-atlas-' + (tier >= 2 ? 'normal' : 'flat');
  return material;
}

function buildView(data: TerrainData, network: Network, world: WorldSettings, theme: Theme, board: [number, number],
  floor: number, groundColor: number, group: Group, kinds: readonly Kind[]) {
  const field = readTerrain(data);
  const tier = worldTier(world.quality);
  const textureTier = world.textureDetail === undefined ? tier : Math.round(world.textureDetail / 20);
  const cloudOffset = { value: 0 }, cloudStrength = { value: 0 }, valleyMist = { value: 0 };
  const ground = terrainMaterial(textureTier, theme, cloudOffset, cloudStrength, valleyMist);
  const bridges = landscapeBridges(network, kinds, (x, z) => floor + field.heightAt(x, z));
  if (bridges.spans) group.add(bridges.mesh);
  const water = waterView(data, floor, worldEffect(world, 'reflections') ? Math.max(4, tier) : Math.min(tier, 3));
  const forest = new Color(groundColor), moss = new Color(dry.has(theme) ? 0xbfa471 : 0x87915a);
  const sediments = new Color(dry.has(theme) ? 0xbb865b : 0x746753);
  const rock = new Color(dry.has(theme) ? 0xa57b60 : 0x8e8a82);
  const snow = new Color(0xe4edf1), shade = new Color(), color = new Color();
  const noise = landscapeNoise(Math.floor(randomWorld(world.seed + ':material')() * 2 ** 32));
  const native = landform(world.seed, theme, world.terrain, board, data.size);
  const { step, left, near, height, divisions, heightAt, roadAt } = field;
  const tiles = divisions / size;
  const stride = divisions + 1;
  const trail = new Set<number>();
  for (const position of [...network.base.points.map(point => point.position), ...data.river, ...(data.dryRiver ?? []), ...(data.ocean?.coast ?? []), ...(data.stream ?? []), ...(data.lake ? [data.lake] : [])]) {
    const point = { position };
    const x = Math.floor((point.position.x - left) / (size * step));
    const z = Math.floor((point.position.z - near) / (size * step));
    if (x >= 0 && x < tiles && z >= 0 && z < tiles) trail.add(z * tiles + x);
  }

  function paint(x: number, z: number, y: number, slope: number, concavity: number, geology: number[], verge = 0) {
    const patch = clamp(.5 + noise.fractal(x / 84, z / 84) * 1.24);
    const moisture = clamp(.58 + noise.simplex(x / 128 + 13, z / 106) * .46 - y * .005);
    const stone = clamp((slope - (dry.has(theme) ? .18 : .28)) * 1.85);
    const settled = theme === 'snow' ? (1 - fade((slope - .34)/.42)) * (.56 + .34 * moisture) : 0;
    const snowCover = Math.max(settled, clamp((y - data.snowline) / 34 + patch * .37 - slope * .35));
    const beach = theme === 'coast' && y < 5
      ? 1 - fade(Math.abs(native.shore(z-board[1])+board[0]-x)/56) : 0;
    geology.push(stone, moisture, snowCover, beach > .10 ? -beach : verge);
    return color.copy(forest).lerp(moss, patch * .62).lerp(sediments, (1 - moisture) * .5)
      .lerp(rock, stone).lerp(snow, snowCover * (theme === 'snow' ? .92 : .80))
      .multiplyScalar(clamp(.96 + concavity * .038 + patch * .12));
  }
  function geometry(positions: number[], colors: number[], faces: number[], geology: number[], normals?: number[]) {
    const mesh = new BufferGeometry();
    mesh.setAttribute('position', new Float32BufferAttribute(positions, 3));
    mesh.setAttribute('color', new Float32BufferAttribute(colors, 3));
    mesh.setAttribute('geology', new Float32BufferAttribute(geology, 4));
    mesh.setIndex(faces);
    if (normals) mesh.setAttribute('normal', new Float32BufferAttribute(normals, 3));
    else mesh.computeVertexNormals();
    return mesh;
  }

  type Tile = { col: number; row: number; active?: Mesh<BufferGeometry, MeshStandardMaterial>; lod: number; desired: number;
    transition?: { to: number; frame: number; fine: boolean } };
  const cells: Tile[] = [];
  for (let row = 0; row < tiles; row++) for (let col = 0; col < tiles; col++) cells.push({ col, row, lod: NaN, desired: 0 });
  function section(cell: Tile, lod: number, morphFrom?: number) {
    const x0 = left + cell.col * size * step, z0 = near + cell.row * size * step;
    const slices = size / lod, width = slices + 1;
    const positions: number[] = [], colors: number[] = [], faces: number[] = [], normals: number[] = [], geology: number[] = [];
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
    const morph: number[] = [];
    function rendered(x: number, z: number, unit: number) {
      if (x === x0 || x === x0 + size * step) return border(z, x, true);
      if (z === z0 || z === z0 + size * step) return border(x, z, false);
      if (unit >= 1) return heightAt(x, z);
      const verge = fade((roadAt(x, z) - 13) / 22);
      return heightAt(x, z) + noise.perlin(x*.37, z*.36)*.65*verge;
    }
    function previousSurface(x: number, z: number, level: number) {
      const interval = level * step;
      const col = Math.min(size / level - 1, Math.floor((x - x0) / interval));
      const row = Math.min(size / level - 1, Math.floor((z - z0) / interval));
      const sx = x0 + col * interval, sz = z0 + row * interval;
      const u = (x - sx) / interval, v = (z - sz) / interval;
      const b = rendered(sx + interval, sz, level), c = rendered(sx, sz + interval, level);
      return u + v < 1 ? rendered(sx, sz, level) * (1 - u - v) + b * u + c * v
        : rendered(sx + interval, sz + interval, level) * (u + v - 1) + b * (1 - v) + c * (1 - u);
    }
    for (let j = 0; j <= slices; j++) for (let i = 0; i <= slices; i++) {
      const x = x0 + i * step * lod, z = z0 + j * step * lod;
      const elevation = rendered(x, z, lod);
      if (morphFrom !== undefined) morph.push(x, floor + previousSurface(x, z, morphFrom) + .014, z);
      const [a, b, c, d] = [heightAt(x - step, z), heightAt(x + step, z), heightAt(x, z - step), heightAt(x, z + step)];
      normal.set(a - b, step * 2, c - d).normalize();
      normals.push(normal.x, normal.y, normal.z);
      positions.push(x, floor + elevation + .014, z);
      const shade = paint(x, z, elevation, Math.hypot(a - b, c - d) / (step * 2), elevation - (a + b + c + d) / 4, geology, 1 - fade((roadAt(x, z) - 1.4) / 7));
      colors.push(shade.r, shade.g, shade.b);
      if (i < slices && j < slices) {
        const index = j * width + i;
        faces.push(index, index + width, index + 1, index + 1, index + width, index + width + 1);
      }
    }
    const surface = geometry(positions, colors, faces, geology, normals);
    if (morph.length) surface.morphAttributes.position = [new Float32BufferAttribute(morph, 3)];
    const land = new Mesh(surface, ground);
    land.receiveShadow = true;
    if (cell.active) { cell.active.geometry.dispose(); cell.active.removeFromParent(); }
    cell.active = land; cell.lod = lod;
    group.add(land);
  }
  const bedPositions: number[] = [], bedColors: number[] = [], bedFaces: number[] = [], bedLayers: number[] = [];
  for (const section of roadbedSections(network, kinds, (x, z) => floor + heightAt(x, z))) {
    for (const [i, row] of section.entries()) {
      const first = bedPositions.length / 3;
      for (const [j, point] of [row.leftBase, row.left, row.right, row.rightBase].entries()) {
        bedPositions.push(point.x, point.y, point.z);
        bedColors.push(.26, .225, .177);
        bedLayers.push(.13, .52, 0, j === 0 || j === 3 ? .49 : .96);
      }
      if (!i) continue;
      for (let j = 0; j < 3; j++) {
        const at = first + j;
        bedFaces.push(at - 4, at, at - 3, at - 3, at, at + 1);
      }
    }
  }
  const bed = new Mesh(geometry(bedPositions, bedColors, bedFaces, bedLayers), ground);
  bed.receiveShadow = true;
  if (bedFaces.length) group.add(bed);
  const roadLod = tier >= 2 ? 1 : 2;
  for (const [index, cell] of cells.entries()) section(cell, trail.has(index) ? roadLod : baseStep);

  const edge: number[] = [];
  for (let i = 0; i < divisions; i += baseStep) edge.push(i);
  for (let j = 0; j < divisions; j += baseStep) edge.push(j * stride + divisions);
  for (let i = divisions; i > 0; i -= baseStep) edge.push(divisions * stride + i);
  for (let j = divisions; j > 0; j -= baseStep) edge.push(j * stride);
  const distant: number[] = [], distantColors: number[] = [], distantFaces: number[] = [], distantGeology: number[] = [];
  const scales = Array.from({ length: 19 }, (_, i) => 1 + .092 * i);
  for (const [ring, spread] of scales.entries()) for (const [k, index] of edge.entries()) {
    const x = left + index % stride * step, z = near + Math.floor(index / stride) * step;
    const px = board[0] + (x - board[0]) * spread, pz = board[1] + (z - board[1]) * spread;
    const inland = fade(ring / 4);
    const farHeight = native.height(px, pz);
    const elevation = ring === 0 ? height[index] : height[index] * (1 - inland) + farHeight * inland;
    const slope = Math.hypot(native.height(px + 18, pz) - farHeight, native.height(px, pz + 18) - farHeight) / 18;
    distant.push(px, floor + .014 + elevation, pz);
    shade.copy(paint(px, pz, elevation, slope, 0, distantGeology));
    distantColors.push(shade.r, shade.g, shade.b);
    if (ring) {
      const at = ring * edge.length + k, before = at - edge.length;
      const offset = k + 1 === edge.length ? 1 - edge.length : 1;
      distantFaces.push(before, before + offset, at, before + offset, at + offset, at);
    }
  }
  const surround = new Mesh(geometry(distant, distantColors, distantFaces, distantGeology), ground);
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
          cell.desired = near && cameras.length === 1 && detail === 5 && distance < 107 ? .25
            : near && detail >= 4 && distance < 198 ? .5 : near && detail >= 2 ? 1
            : trail.has(index) ? roadLod : near || !overview && detail >= 3 && distance < 720 ? 2 : 4;
        }
      }
      for (const cell of cells) {
        const transition = cell.transition;
        if (!transition || !cell.active?.morphTargetInfluences) continue;
        const t = fade(++transition.frame / 14);
        cell.active.morphTargetInfluences[0] = transition.fine ? 1 - t : t;
        if (transition.frame >= 14) {
          if (!transition.fine) section(cell, transition.to);
          cell.transition = undefined;
        }
      }
      const next = cells.find(cell => !cell.transition && cell.desired > 0 && cell.desired !== cell.lod);
      if (next && (frameAverage < .046 || frameCount % 3 === 0)) {
        const to = next.desired < next.lod ? Math.max(next.desired, next.lod / 2) : Math.min(next.desired, next.lod * 2);
        const fine = to < next.lod;
        if (fine) section(next, to, next.lod);
        else section(next, next.lod, to);
        if (next.active?.morphTargetInfluences) next.active.morphTargetInfluences[0] = Number(fine);
        next.transition = { to, fine, frame: 0 };
      }
    },
    dispose() {
      for (const tile of cells) tile.active?.geometry.dispose();
      surround.geometry.dispose();
      bed.geometry.dispose();
      ground.dispose();
      water.dispose();
      bridges.dispose();
      group.clear();
    },
  };
}

export function terrainView(network: Network, world: WorldSettings, theme: Theme, board: [number, number],
  floor: number, groundColor: number, kinds: readonly Kind[], extent: number, loaded: (terrain: ReturnType<typeof buildView>) => void) {
  const surface = new Group();
  const cacheKey = JSON.stringify([world.seed, theme, world.terrain, board, floor, kinds, extent]);
  let worker: Worker | undefined;
  let cancelled = false;
  let land: ReturnType<typeof buildView> | undefined;
  const finish = (data: TerrainData) => {
    worker?.terminate(); worker = undefined;
    if (cancelled || land) return;
    terrainCache.set(network, { key: cacheKey, data });
    land = buildView(data, network, world, theme, board, floor, groundColor, surface, kinds);
    loaded(land);
  };
  const cached = terrainCache.get(network);
  if (cached?.key === cacheKey) queueMicrotask(() => finish(cached.data));
  else {
    const input = terrainInput(network, world, theme, board, floor, kinds, extent);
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
