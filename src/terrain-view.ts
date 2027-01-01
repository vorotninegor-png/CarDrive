/// <reference types="vite/client" />
import { biomeSampler, habitat, type BiomePlan } from './biomes';
import {
  BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Vector3,
} from 'three';
import type { Network } from './network';
import AtlasWorker from './atlas-worker?worker&inline';
import { landscapeTextures, landscapePixels } from './landscape-textures';
import { fade, landform } from './landform';
import type { Kind } from './track';
import { buildTerrain, readTerrain, terrainInput, type TerrainData } from './terrain-field';
import TerrainWorker from './terrain-worker?worker&inline';
import type { Theme, WorldSettings } from './world-layout';
import { worldEffect, level, worldTier, randomWorld } from './world-layout';
import { landscapeNoise } from './terrain-noise';
import { waterView } from './water-view';
import { landscapeBridges } from './landscape-bridges';
import { roadbedSections } from './terrain-roadbed';

import { terrainLod } from './graphics-budget';
const size = 48;
const baseStep = 4;
const clamp = (n: number) => Math.min(1, Math.max(0, n));
type FrameLight = Parameters<ReturnType<typeof waterView>['update']>[0];

const dry = new Set<Theme>(['canyon', 'desert']);
let atlas: ReturnType<typeof landscapeTextures> | undefined;
let previewAtlas: ReturnType<typeof landscapeTextures> | undefined;
let upgrade: Promise<ReturnType<typeof landscapeTextures>> | undefined;
function streamAtlas() {
  return upgrade ??= new Promise(resolve=>{
    let worker: Worker | undefined;
    const finish = (pixels:ReturnType<typeof landscapePixels>)=>{
      worker?.terminate();
      atlas=landscapeTextures(pixels);
      resolve(atlas);
    };
    try {
      worker=new AtlasWorker();
      worker.onmessage=event=>finish(event.data);
      worker.onerror=event=>{event.preventDefault();finish(landscapePixels());};
      worker.postMessage(null);
    } catch { finish(landscapePixels()); }
  });
}
const terrainCache = new WeakMap<Network, { key: string; data: TerrainData }>();
function terrainMaterial(tier: number, theme: Theme, cloudOffset: { value: number }, cloudStrength: { value: number }, valleyMist: { value: number }, solar: { value: Vector3 }) {
  const material = new MeshStandardMaterial({ roughness: .91, vertexColors: true });
  if (tier === 0) return material;
  const maps = tier>1 && atlas ? atlas : (previewAtlas ??= landscapeTextures(landscapePixels(64)));
  const albedoAtlas={value:maps.color},normalAtlas={value:maps.normal};
  if (tier>1 && !atlas) void streamAtlas().then(full=>{
    albedoAtlas.value=full.color;
    normalAtlas.value=full.normal;
  });
  material.onBeforeCompile = shader => {
    shader.uniforms.albedoAtlas = albedoAtlas;
    shader.uniforms.normalAtlas = normalAtlas;
    shader.uniforms.arid = { value: dry.has(theme) ? 1 : 0 };
    shader.uniforms.redStone = { value: theme === 'canyon' ? 1 : 0 };
    shader.uniforms.cloudOffset = cloudOffset;
    shader.uniforms.cloudStrength = cloudStrength;
    shader.uniforms.valleyMist = valleyMist;
    shader.uniforms.uSolar = solar;
    shader.vertexShader = 'attribute vec4 geology;\nvarying vec4 terrainLayer;\nvarying vec3 terrainPoint;\n' + shader.vertexShader.replace(
      '#include <worldpos_vertex>', '#include <worldpos_vertex>\nterrainPoint = (modelMatrix * vec4(transformed, 1.0)).xyz;\nterrainLayer = geology;');
    shader.fragmentShader = `
      varying vec3 terrainPoint;
      varying vec4 terrainLayer;
      uniform sampler2D albedoAtlas, normalAtlas;
      uniform vec3 uSolar;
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
      vec3 weights = abs(inverseTransformDirection(normalize(vNormal), viewMatrix));
      weights = pow(weights, vec3(4.0));
      weights /= max(.001, weights.x + weights.y + weights.z);
      float distanceFade = 1.0-smoothstep(220.0,1650.0,distance(cameraPosition,terrainPoint));
      float exposure = clamp(max(terrainLayer.x,(1.0-weights.y)*.65),0.0,1.0);
      float roadVerge = max(0.0,terrainLayer.w);
      float sandMix = max(arid, smoothstep(.015,.70,-terrainLayer.w));
      float baseLayer = arid > .5 ? 4.0 : 0.0;
      float upperLayer = exposure > .39 ? 2.0 : roadVerge > .28 ? 3.0
        : terrainLayer.y < .33 && arid < .5 ? 1.0 : terrainLayer.y > .65 && arid < .5 ? 6.0 : 7.0;
      vec3 worldPos = terrainPoint*.218;
      vec2 warp = vec2(sin(terrainPoint.z*.111+sin(terrainPoint.x*.071)),sin(terrainPoint.x*.107+sin(terrainPoint.z*.054)));
      worldPos.xz += warp*.29;
      vec4 lower = layeredMap(albedoAtlas,baseLayer,worldPos,weights);
      vec4 upper = layeredMap(albedoAtlas,upperLayer,worldPos*1.17+3.16,weights);
      if (sandMix>.01 && arid<.5) lower=mix(lower,layeredMap(albedoAtlas,4.,worldPos,weights),sandMix);
      vec4 fineA = layeredMap(normalAtlas,baseLayer,worldPos,weights);
      vec4 fineB = layeredMap(normalAtlas,upperLayer,worldPos*1.17+3.16,weights);
      vec4 mapA = vec4(fineA.ba,lower.a,1.);
      vec4 mapB = vec4(fineB.ba,upper.a,1.);
      float moistureBand = max((1.0-smoothstep(.07,.35,terrainLayer.y)), smoothstep(.70,.96,terrainLayer.y))*.42;
      float source = max(max(exposure*.99, roadVerge*.76), moistureBand);
      float splat = smoothstep(.16,.84,source + (mapB.b-mapA.b)*.26);
      vec4 pbr = mix(mapA,mapB,splat);
      vec3 textureColor = mix(lower.rgb, upper.rgb, splat);
      vec3 outcrop = layeredMap(albedoAtlas,2.0,worldPos*.115+warp.x*.033,weights).rgb;
      float wetness = smoothstep(.61,.96,terrainLayer.y)*(1.0-terrainLayer.z);
      float closeDetail = 1.-smoothstep(65.,380.,length(vViewPosition));
      textureColor *= mix(vec3(1.),clamp(outcrop*5.6+.19,vec3(.53),vec3(1.55)),(.09+exposure*.32)*closeDetail);
      textureColor *= 1.0-wetness*.24;
      if (terrainLayer.z>.015) {
        float frost=smoothstep(.02,.87,terrainLayer.z);
        textureColor=mix(textureColor,layeredMap(albedoAtlas,5.,worldPos*1.29,weights).rgb,frost);
      }
      vec3 tinted = mix(diffuseColor.rgb, textureColor * (.76 + diffuseColor.rgb*.96), .19 + distanceFade*.52 + closeDetail*.19);
      vec2 c = terrainPoint.xz*.0023 + vec2(cloudOffset*.0028,cloudOffset*.0013);
      float cloudShade = smoothstep(.10,.59,sin(c.x+sin(c.y*1.3))*sin(c.y-.7*sin(c.x*.91)));
      float strata = .5 + .5*sin(terrainPoint.y*.24 + terrainPoint.x*.017 + terrainPoint.z*.012 + outcrop.r*5.8 + warp.x*.47);
      tinted *= mix(vec3(1.0), mix(vec3(.91,.67,.49),vec3(1.35,.90,.64),strata), redStone*exposure*.68);
      diffuseColor.rgb = tinted * (.91+.09*pbr.g) * (1.0-cloudShade*cloudStrength);
    `).replace('#include <roughnessmap_fragment>',
      '#include <roughnessmap_fragment>\nroughnessFactor = clamp(pbr.r+.06-wetness*.23,.39,1.0);')
      .replace('#include <normal_fragment_maps>', tier < 2 ? '#include <normal_fragment_maps>' : `
      #include <normal_fragment_maps>
      vec3 dpdx = dFdx(vViewPosition), dpdy = dFdy(vViewPosition);
      vec3 dx = cross(dpdy, normal), dy = cross(normal, dpdx);
      float det = dot(dpdx, dx);
      vec2 microNormal = (mix(fineA.xy,fineB.xy,splat)*2.0-1.0) * distanceFade*closeDetail*.19;
      float fine = pbr.b*distanceFade*.008;
      normal = normalize(max(.0000001, abs(det))*normal
        + sign(det)*((dFdx(fine)+microNormal.x*length(dpdx))*dx + (dFdy(fine)+microNormal.y*length(dpdy))*dy));
      `).replace('#include <fog_fragment>', `
      #include <fog_fragment>
      #ifdef USE_FOG
        if (valleyMist > 0.00001) {
          float path = min(1700.0, distance(cameraPosition, terrainPoint)), density = 0.0;
          float lightPath=0.;
          for (int i = 0; i < 7; i++) {
            float t = (float(i)+.5)/7.;
            vec3 samplePoint=mix(cameraPosition,terrainPoint,t);
            float localDensity=exp(-max(0.,samplePoint.y)*.016)/7.;
            vec2 ray=(samplePoint.xz-uSolar.xz*samplePoint.y/max(.13,uSolar.y))*.023+cloudOffset*.009;
            float shaft=smoothstep(.24,.76,sin(ray.x)*cos(ray.y+sin(ray.x*.7)));
            density+=localDensity;
            lightPath+=localDensity*shaft;
          }
          float phase=pow(max(0.,dot(normalize(terrainPoint-cameraPosition),uSolar)),6.);
          vec3 veil=fogColor+vec3(1.,.87,.61)*phase*lightPath*cloudStrength*3.4;
          gl_FragColor.rgb = mix(gl_FragColor.rgb, veil, 1.0-exp(-valleyMist*path*density));
        }
      #endif
      `);
  };
  material.customProgramCacheKey = () => 'landscape-atlas-' + (tier >= 2 ? 'normal' : 'flat');
  return material;
}

