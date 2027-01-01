import { defaultBiome, habitat, natureDefaults, planBiomes, type NatureSettings } from './biomes';
import { natureChunk, naturePlacement, type NaturalObject } from './nature-placement';
import { BOARD_SIZE, LEGACY_BOARD_SIZE } from './board';
import {
  BoxGeometry, BufferGeometry, CanvasTexture, CircleGeometry, Color, ConeGeometry, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group,
  IcosahedronGeometry, InstancedMesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PlaneGeometry, Points, PointsMaterial, SpotLight, SRGBColorSpace, Vector3,
} from 'three';
import { canopyGeometry, canopyMaterial, forestCanopy } from './forest-canopy';
import { naturalShapes } from './vegetation';
import { terrainView } from './terrain-view';
import type { Network } from './network';
import type { Layout } from './track';
import { clearance, randomWorld, worldObjects, worldTier, type DecorKind, type Decoration, type Theme } from './world-layout';

const ground: Record<Theme, number> = {
  empty: 0xdfd7ce, circuit: 0x6e7853, city: 0x29354a, alpine: 0x667759, canyon: 0xb68b60,
  snow: 0xb8c3c6, industrial: 0x77766c, forest: 0x68844b, conifer: 0x6b794b,
  plains: 0x8e9958, coast: 0x788749, tropical: 0x637f41, desert: 0xc3a478, random: 0xdfd7ce,
};
const shapes = { ...naturalShapes(), silhouette: canopyGeometry(), broadSilhouette: canopyGeometry(), palmSilhouette: canopyGeometry(), snowSilhouette: canopyGeometry(),
  block: new BoxGeometry(), cone: new ConeGeometry(.5, 1, 7), stone: new IcosahedronGeometry(.6, 0),
  pillar: new CylinderGeometry(.5, .5, 1, 10), boulder: new IcosahedronGeometry(.6, 1),
  lettering: new PlaneGeometry(1, 1),
  shadow: new CircleGeometry(.5, 12).rotateX(-Math.PI / 2),
};
type Primitive = [keyof typeof shapes, number, number, number, number, number, number, number];
const dark = 0x31343a;
function model(kind: DecorKind, theme: Theme, variant: boolean, low = false): Primitive[] {
  const foliage = theme === 'snow' ? 0xb3cbd3 : theme === 'canyon' ? 0xa39a50 : 0x567c45;
  switch (kind) {
    case 'tree': return [[low ? 'lowWood' : variant ? 'birchWood' : 'oakWood', variant ? 0xf1dfcb : 0xb9a382, 0, 0, 0, .78, 1, .78],
      [low ? 'lowLeaves' : variant ? 'birchLeaves' : 'oakLeaves', variant ? 0xabba76 : 0x92ad77, 0, 0, 0, .78, 1, .78]];
    case 'pine': return [[low ? 'lowPineWood' : variant ? 'firWood' : 'pineWood', 0xb6a58c, 0, 0, 0, .85, 1, .85],
      [low ? 'lowPineLeaves' : variant ? 'firLeaves' : 'pineLeaves', theme === 'snow' ? 0xc7d7d1 : 0x87977a, 0, 0, 0, .85, 1, .85]];
    case 'bush': return [['shrub', 0x9ca976, 0, 0, 0, 1.04, 1, 1]];
    case 'grass': return [['blades', theme === 'canyon' || theme === 'desert' ? 0xc5b36c : 0xabbc6c, 0, 0, 0, 1, 1, 1]];
    case 'fern': return [['fern', 0x9ca96d, 0, 0, 0, 1.14, 1, 1.14]];
    case 'reeds': return [['reeds', 0xaeb779, 0, -.07, 0, .82, 1, .82]];
    case 'flower': return [['pillar', foliage, 0, .26, 0, .08, .55, .08], ['bloom', variant ? 0xb291ff : 0xffcf61, 0, .55, 0, 1, 1, 1]];
    case 'rock': return [['rock', theme === 'canyon' ? 0xc29d82 : 0xb3ada2, 0, .23, 0, 1.15, .95, 1.12]];
    case 'ridge': return [['outcrop', theme === 'canyon' ? 0xd1a07e : 0xb2aba4, 0, 0, 0, 2.35, 2.6, 2.35]];
    case 'pond': return [['pillar', 0x477f97, 0, .03, 0, 24, .11, 19]];
    case 'building': return [['block', 0x394857, 0, 10, 0, 7, 20, 7],
      ...[4, 8, 12, 16, 20].map(y => ['block', theme === 'city' ? 0x65b6c8 : 0x7d919e, 0, y, 0, 7.1, .34, 7.1] as Primitive)];
    case 'factory': return [['block', 0x887465, 0, 2.1, 0, 12, 4.2, 9],
      ['block', 0x5f655f, 0, 4.4, 0, 12.5, .5, 9.5], ['pillar', 0x6a6e6c, 4.4, 4, 1.4, 1.2, 8, 1.2]];
    case 'stand': return [
      ...[0, 1, 2, 3].map(i => ['block', i % 2 ? 0x86909b : 0x58697c, 0, .45 + i * .38, -i * .78, 16, .6, .9] as Primitive),
      ...[0, 1, 2].flatMap(row => Array.from({ length: 10 }, (_, n) =>
        ['pillar', [0xf08664, 0xf0cd73, 0x86b9c9][(row + n) % 3], (n - 4.5) * 1.4, 1.15 + row * .38, -row * .78, .35, .63, .35] as Primitive)),
      ['block', dark, 0, 3.5, -1.2, 16, .22, 3.5]];
    case 'pit': return [['block', 0x2e3237, 0, .035, 0, 6.7, .07, 22],
      ['block', 0xf6f0d7, 2.7, .078, 0, .13, .011, 20],
      ...[-8, -4, 0, 4, 8].map(z => ['block', 0xf6f0d7, -1.15, .078, z, 2.5, .011, .14] as Primitive),
      ['block', 0xd3a044, -.2, .078, -9.1, 4.6, .011, .6]];
    case 'garage': return [
      ['block', 0x7d8184, 0, 2.4, 0, 16, 4.8, 8], ['block', 0xe7d5a5, 0, 4.5, 4.1, 16, .55, .4],
      ...[-5, 0, 5].map(x => ['block', 0x353943, x, 1.65, 4.05, 3.8, 3.3, .15] as Primitive)];
    case 'tower': return [['block', 0xb7b5a5, 0, 4, 0, 4.8, 8, 4.8],
      ['block', 0x3e6172, 0, 8.5, 0, 5.7, 1.7, 5.7], ['block', dark, 0, 9.5, 0, 6, .35, 6]];
    case 'marshal': return [['pillar', 0xe79a39, 0, .8, 0, .54, 1.5, .47],
      ['stone', 0xf2bc9e, 0, 1.7, 0, .44, .44, .44], ['block', 0xecc852, .46, 1.3, .08, .58, .34, .05]];
    case 'flag': return [['pillar', dark, 0, 2, 0, .12, 4, .12],
      ['block', 0xe96b51, .85, 3.62, 0, 1.68, .69, .07], ['block', 0xf6e8cc, .85, 3.49, .037, 1.5, .19, .02]];
    case 'sign': return [['pillar', dark, 0, 1, 0, .14, 2, .14],
      ['block', 0x518ea1, 0, 2, 0, 1.75, .73, .13], ['block', 0xe9f1ed, 0, 2, .077, 1.1, .14, .04]];
    case 'cones': return [-1.4, 0, 1.4].flatMap(x => [
      ['block', dark, x, .05, 0, .69, .10, .69], ['cone', 0xf17840, x, .48, 0, .53, .88, .53],
      ['pillar', 0xffe6bc, x, .52, 0, .28, .12, .28]] as Primitive[]);
    case 'containers': return [['block', 0xa8543d, 0, 1.3, 0, 10.8, 2.6, 3.7],
      ['block', 0x426876, .2, 3.9, 0, 10.5, 2.6, 3.6],
      ...[-4, -2, 0, 2, 4].map(x => ['block', 0x85a4aa, x, 3.9, 1.82, .15, 2.4, .10] as Primitive)];
    case 'falls': return [['stone', 0x777e84, 0, 3.5, -2, 10, 11, 9],
      ['block', 0x67a8ba, 0, 3.2, 1.05, 2.65, 6.4, .24],
      ['block', 0xabcfd7, -.42, 3.2, 1.24, .38, 6.4, .08],
      ['pillar', 0x508ba3, 0, .07, 2, 6, .14, 5]];
    case 'fence': return [['block', 0x888a84, 0, .7, 0, 5, .24, .16],
      ['block', dark, -2.35, .5, 0, .15, 1, .15], ['block', dark, 2.35, .5, 0, .15, 1, .15]];
    case 'lamp': return [['pillar', dark, 0, 2.5, 0, .23, 5, .23], ['block', 0xffe6ad, .55, 5.03, 0, 1.25, .26, .55]];
    case 'banner': return [['block', dark, 0, 1.2, 0, .22, 2.4, .22], ['block', 0xc06343, 0, 2.3, 0, 5, 1.18, .16],
      ['lettering', 0xffffff, 0, 2.3, .083, 4.7, 1.05, 1]];
    case 'tyres': return [['pillar', dark, 0, .33, 0, 1.35, .66, 1.35], ['pillar', 0x963c37, 0, .76, 0, 1.25, .22, 1.25]];
  }
}

const conifers = new Set(['pine','spruce','fir']);
const trees = new Set([...conifers,'oak','birch','maple','palm']);
function naturalModel(object:NaturalObject, lod: 'near'|'far'|'horizon'|undefined): Primitive[] {
  const {form, biome, tint, age} = object;
  const palette = biome==='autumn' ? [0xd37732,0xc44b23,0xfac450,0xd0a653] :
    biome==='snow' ? [0xdceaea,0xb0c3bd,0xcbd7d3,0xe7eef2] :
    biome==='canyon' ? [0xc49163,0xc8a779,0xb78b5e,0xbc925a] :
    biome==='tropical' ? [0x94a659,0x74964b,0xa6bc70,0x95bc81] :
    [0xaaa86d,0x9eac73,0xb1b784,0x92a476];
  const hue=palette[Math.min(palette.length-1,Math.floor(tint*palette.length))];
  const low=lod==='far';
  if(lod==='horizon'){
    const shape=form==='palm'?'palmSilhouette':conifers.has(form)?(biome==='snow'?'snowSilhouette':'silhouette'):'broadSilhouette';
    return [[shape,hue,0,0,0,1.28,1.04,1.28]];
  }
  if(form==='palm') return [[low?'lowPalmWood':'palmWood',0xc5aa83,0,0,0,1,1,1],[low?'lowPalmLeaves':'palmLeaves',hue,0,0,0,1,1,1]];
  if(conifers.has(form)){
    const style = form==='fir' || form==='spruce' && age>.55;
    const crown=form==='pine' ? 1.05 : .82;
    return [[low?'lowPineWood':style?'firWood':'pineWood',0xae9a86,0,0,0,crown,1,crown],
      [low?'lowPineLeaves':style?'firLeaves':'pineLeaves',hue,0,0,0,crown,1,crown]];
  }
  if(form==='maple' && !low) return [['mapleWood',0xae876b,0,0,0,1,1,1],['mapleLeaves',hue,0,0,0,1.07,.94,1.07]];
  if(form==='oak'||form==='birch'||form==='maple'){
    const parts=model('tree',habitat[biome].theme,form==='birch',low);
    parts[1][1]=hue;
    return parts;
  }
  switch(form){
    case 'rock': case 'ridge': return model(form,habitat[biome].theme,tint>.5);
    case 'bloom': return model('flower',habitat[biome].theme,tint>.52);
    case 'reeds': case 'fern': case 'bush': case 'grass': {
      const parts=model(form,habitat[biome].theme,tint>.5);
      parts[0][1]=hue;
      return parts;
    }
    case 'twigs': return [['root',0x7d6348,0,0,0,.68,.24,.68]];
    case 'litter': return [['litter',hue,0,.028,0,1,1,1]];
    case 'vines': return [['shrub',hue,0,0,0,.94,1.17,.83],['vines',hue,0,.09,.36,.93,1.08,1.1]];
    case 'snag': case 'log': case 'stump': case 'root': case 'mushrooms': case 'moss': case 'drift':
      return [[form,0xe2ddd4,0,0,0,1,1,1]];
    default: return [];
  }
}
function needleMap(){
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=256;
  const ctx=canvas.getContext('2d')!;
  const rng=randomWorld('spruce-bough');
  ctx.lineCap='round';
  function stroke(x:number,y:number,dx:number,dy:number,w:number){
    ctx.strokeStyle='white';
    ctx.lineWidth=w;
    ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(x+dx,y+dy); ctx.stroke();
  }
  stroke(0,128,253,0,6);
  for(let i=0;i<39;i++) for(const side of [-1,1]){
    const x=i*6.25;
    const dx=(28+rng()*42)*(1-x/258),dy=side*(54+52*rng())*(1-x/270);
    stroke(x,128,dx,dy,4);
    for(let j=0;j<23;j++){
      const u=j/23;
      const nx=dx*(.04+.44*rng())+4, ny=dy*(rng()-.33)*.44;
      stroke(x+u*dx,128+dy*u,nx,ny,1.5+rng()*2.4);
    }
  }
  const map=new CanvasTexture(canvas);
  map.anisotropy=4;
  return map;
}
export function worldView() {
  const root = new Group();
  const material = new MeshStandardMaterial({ roughness: .8 });
  const logo = document.createElement('canvas');
  logo.width = 256; logo.height = 64;
  const lettering = logo.getContext('2d')!;
  lettering.fillStyle = '#263647'; lettering.fillRect(0, 0, 256, 64);
  lettering.fillStyle = '#e9bc6d'; lettering.fillRect(0, 0, 11, 64);
  lettering.fillStyle = '#f9edd4'; lettering.font = 'bold 35px sans-serif';
  lettering.textAlign = 'center'; lettering.fillText('PINION GP', 132, 44);
  const graphic = new CanvasTexture(logo);
  graphic.colorSpace = SRGBColorSpace;
  const advertisement = new MeshBasicMaterial({ map: graphic });
  const shadowMaterial = new MeshBasicMaterial({ color: 0x25231e, transparent: true, opacity: .20, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  const foliage = material.clone();
  const pines = canopyMaterial(false), snowyPines = canopyMaterial(true);
  const broadCanopy=canopyMaterial(false,'broadleaf'), palmCanopy=canopyMaterial(false,'palm');
  const windStrength={value:1};
  const naturalSolid = new MeshStandardMaterial({ roughness: .92, vertexColors: true });
  const leaves = new MeshStandardMaterial({ roughness: .88, vertexColors: true, side: DoubleSide });
  const needles = new MeshStandardMaterial({map:needleMap(),alphaTest:.32,side:DoubleSide,roughness:.91,vertexColors:true});
  const wind = { value: 0 };
  const sway: MeshStandardMaterial['onBeforeCompile'] = shader => {
    shader.uniforms.uWorldWind = wind;
    shader.uniforms.uWindStrength = windStrength;
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', `
      #include <lights_fragment_end>
      #if NUM_DIR_LIGHTS > 0
        float backlight = max(0.,dot(-directionalLights[0].direction,normalize(vViewPosition)));
        reflectedLight.indirectDiffuse += diffuseColor.rgb*directionalLights[0].color*(.024+.14*pow(backlight,4.));
      #endif
    `);
    shader.vertexShader = 'uniform float uWorldWind,uWindStrength;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n#ifdef USE_INSTANCING\nfloat phase = uWorldWind + dot(instanceMatrix[3].xz, vec2(.13,.09)); float flex = max(0.,transformed.y); transformed.xz += vec2(sin(phase)*.037 + sin(3.*phase+position.y*2.+position.x)*.015, cos(phase*1.39)*.021)*min(flex,2.4)*uWindStrength;\n#endif');
  };
  needles.onBeforeCompile = foliage.onBeforeCompile = leaves.onBeforeCompile = sway;
  const snowyNeedles=needles.clone();
  snowyNeedles.onBeforeCompile=(shader,renderer)=>{
    sway(shader,renderer);
    shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      float crystals = sin(vMapUv.x*24. + 2.2*cos(vMapUv.y*24.)) * cos(vMapUv.y*21.);
      float frost = smoothstep(.17,.48,vMapUv.x+crystals*.39);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.70,.77,.81),frost*.81);
    `);
  };
  const natureMaterials = new Map<MeshStandardMaterial,Map<number,MeshStandardMaterial>>();
  function fadingMaterial(base:MeshStandardMaterial, step:number) {
    if(step===12) return base;
    let levels=natureMaterials.get(base);
    if(!levels) { levels=new Map(); natureMaterials.set(base,levels); }
    const cached=levels.get(step);
    if(cached) return cached;
    const fadeValue={value:step/12};
    const material=base.clone();
    material.customProgramCacheKey=()=>base.customProgramCacheKey() + ':nature-fade';
    material.onBeforeCompile=(shader,renderer)=>{
      base.onBeforeCompile(shader, renderer);
      shader.uniforms.uNatureFade=fadeValue;
      shader.fragmentShader='uniform float uNatureFade;\n'+shader.fragmentShader.replace('#include <alphatest_fragment>', `
        #include <alphatest_fragment>
        if(uNatureFade<.999 && fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))>uNatureFade) discard;
      `);
    };
    levels.set(step,material);
    return material;
  }
  const matrix = new Object3D(), tint = new Color();
  const groups = new Map<string, { group: Group; x: number; z: number }>();
  type Lod = 'near' | 'far' | 'horizon';
  type Batch = { score?: number; x: number; z: number; priority: number; lod?: Lod; create: () => void };
  const pendingBatches: Batch[] = [];
  let groundAt: ((x:number,z:number)=>number) | undefined;
  let ticks = 0;
  let lastSort = -1;
  const queuedCamera = new Vector3(Infinity,0,Infinity);
  let flakes: Points | undefined;
  let terrain: ReturnType<typeof terrainView> | undefined;
  const lights: SpotLight[] = [];
  let time = 0;
  let ready = true;
  function reset() {
    pendingBatches.length = 0;
    lastSort = -1;
    groundAt = undefined;
    ready = false;
    for (const { group } of groups.values()) {
      group.children.forEach(mesh => (mesh as InstancedMesh).dispose());
      group.removeFromParent();
    }
    groups.clear();
    terrain?.dispose(); terrain = undefined;
    for (const light of lights) { light.target.removeFromParent(); light.removeFromParent(); light.dispose(); }
    lights.length = 0;
    if (flakes) { flakes.geometry.dispose(); (flakes.material as PointsMaterial).dispose(); flakes.removeFromParent(); flakes = undefined; }
    time = 0;
  }
  function replace(network: Network, layout: Layout, floor: number) {
    reset();
    const world = layout.world;
    const extent = layout.boardSize === BOARD_SIZE ? BOARD_SIZE : LEGACY_BOARD_SIZE;

    const generated = world ? worldObjects(network, world, layout.board, extent) : { theme: 'empty' as const, objects: [] };
    const canUseNature = world && layout.board && !['city','industrial','circuit'].includes(world.theme)
      && (world.nature || defaultBiome(generated.theme));
    const settings: NatureSettings | undefined = canUseNature
      ? world.nature ?? { ...natureDefaults, mode:'single', selected:[] } : undefined;
    const plan=settings && world && layout.board ? planBiomes(settings,world.seed,generated.theme,layout.board,extent,
      network.base.points.map(point=>point.position),network.base.length) : undefined;
    const themed = plan && world?.nature
      ? plan.sites.some(site=>site.type==='coast') ? 'coast' : plan.sites.length===1 ? habitat[plan.sites[0].type].theme
        : plan.sites.some(site=>site.type==='tundra'||site.type==='snow'||site.type==='meadow') ? 'alpine' : habitat[plan.sites[0].type].theme
      : generated.theme;
    const manual = layout.decorations?.length ? layout.decorations.filter(clearance(network)) : [];
    const tier = worldTier(world?.quality);
    const natureKinds = new Set<DecorKind>(['tree','pine','grass','bush','fern','flower','rock','ridge','reeds']);
    const objects = [...(plan ? generated.objects.filter(object=>!natureKinds.has(object.kind)) : generated.objects), ...manual];
    if (world && layout.board && themed !== 'empty') {
      terrain = terrainView(network, world, themed, layout.board, floor, ground[themed], layout.pieces.map(piece => piece.kind), extent, populate, plan);
      root.add(terrain.surface);
    } else populate();
    return { floorColor: ground[themed], hasWorld: themed !== 'empty', biomes:plan?.sites.map(site=>site.type) ?? [] };

    function populate(land?: { heightAt: (x: number, z: number) => number; field: ReturnType<typeof import('./terrain-field').readTerrain> }) {
    const dryObjects = new Set<DecorKind>(['tree', 'pine', 'bush', 'grass', 'flower', 'fern']);
    const field = land?.field;
    if (land) groundAt = (x,z) => floor + land.heightAt(x,z);
    const free = clearance(network);
    ready = true;
    const flooded = (x: number,z: number) => {
      if (!field) return false;
      const height = field.heightAt(x,z);
      if (field.lake && height < field.lake.level + .22 && Math.hypot((x-field.lake.x)/field.lake.radiusX,(z-field.lake.z)/field.lake.radiusZ)<1.17) return true;
      if (field.ocean && height < field.ocean.level + .3) return true;
      return height < .48 && field.river.some(p => Math.hypot(x-p.x,z-p.z) < p.width+1.5);
    };
    if (!plan && world && field && world.density > 0) {
      const vegetation = forestCanopy(generated.theme,world.seed,world.foliage * Math.min(1,world.density/55),tier,
        field.left,field.near,field.step*field.divisions,field.heightAt,(x,z) => !flooded(x,z),free);
      for (const tree of vegetation) objects.push(tree);
    }
    if (!plan && world && field?.river.length && world.foliage > 0) {
      const rng = randomWorld(world.seed + ':reeds');
      for (let i = 3; i < field.river.length - 3; i += tier >= 3 ? 2 : 5) {
        const point = field.river[i];
        if (rng() * 100 > world.foliage) continue;
        for (const side of [-1, 1]) {
          const object = { kind: 'reeds' as const, x: point.x + side * (point.width * .76 + rng() * 4),
            z: point.z + rng() * 6, scale: .52 + rng() * .94, angle: rng() * 6.28 };
          if (free(object)) objects.push(object);
        }
      }
    }
    if (!plan && world && land && field && world.density > 0) {
      const accent = randomWorld(world.seed + ':outcrops');
      const attempts = Math.ceil(world.density * [1, 2, 4, 8, 14, 22][tier]);
      const natural = ['alpine', 'snow', 'canyon', 'coast', 'conifer', 'tropical'].includes(generated.theme);
      if (natural) for (let i = 0, count = 0; i < attempts && count < attempts * .23; i++) {
        const x = field.left + (field.divisions * field.step) * accent(), z = field.near + (field.divisions * field.step) * accent();
        const riseX = land.heightAt(x + 5, z) - land.heightAt(x - 5, z);
        const riseZ = land.heightAt(x, z + 5) - land.heightAt(x, z - 5);
        const slope = Math.hypot(riseX, riseZ) / 10;
        if (slope < .31 || slope > 1.04 || land.heightAt(x,z) < 3.2) continue;
        const object = { kind: accent() < .43 ? 'ridge' as const : 'rock' as const,
          x, z, angle: Math.atan2(riseX, riseZ) + .36 * (accent() - .5), scale: .54 + accent() ** 2 * 1.28 };
        if (free(object)) { objects.push(object); count++; }
      }
    }
    buildBatches(objects);
    if (world && field && plan && settings && world.density>0) {
      const plants=naturePlacement(plan,settings,field,world.seed,world.density,world.foliage,free);
      const finishX=field.left+field.size,finishZ=field.near+field.size;
      for(let row=Math.floor(field.near/natureChunk);row*natureChunk<finishZ;row++){
        for(let col=Math.floor(field.left/natureChunk);col*natureChunk<finishX;col++){
          for(const overview of [true,false]){
            pendingBatches.push({
              x:(col+.5)*natureChunk,z:(row+.5)*natureChunk, priority:overview?1.3:.45, lod:overview?'horizon':'far',
              create:()=>{ buildBatches(plants(col,row,tier,overview), overview); lastSort=-1; },
            });
          }
        }
      }
      lastSort=-1;
    }

    function buildBatches(source:Decoration[], overview?:boolean) {
    const batches = new Map<string, { group: Group; shape: keyof typeof shapes; procedural:boolean; biome:boolean; snow:boolean; moving: boolean; detail: boolean; lod?: Lod; items: [number, number, number, number, number, number, number, number][] }>();
    const treeShadowLimit = source.length > 1500;
    for (const object of source) {
      const naturalObject = 'form' in object ? object as NaturalObject : undefined;
      const procedural = !manual.includes(object);
      if (field && procedural && (object.kind === 'pond' && field.river.length || object.kind === 'falls')) continue;
      const elevation = land?.heightAt(object.x, object.z) ?? 0;
      if (land && procedural && !naturalObject && dryObjects.has(object.kind)) {
        const slope = Math.hypot(land.heightAt(object.x + 3, object.z) - land.heightAt(object.x - 3, object.z),
          land.heightAt(object.x, object.z + 3) - land.heightAt(object.x, object.z - 3)) / 6;
        if (slope > .79 || flooded(object.x,object.z) || field?.lake && elevation < .64 && Math.hypot((object.x - field.lake.x) / field.lake.radiusX,
          (object.z - field.lake.z) / field.lake.radiusZ) < 1.1) continue;
        if (field?.river.length && elevation < .42 && field.river.some(p => Math.hypot(p.x - object.x, p.z - object.z) < p.width + 2)) continue;
      }
      let baseHeight = elevation;
      if (land && (object.kind === 'pond' || object.kind === 'falls' || object.kind === 'ridge')) {
        const spread = (object.kind === 'pond' ? 12 : object.kind === 'ridge' ? 4 : 6) * object.scale;
        const levels = Array.from({ length: 8 }, (_, i) => land.heightAt(object.x + Math.cos(i * Math.PI / 4) * spread,
          object.z + Math.sin(i * Math.PI / 4) * spread));
        const low = Math.min(elevation, ...levels);
        if ((object.kind === 'pond' || object.kind === 'falls') && Math.max(elevation, ...levels) - low > .5) continue;
        baseHeight = object.kind === 'ridge' ? (elevation + low) / 2 - .55 * object.scale : low;
      }
      const col = Math.floor(object.x / 96), row = Math.floor(object.z / 96);
      const key = col + ':' + row;
      let chunk = groups.get(key);
      if (!chunk) {
        chunk = { group: new Group(), x: col * 96 + 48, z: row * 96 + 48 };
        groups.set(key, chunk);
        root.add(chunk.group);
      }
      const c = Math.sin(object.angle), s = Math.cos(object.angle);
      const groundY = floor + baseHeight;
      if (!naturalObject && tier >= 2 && (!treeShadowLimit || Math.sin(object.x * .21 + object.z) > .67) && ['tree', 'pine', 'building', 'garage', 'factory', 'stand', 'containers', 'tower'].includes(object.kind)) {
        const batchKey = key + ':shadow';
        let batch = batches.get(batchKey);
        if (!batch) { batch = { group: chunk.group, shape: 'shadow', procedural:false, biome:false, snow:false, moving: false, detail: false, items: [] }; batches.set(batchKey, batch); }
        const broad = ['building', 'garage', 'factory', 'stand', 'containers'].includes(object.kind) ? 9 : 4;
        batch.items.push([object.x + .6, groundY + .025, object.z - .5, broad * object.scale, 1, broad * .74 * object.scale, object.angle, 0xffffff]);
      }
      if (object.kind === 'lamp' && lights.length < 3 && tier >= 2) {
        const light = new SpotLight(0xffe5b7, 0, 32, Math.PI / 3.3, .56);
        light.position.set(object.x, groundY + 5.2 * object.scale, object.z);
        light.target.position.set(object.x + c * 5, groundY, object.z + s * 5);
        root.add(light, light.target); lights.push(light);
      }
      const tree = naturalObject ? trees.has(naturalObject.form) : object.kind === 'tree' || object.kind === 'pine';
      const variant = Math.sin(object.x * .21 + object.z) > .24;
      const levels: (Lod | undefined)[] = naturalObject
        ? overview ? ['horizon'] : tree ? (tier>=2?['near','far']:['far']) : [undefined]
        : tree ? (tier >= 2 ? ['near', 'far', 'horizon'] : ['far', 'horizon']) : [undefined];
      for (const lod of levels) {
      if(naturalObject && lod==='far' && tier>=4 && Math.sin(object.x*3.14+object.z*1.97) < (tier===5?.27:-.45)) continue;
      const sceneModel: Primitive[] = naturalObject ? naturalModel(naturalObject,lod) : lod === 'horizon' ? [[
        'silhouette', generated.theme === 'snow' ? 0xf2f5ef : 0xe9f0d7, 0, 0, 0, 1, 1, 1,
      ]] : model(object.kind, generated.theme, variant, lod === 'far' || tier < 2);
      for (const [shape, color, x, y, z, width, height, depth] of sceneModel) {
        const moving = ['blades', 'reeds', 'shrub', 'fern', 'vines'].includes(shape) || shape.endsWith('Leaves')
          || ['flower', 'flag', 'marshal', 'falls'].includes(object.kind) && shape !== 'pillar'
          || object.kind === 'stand' && shape === 'pillar';
        const detail = naturalObject ? !tree && !['rock','ridge','snag','log'].includes(naturalObject.form)
          : ['grass','flower','tyres','bush','reeds','fern'].includes(object.kind);
        const batchKey = key + ':' + shape + ':' + moving + ':' + detail + ':' + lod + ':' + procedural + ':' + Boolean(naturalObject) + ':' + (naturalObject?.biome==='snow');
        let batch = batches.get(batchKey);
        if (!batch) { batch = { group: chunk.group, shape, procedural, biome:Boolean(naturalObject), snow:naturalObject?.biome==='snow', moving, detail, lod, items: [] }; batches.set(batchKey, batch); }
        batch.items.push([object.x + (x * s + z * c) * object.scale, groundY + y * object.scale,
          object.z + (-x * c + z * s) * object.scale, width * object.scale * (naturalObject?.width ?? 1), height * object.scale, depth * object.scale * (naturalObject?.width ?? 1), object.angle, color]);
      }
      }
    }
    for (const { shape, group, items, moving, detail, lod, procedural, biome, snow } of batches.values()) {
      if (!items.length) continue;
      const [x, , z] = items[0];
      const priority = shape === 'outcrop' ? 0 : lod || shape.endsWith('Wood') ? 1 : shape === 'shrub' ? 2
        : shape === 'rock' ? 3 : shape === 'blades' || shape === 'fern' || shape === 'reeds' ? 4 : detail ? 5 : 1;
      const task: Batch = { x, z, priority, lod, create: () => {
      const natural = shapes[shape].hasAttribute('color');
      const surface = shape==='broadSilhouette' ? broadCanopy : shape==='palmSilhouette' ? palmCanopy : shape==='snowSilhouette' ? snowyPines
        : shape === 'silhouette' ? (generated.theme === 'snow' ? snowyPines : pines)
        : shape === 'lettering' ? advertisement : shape === 'shadow' ? shadowMaterial
        : ['pineLeaves','firLeaves','lowPineLeaves'].includes(shape) ? (snow?snowyNeedles:needles)
        : natural ? moving ? leaves : naturalSolid : moving ? foliage : material;
      // Generate satellites only as their batch streams in. Wood and crown use identical roots.
      const kind = shape === 'blades' ? 'grass' : shape === 'shrub' ? 'bush' :
        shape === 'reeds' ? 'reeds' : shape === 'fern' ? 'fern' :
        lod && lod !== 'horizon' ? (/pine|fir/i.test(shape) ? 'pine' : 'tree') : undefined;
      const copies = biome || !procedural || !kind || !land || !world?.foliage ? 0 : (detail ? [0,0,1,4,6,9] : [0,0,0,1,2,4])[tier];
      const filled = copies ? items.slice() : items;
      if (copies && kind && land) for (const [px,,pz,w,h,d,angle,color] of items) {
        const rng = randomWorld(px + ':' + pz);
        for (let n=0; n<copies; n++) {
          const theta = angle + 2.4*n + rng()*.72;
          const spread = (detail ? .84 : 5.3)*(1+rng()*.87);
          const x=px+Math.cos(theta)*spread, z=pz+Math.sin(theta)*spread, scale=.47+rng()*.49;
          const y = land.heightAt(x,z);
          if (flooded(x,z) || Math.abs(land.heightAt(x+2,z)-y)>1.44 || Math.abs(land.heightAt(x,z+2)-y)>1.44 ||
            !free({kind,x,z,angle:theta,scale:scale*h})) continue;
          filled.push([x,floor+y,z,w*scale,h*scale,d*scale,theta,color]);
        }
      }
      const mesh = new InstancedMesh(shapes[shape], surface, filled.length);
      if (biome && surface instanceof MeshStandardMaterial) {
        mesh.userData.fade=0;
        mesh.userData.surface=surface;
      }
      for (const [index, [x, y, z, w, h, d, angle, color]] of filled.entries()) {
        matrix.position.set(x, y, z);
        const lean=biome && lod && lod!=='horizon' ? .048*Math.sin(x*.73+z*.71) : 0;
        matrix.rotation.set(lean, angle, -.7*lean);
        matrix.scale.set(w, lod ? h*(1+.115*Math.sin(x*.7-z*1.8)) : h, d);
        matrix.updateMatrix();
        mesh.setMatrixAt(index, matrix.matrix);
        mesh.setColorAt(index, tint.setHex(color).multiplyScalar(.92 + .16 * (Math.sin(x + z) + 1) / 2));
      }
      mesh.computeBoundingSphere();
      mesh.userData.detail = detail;
      mesh.userData.lod = lod;
      mesh.userData.batch = task;
      mesh.castShadow = tier >= 3 && !detail && lod !== 'horizon' && (!biome || lod!=='far') && shape !== 'shadow' && shape !== 'lettering';
      mesh.receiveShadow = shape !== 'shadow';
      group.add(mesh);
      } };
      if (biome) pendingBatches.unshift(task);
      else pendingBatches.push(task);
    }
    }
    if (world && (world.weather === 'rain' || world.weather === 'snow')) {
      const random = randomWorld(world.seed + world.weather);
      const positions = Array.from({ length: (tier < 2 ? 260 : 700) * 3 }, (_, i) =>
        i % 3 === 1 ? random() * 48 : (random() - .5) * 115);
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
      flakes = new Points(geometry, new PointsMaterial({ color: world.weather === 'snow' ? 0xffffff : 0xb8cedf,
        size: world.weather === 'snow' ? .16 : .11, transparent: true, opacity: .7, depthWrite: false }));
      root.add(flakes);
    }
    }
  }

  function weather(camera: Vector3, layout: Layout, effects: boolean) {
    if (!flakes) return;
    flakes.visible = effects;
    if (effects) flakes.position.set(camera.x + Math.sin(time) * 2, camera.y - (time * (layout.world?.weather === 'rain' ? 19 : 3.2)) % 48, camera.z);
  }

  return { root, replace, weather,
    stats() {
      let active = 0, chunks = 0, bytes = 0;
      for (const { group } of groups.values()) {
        if (group.children.length) chunks++;
        for (const child of group.children) {
          const mesh = child as InstancedMesh;
          bytes += mesh.count * 76;
          if (group.visible && mesh.visible) active += mesh.count;
        }
      }
      return { active, chunks, bytes };
    }, get ready() { return ready; }, light: (cameras: Vector3[], light: Parameters<NonNullable<typeof terrain>['update']>[1], fps: number, overview: boolean, effects: boolean) => terrain?.update(cameras, light, fps, overview, effects), frame(camera: Vector3, dt: number, layout: Layout, overview: boolean, effects: boolean, cameras = [camera], frameAverage = .017, ahead: readonly Vector3[] = []) {
    const tier = worldTier(layout.world?.quality);
    const distanceToView = (x: number, z: number) => {
      let distance = Infinity;
      for (const view of cameras) distance = Math.min(distance, (x - view.x) ** 2 + (z - view.z) ** 2);
      return distance;
    };
    const reach = [135, 205, 295, 430, 560, 720][tier] * (.45 + (layout.world?.distance ?? 60) / 110) * (frameAverage > .033 ? .72 : 1);
    const forestReach = (tier >= 3 ? 1730 : 680) * (frameAverage > .034 ? .76 : 1);
    const nearCutoff = (tier === 5 ? 125 : tier === 4 ? 170 : 145) * (cameras.length > 1 || frameAverage > .027 ? .74 : 1);
    const midCutoff = (tier >= 3 ? 425 : 275) * (frameAverage > .038 ? .76 : 1);
    const deadline = performance.now() + (frameAverage > .033 ? 1 : 2.35);
    // One priority pass per change of sector, instead of scanning the full queue per draw.
    if (lastSort < 0 || ticks-lastSort >= 26 || queuedCamera.distanceToSquared(camera)>35**2) {
      lastSort = ticks;
      queuedCamera.copy(camera);
      for (const batch of pendingBatches) {
        let d = distanceToView(batch.x,batch.z);
        for (const p of ahead) d=Math.min(d,1.35*((p.x-batch.x)**2+(p.z-batch.z)**2));
        const limit = batch.lod==='near' ? (overview ? -1 : nearCutoff+118) :
          batch.lod==='far' ? midCutoff+100 : overview ? Infinity : batch.lod==='horizon' ? forestReach : reach+135;
        batch.score = limit<0 || d>limit**2 ? Infinity : d+batch.priority*1800;
      }
      pendingBatches.sort((a,b)=>b.score!-a.score!);
    }
    for (let i=0;i<22 && pendingBatches.length && performance.now()<deadline;i++) {
      if (!Number.isFinite(pendingBatches[pendingBatches.length-1].score)) break;
      pendingBatches.pop()!.create();
    }
    if (effects) {
      time += dt;
      wind.value = time * 1.15;
      windStrength.value = layout.world?.weather==='rain'?2.35:layout.world?.weather==='snow'?1.47:layout.world?.weather==='fog'?.42:.87;
    }

    const night = layout.world?.time === 'night' ? 1 : layout.world?.time === 'cycle' ? Math.max(0, -.5 - Math.cos(time / 24)) * 2 : 0;
    for (const light of lights) light.intensity = effects ? 155 * night : 0;
    const prune = ++ticks % 42 === 0;
    for (const { group, x, z } of groups.values()) {
      const distance = distanceToView(x, z);
      if (prune && !overview && distance > (reach + 260) ** 2) {
        for (const item of [...group.children]) {
          const mesh = item as InstancedMesh;
          if (mesh.userData.lod === 'horizon' && distance < (forestReach + 280)**2) continue;
          if (mesh.userData.fade !== undefined && mesh.userData.fade > .03 && group.visible) continue;
          mesh.userData.batch.score=Infinity;
          pendingBatches.unshift(mesh.userData.batch);
          mesh.dispose();
          mesh.removeFromParent();
        }
      }
      group.visible = overview || distance < forestReach ** 2;
      // Cull only distant vegetation hidden behind a broad ridge in every view.
      if (group.visible && !overview && groundAt && distance>470**2 && group.children.length) {
        if (group.userData.recheck === undefined || ticks>=group.userData.recheck) {
          group.userData.recheck=ticks+8;
          const at=groundAt;
          let top = -Infinity;
          for (const child of group.children) {
            const bounds = (child as InstancedMesh).boundingSphere;
            top = bounds ? Math.max(top,bounds.center.y+bounds.radius) : Infinity;
          }
          group.userData.hidden=cameras.every(view=>{
            for(const t of [.30,.48,.66]){
              const limit=view.y+(top-view.y)*t+24;
              const cx=view.x+(x-view.x)*t, cz=view.z+(z-view.z)*t;
              if(at(cx,cz)<limit) continue;
              const r=88*t;
              if(Math.min(at(cx-r,cz),at(cx+r,cz),at(cx,cz-r),at(cx,cz+r))>limit) return true;
            }
            return false;
          });
        }
        if (group.userData.hidden) group.visible=false;
      }
      if (!group.visible) {
        for(const mesh of group.children) if(mesh.userData.fade!==undefined) mesh.userData.fade=0;
      } else {
        const close = !overview && tier >= 2 && distance < (nearCutoff + (group.userData.close ? 28 : 0)) ** 2;
        group.userData.close=close;
        const middle = !close && distance < (midCutoff + (group.userData.middle ? 35 : 0)) ** 2;
        group.userData.middle=middle;
        const hasLod = (lod: Lod) => group.children.some(item=>item.userData.lod===lod);
        for (const mesh of group.children) {
          const lod = mesh.userData.lod;
          mesh.visible = lod === 'near' ? close : lod === 'far' ? (middle || close && !hasLod('near'))
            : lod === 'horizon' ? (!middle && !close || middle && !hasLod('far') || close && !hasLod('near') && !hasLod('far'))
            : mesh.userData.detail ? !overview && distance < nearCutoff ** 2 : overview || distance < reach ** 2;
          if (lod === 'horizon' && middle && hasLod('far')) mesh.visible = false;
          if (mesh.userData.fade !== undefined) {
            const target=Number(mesh.visible);
            const t=Math.min(1,dt*4.4);
            mesh.userData.fade+=(target-mesh.userData.fade)*t;
            const step=Math.round(mesh.userData.fade*12);
            mesh.visible=step>0;
            if(mesh.visible && mesh.userData.step!==step) {
              mesh.userData.step=step;
              (mesh as InstancedMesh).material=fadingMaterial(mesh.userData.surface,step);
            }
          }
        }
      }
    }
    weather(camera, layout, effects);
    return time;
  } };
}