function buildView(data: TerrainData, network: Network, world: WorldSettings, theme: Theme, board: [number, number],
  floor: number, groundColor: number, group: Group, kinds: readonly Kind[], plan?: BiomePlan) {
  const field = readTerrain(data);
  const tier = worldTier(world.quality);
  const detailTier = level(world, 'groundDetail');
  const textureTier = world.textureDetail === undefined ? tier : Math.round(world.textureDetail / 20);
  const cloudOffset = { value: 0 }, cloudStrength = { value: 0 }, valleyMist = { value: 0 };
  const solar = {value:new Vector3()};
  const ground = terrainMaterial(textureTier, theme, cloudOffset, cloudStrength, valleyMist, solar);
  const bridges = landscapeBridges(network, kinds, (x, z) => floor + field.heightAt(x, z));
  if (bridges.spans) group.add(bridges.mesh);
  const water = waterView(data, floor, level(world, 'waterDetail'), level(world, 'reflectionDetail'));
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

  const biomeAt = plan && biomeSampler(plan);
  const biomeColors = plan?.sites.map(site=>new Color(habitat[site.type].color));
  const mixedColor = new Color();
  function paint(x: number, z: number, y: number, slope: number, concavity: number, geology: number[], verge = 0) {
    const patch = clamp(.5 + noise.fractal(x / 84, z / 84) * 1.24);
    let moisture = clamp((world.weather === 'rain' ? .80 : .55) + .28 * (1-fade(y/4)) + noise.simplex(x / 128 + 13, z / 106) * .46 - y * .005);
    let stone = clamp((slope - (dry.has(theme) ? .18 : .28)) * 1.85);
    const settled = theme === 'snow' ? (1 - fade((slope - .34)/.42)) * (.56 + .34 * moisture) : 0;
    let snowCover = Math.max(settled, clamp((y - data.snowline) / 34 + patch * .37 - slope * .35));
    let beach = theme === 'coast' && y < 5
      ? 1 - fade(Math.abs(native.shore(z-board[1])+board[0]-x)/56) : 0;
    if (biomeAt && biomeColors && plan) {
      const weights=biomeAt(x,z);
      let wet=0,scree=0,frost=0,sand=0;
      mixedColor.setRGB(0,0,0);
      for(let i=0;i<weights.length;i++){
        const kind = plan.sites[i].type, weight=weights[i], climate=habitat[kind];
        const tint=biomeColors[i];
        mixedColor.r+=tint.r*weight;
        mixedColor.g+=tint.g*weight;
        mixedColor.b+=tint.b*weight;
        wet+=climate.damp*weight;
        scree+=climate.stone*weight;
        frost+=climate.snow*weight;
        sand+=(kind==='canyon' ? 1 : 0)*weight;
      }
      moisture=clamp(moisture*.48+wet*.52);
      stone=clamp(stone*.79+scree*fade((slope+.13)*1.4)*.53);
      snowCover=clamp(Math.max(snowCover*fade((y-48)/120),frost)*(1-.52*fade(slope))* (.67+.31*patch));
      beach=Math.max(beach,sand*fade((.56-slope)/.42)*(1-verge));
      geology.push(stone,moisture,snowCover,verge-beach);
      return color.copy(mixedColor).lerp(moss,patch*.30*(1-sand)).lerp(sediments,(1-moisture)*.24*(1-sand))
        .lerp(rock,stone*.59*(1-.68*sand)).lerp(snow,snowCover*.91)
        .multiplyScalar(clamp(.88+patch*.17+concavity*.022));
    }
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
  function* section(cell: Tile, lod: number, morphFrom?: number) {
    const x0 = left + cell.col * size * step, z0 = near + cell.row * size * step;
    const slices = size / lod, width = slices + 1;
    const positions: number[] = [], colors: number[] = [], faces: number[] = [], normals: number[] = [], geology: number[] = [];
    function border(axis: number, fixed: number, vertical: boolean) {
      // Neighbouring LODs share this line, so changing one tile never opens a seam.
      const outer = vertical ? fixed === left || fixed === left + data.size : fixed === near || fixed === near + data.size;
      const unit = (outer ? baseStep : 1) * step;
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
      const y = heightAt(x,z);
      const rim = Math.min(x-x0,z-z0,x0+size*step-x,z0+size*step-z);
      const verge = fade((roadAt(x,z)-6)/13) * fade(rim/9) * fade((y-1.3)/3);
      if (!verge) return y;
      const ridge = noise.perlin(x*.126, z*.13);
      const scree = noise.perlin(x*.37, z*.36);
      return y + (ridge*.56 + scree*.21 + (unit <= .25 ? noise.perlin(x*.85,z*.81)*.09 : 0))*verge;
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
    function vertex(x: number, z: number) {
      const elevation = rendered(x, z, lod);
      if (morphFrom !== undefined) {
        const boundary = x===x0 || z===z0 || x===x0+size*step || z===z0+size*step;
        const origin = boundary ? elevation : previousSurface(x,z,morphFrom);
        morph.push(x, floor + origin + .014, z);
      }
      const [a, b, c, d] = [heightAt(x - step, z), heightAt(x + step, z), heightAt(x, z - step), heightAt(x, z + step)];
      normal.set(a - b, step * 2, c - d).normalize();
      normals.push(normal.x, normal.y, normal.z);
      positions.push(x, floor + elevation + .014, z);
      const shade = paint(x, z, elevation, Math.hypot(a - b, c - d) / (step * 2), elevation - (a + b + c + d) / 4, geology, 1 - fade((roadAt(x, z) - 1.4) / 7));
      colors.push(shade.r, shade.g, shade.b);
      return positions.length / 3 - 1;
    }
    // Yield between blocks. The previous mesh stays on screen until its replacement is complete.
    for (let j = 0; j <= slices; j++) {
      const z = z0 + j * step * lod;
      for (let i = 0; i <= slices; i++) vertex(x0 + i * step * lod, z);
      if (j % Math.max(1, Math.floor(512 / width)) === 0) yield;
    }
    for (let j = 0; j < slices; j++) for (let i = 0; i < slices; i++) {
      const index = j * width + i;
      if (lod <= 1 || i && j && i < slices-1 && j < slices-1) {
        faces.push(index, index + width, index + 1, index + 1, index + width, index + width + 1);
        continue;
      }
      // Coarse cells sample every neighbour's boundary vertex instead of flattening a 35 m strip.
      const u = lod * step, x = x0+i*u, z = z0+j*u;
      const center = vertex(x+u/2,z+u/2);
      const edge = (start: number, end: number, split: boolean) => {
        let prev = start;
        for (let k = 1; split && k < lod; k++) {
          const a = k/lod;
          const mid = vertex(positions[3*start]*(1-a)+positions[3*end]*a,positions[3*start+2]*(1-a)+positions[3*end+2]*a);
          faces.push(center,prev,mid);
          prev = mid;
        }
        faces.push(center,prev,end);
      };
      edge(index,index+width,i===0);
      edge(index+width,index+width+1,j===slices-1);
      edge(index+width+1,index+1,i===slices-1);
      edge(index+1,index,j===0);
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
  const roadLod = detailTier >= 2 ? 1 : 2;
  for (const [index, cell] of cells.entries()) for (const _ of section(cell, trail.has(index) ? roadLod : baseStep)) { /* initial coverage */ }
  let building: Generator | undefined;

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
      solar.value.copy(light.direction);
      cloudOffset.value = light.time;
      cloudStrength.value = effects && worldEffect(world, 'clouds') ? light.daylight * .21 : 0;
      valleyMist.value = effects && worldEffect(world, 'volumetric') && !overview ? (world.weather === 'fog' ? .0032 : .00047) : 0;
      water.update(light, effects && worldEffect(world, 'reflections') && !overview && cameras.length === 1 && frameAverage < .028,
        effects && worldEffect(world, 'waves'));
      const detail = Math.max(0, detailTier - (frameAverage > .044 ? 1 : 0));
      if (++frameCount % 8 === 1 || previousDetail !== detail) {
        previousDetail = detail;
        for (const [index, cell] of cells.entries()) {
          const center = centers[index];
          const half = size * step / 2;
          const distance = Math.min(...cameras.map(camera => Math.hypot(
            Math.max(0, Math.abs(center.x-camera.x)-half), Math.max(0, Math.abs(center.z-camera.z)-half),
            camera.y-floor-heightAt(camera.x,camera.z))));
          cell.desired = terrainLod(detail, distance, trail.has(index) ? roadLod : baseStep, cameras.length);
        }
      }
      for (const cell of cells) {
        const transition = cell.transition;
        if (!transition || transition.frame < 0 || !cell.active?.morphTargetInfluences) continue;
        const t = fade(++transition.frame / 14);
        cell.active.morphTargetInfluences[0] = transition.fine ? 1 - t : t;
        if (transition.frame >= 14) {
          if (transition.fine) cell.transition = undefined;
          else if (!building) {
            transition.frame = -1;
            building = (function* () { yield* section(cell, transition.to); cell.transition = undefined; })();
          } else transition.frame = 13;
        }
      }
      const next = cells.find(cell => !cell.transition && cell.desired > 0 && cell.desired !== cell.lod);
      if (!building && next && (frameAverage < .046 || frameCount % 3 === 0)) {
        const to = next.desired < next.lod ? Math.max(next.desired, next.lod / 2) : Math.min(next.desired, next.lod * 2);
        const fine = to < next.lod;
        building = (function* () {
          yield* section(next, fine ? to : next.lod, fine ? next.lod : to);
          if (next.active?.morphTargetInfluences) next.active.morphTargetInfluences[0] = Number(fine);
          next.transition = { to, fine, frame: 0 };
        })();
      }
      const deadline = performance.now() + (frameAverage < .018 ? 3 : 1.6);
      while (building && performance.now() < deadline) if (building.next().done) building = undefined;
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
  floor: number, groundColor: number, kinds: readonly Kind[], extent: number, loaded: (terrain: ReturnType<typeof buildView>) => void, plan?: BiomePlan) {
  const surface = new Group();
  const cacheKey = JSON.stringify([world.seed, theme, world.terrain, board, floor, kinds, extent, plan]);
  let worker: Worker | undefined;
  let cancelled = false;
  let land: ReturnType<typeof buildView> | undefined;
  const finish = (data: TerrainData) => {
    worker?.terminate(); worker = undefined;
    if (cancelled || land) return;
    terrainCache.set(network, { key: cacheKey, data });
    land = buildView(data, network, world, theme, board, floor, groundColor, surface, kinds, plan);
    loaded(land);
  };
  const cached = terrainCache.get(network);
  if (cached?.key === cacheKey) queueMicrotask(() => finish(cached.data));
  else {
    const input = terrainInput(network, world, theme, board, floor, kinds, extent);
    input.biomes = plan;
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
