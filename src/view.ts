import { shoulder } from './jump';
import { biomes } from './biomes';

import {
  ACESFilmicToneMapping, MeshDepthMaterial, RGBADepthPacking, Box3, Quaternion, DoubleSide, Float32BufferAttribute, BoxGeometry, BufferGeometry, Color, CylinderGeometry, DirectionalLight,
  CanvasTexture, FogExp2, GridHelper, Group, HemisphereLight, InstancedMesh, Line, LineSegments, LineBasicMaterial, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  Object3D, NeutralToneMapping, PCFShadowMap, PerspectiveCamera, Raycaster, RepeatWrapping, Scene, SRGBColorSpace, TOUCH, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { raceCar } from './race-car-view';
import { sunCascades } from './sun-cascades';
import { level, resolveTheme, worldEffect, worldTier } from './world-layout';
import { environmentLight } from './environment-light';
import { worldPost } from './world-post';
import { grounded } from './terrain-field';
import { skyView } from './sky-view';
import { surfaceGrain, asphalt } from './surface-texture';
import { worldView } from './world-view';
import type { BoostPads } from './boost-pads';
import { BOARD_SIZE, LEGACY_BOARD_SIZE } from './board';
import { DECK_DEPTH, ROAD_HALF_WIDTH, tableSurface, trackSupports } from './supports';
import { pointIndex } from './driver';
import { carColors } from './race-map';
import type { VisualDriver } from './lan/playback';
import { compileLayout, LANE_SPACE, type Network } from './network';
import type { Course, Kind, Layout, Piece, TrackPoint } from './track';


const deck = new BoxGeometry();
const rail = new MeshStandardMaterial({ color: 0xe3e2da, metalness: .78, roughness: .24, polygonOffset:true, polygonOffsetFactor:-1, polygonOffsetUnits:-1, side: DoubleSide });
// Shadow pass only. Rasterise the underside so coplanar receivers do not shadow themselves.
const deckShadow = new MeshDepthMaterial({depthPacking:RGBADepthPacking,side:DoubleSide});
deckShadow.onBeforeCompile=shader=>{
  shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>',
    '#include <begin_vertex>\ntransformed -= normal * '+DECK_DEPTH.toFixed(4)+';');
};
const slotMaterial = new MeshStandardMaterial({ color: 0x0b0d10, roughness: .86, side: DoubleSide });
const curbMaterial = new MeshStandardMaterial({ roughness: .6, vertexColors: true, side: DoubleSide });
const roadGrain = asphalt();
const decking = new MeshStandardMaterial({ roughness: .90, roughnessMap: roadGrain, metalness: .08, vertexColors: true, side: DoubleSide });
const vergeMaterial = new MeshStandardMaterial({ map: roadGrain, color: 0xb68a6c, side: DoubleSide, roughness: .96, bumpMap: roadGrain, bumpScale: .024 });
const detailedDecking = decking.clone();
detailedDecking.bumpMap = roadGrain;
detailedDecking.bumpScale = .009;
const rainFilm = {value:0};
for(const surface of [decking,detailedDecking]){
  surface.onBeforeCompile = shader => {
    shader.uniforms.rainFilm=rainFilm;
    shader.fragmentShader='uniform float rainFilm;\n'+shader.fragmentShader.replace('#include <roughnessmap_fragment>', `
      #include <roughnessmap_fragment>
      vec2 st = vRoughnessMapUv;
      vec4 aggregate = texture2D(roughnessMap,st);
      float wear = sin(st.x*23.+.26*sin(st.y*5.))*.5+.5;
      float pool = sin(st.y*2.1+sin(st.x*11.))*sin(st.x*8.+st.y*.5);
      float wet = rainFilm*smoothstep(-1.1,.54,pool+.24*wear);
      diffuseColor.rgb *= (.73+.59*aggregate.r)*(.61+.39*aggregate.b)*(.94+.11*wear)*(1.-wet*.37);
      roughnessFactor = mix(roughnessFactor,.12,wet);
    `);
  };
}

const tunnelShell = new MeshStandardMaterial({ color: 0x41546c, roughness: .69, side: DoubleSide });
tunnelShell.onBeforeCompile=shader=>{
  shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`
    #include <color_fragment>
    float joint = abs(fract(vMapUv.y)-.5);
    float strip = smoothstep(.90,.93,abs(sin(vMapUv.x*3.14159)));
    diffuseColor.rgb *= .68+.32*smoothstep(.0,.025,joint);
    totalEmissiveRadiance += vec3(.72,.88,1.)*strip*smoothstep(.15,.17,joint);
  `);
};
tunnelShell.map=roadGrain;
const sleepers = new MeshStandardMaterial({ color: 0x292b2d, roughness: .78, side: DoubleSide });
export const elementColors: Partial<Record<Kind, number>> = {
  straight: 0x16616e, turn: 0x267e88, climb: 0x4b76cb, descent: 0x4b76cb,
  start: 0x9cc9d2, shuffle: 0x4ba7ec, hairpin: 0xc76d38, boost: 0x9ccb39, tunnel: 0x576581,
  asyncLoop: 0x8a66fe, doubleLoop: 0xbd5cc5, barrel: 0xb64fa0, vertical: 0x6290e2, chicane: 0x3a9b89, wave: 0x5487ab,
  loop: 0x9d59dc, spiral: 0x9e6bea, bank: 0xcb833e, bridge: 0x308c68, jump: 0xbb4c63, join: 0x517c89,
};
type Chunk = { from: number; to: number; center: Vector3; radius: number; low: Group; high?: Group };

function dispose(root: Group) {
  root.traverse(object => { if (object instanceof InstancedMesh) object.dispose();
    else if (object instanceof Mesh) object.geometry.dispose(); });
  root.removeFromParent();
}


export function view(host: HTMLElement) {
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  renderer.domElement.setAttribute('aria-label', 'Трёхмерная трасса');
  host.append(renderer.domElement);
  const diagnostics = document.createElement('output');
  diagnostics.className = 'world-diagnostics';
  diagnostics.hidden = true;
  diagnostics.setAttribute('aria-label', 'Показатели рендера');
  host.append(diagnostics);
  let sampleAt = 0;
  let previousTone: number = renderer.toneMapping;
  function showDiagnostics(now: number, dt: number) {
    if (diagnostics.hidden || now < sampleAt) return;
    sampleAt = now + 380;
    const { active, chunks, bytes } = world.stats();
    const geometries = new Set<BufferGeometry>();
    world.root.traverse(object => {
      if (object instanceof Mesh && object.geometry) geometries.add(object.geometry);
    });
    let total = bytes;
    for (const geometry of geometries) {
      total += geometry.index?.array.byteLength ?? 0;
      for (const attribute of Object.values(geometry.attributes)) total += attribute.array.byteLength;
      for (const attributes of Object.values(geometry.morphAttributes)) {
        for (const attribute of attributes ?? []) total += attribute.array.byteLength;
      }
    }
    if (renderer.info.memory.textures > 4) total += 7.2 * 1024 ** 2; // Packed preview and full-resolution atlases with mipmaps.
    const { triangles, calls } = renderer.info.render;
    diagnostics.textContent = [
      `${Math.round(1 / Math.max(dt,.001))} FPS · ${(dt*1000).toFixed(1)} мс`,
      `Треугольники ${triangles.toLocaleString('ru-RU')} · вызовы ${calls}`,
      `Инстансы ${active.toLocaleString('ru-RU')} · чанки ${chunks}`,
      `Буферы и атласы мира ≈ ${(total/1024**2).toFixed(1)} МиБ`,
    ].join('\n');
  }
  const scene = new Scene();
  scene.background = new Color(0x73716f);
  const mist = new FogExp2(0x73716f, .002);
  scene.fog = mist;
  const world = worldView();
  scene.add(world.root);
  const sky = skyView();
  scene.add(sky.mesh);
  const ambience = new Color();
  const grid = new GridHelper(BOARD_SIZE, BOARD_SIZE / 20, 0xa49e9a, 0xbdb6af);
  grid.position.y = -.67;
  scene.add(grid);
  const materialCanvas = document.createElement('canvas');
  materialCanvas.width = materialCanvas.height = 128;
  const paint = materialCanvas.getContext('2d')!;
  const grain = paint.createImageData(128, 128);
  let textureSeed = 31;
  for (let i = 0; i < grain.data.length; i += 4) {
    textureSeed = (Math.imul(textureSeed, 1664525) + 1013904223) >>> 0;
    const shade = 190 + (textureSeed >>> 27);
    grain.data.set([shade + 4, shade, shade - 5, 255], i);
  }
  paint.putImageData(grain, 0, 0);
  const texture = new CanvasTexture(materialCanvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.repeat.set(180, 180);
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const surface = new Mesh(new BoxGeometry(BOARD_SIZE, 1.5, BOARD_SIZE),
    new MeshStandardMaterial({ map: texture, color: 0xdfd7ce, roughness: .93 }));
  surface.position.y = -1.45;
  scene.add(surface);
  const contact = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ color: 0x322b27, side: DoubleSide, transparent: true, opacity: .21, depthWrite: false }));
  contact.visible = false;
  scene.add(contact);

  const key = new DirectionalLight(0xfff1df, 2.4);
  key.position.set(-14, 30, 11);
  const rim = new DirectionalLight(0xe4ecf7, .65);
  rim.position.set(8, 6, -30);
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = key.shadow.camera.bottom = -38;
  key.shadow.camera.top = key.shadow.camera.right = 38;
  key.shadow.camera.far = 148;
  key.shadow.bias = -.00014;
  key.shadow.normalBias = .09;
  key.shadow.radius = 3;
  renderer.shadowMap.type = PCFShadowMap;
  scene.add(key.target);
  const hemisphere = new HemisphereLight(0xfff3e7, 0x605c58, 1.65);
  const sunDirection = new Vector3();
  const whiteSun = new Color(0xfff4e3), warmSun = new Color(0xffbc8a);
  const daySky = new Color(0xbfddeb), duskSky = new Color(0xe0b7a0), nightSky = new Color(0x273c65);
  const cool = new Color(0xbdd7fa), warm = new Color(0xf6c29f);
  const environment = environmentLight(renderer);
  scene.add(key, rim, hemisphere);
  const cascades = sunCascades(scene,key);
  const camera = new PerspectiveCamera(63, 1, .045, 900);
  const post = worldPost(renderer, scene, camera);
  const splitCameras = Array.from({ length: 4 }, () => new PerspectiveCamera(63, 1, .045, 710));
  const splitTracked = new Set<number>();
  const viewportSize = new Vector2();
  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.enableDamping = true;
  orbit.touches.ONE = TOUCH.ROTATE;
  orbit.touches.TWO = TOUCH.DOLLY_PAN;
  orbit.dampingFactor = .13;
  orbit.maxDistance = 30000;
  const model = raceCar(carColors[0]);
  const opponents = carColors.slice(1).map(color => raceCar(color));
  const models = [model, ...opponents];
  scene.add(model.car, ...opponents.map(toy => toy.car));

  const raycaster = new Raycaster();
  const pointer = new Vector2();
  const selectorGeometry = new BufferGeometry();
  const selector = new Line(selectorGeometry, new LineBasicMaterial({ color: 0xd8fd75 }));
  scene.add(selector);
  const ghost = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: 0xf9f596, transparent: true, opacity: .9, depthTest: false }));
  ghost.visible = false;
  scene.add(ghost);
  const outline = new Line2(new LineGeometry(), new LineMaterial({
    linewidth: 3, vertexColors: true, fog: false, toneMapped: false,
  }));
  outline.visible = false;
  scene.add(outline);
  const cameraTarget = new PerspectiveCamera();
  const orientation = new Quaternion();

  selector.visible = false;
  let chunks: Chunk[] = [];
  let supports: ReturnType<typeof trackSupports>;
  let course: Course;
  let network: Network;
  let layout: Layout;
  let mode: 'chase' | 'first' | 'free' = 'free';
  let detail = true;
  const mobile = matchMedia('(pointer: coarse)').matches;
  let automatic = true;
  let scale: number | null = null;
  let autoScale = 1;
  let frameAverage = 1 / 60, qualityFrames = 0;
  let overview = true;
  let landscapeEnabled = false;
  const pivot = new Object3D();
  const basis = new Matrix4();
  const location = new Vector3();
  const forward = new Vector3();
  const up = new Vector3();
  const next = new Vector3();
  const look = new Vector3();
  const tint = new Color();
  let tracked = false;

  function size() {
    const w = Math.max(1, host.clientWidth), h = Math.max(1, host.clientHeight);
    renderer.setPixelRatio(Math.min(devicePixelRatio, detail ? 1.5 : 1) * (scale ?? autoScale));
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.setViewOffset(w, h, overview ? -Math.min(w * .14, 165) : 0, 0, w, h);
  }
  new ResizeObserver(size).observe(host);
  size();

  function chunkModel(chunk: Chunk, detailed: boolean) {
    const group = new Group();

    const hasRamp = course.points.slice(chunk.from, chunk.to + 1).some(p => p.stunt);
    const stride = detailed || hasRamp ? 1 : 2;
    const pickPieces: number[] = [];
    const segments = Math.ceil((chunk.to - chunk.from) / stride);
    const tieStride = detailed ? 5 : 1;
    const ties = new InstancedMesh(deck, sleepers, detailed ? Math.ceil(segments / tieStride) * network.count : 0);
    const naturalRoad = layout.world && !['industrial','city','circuit'].includes(layout.world.theme)
      && (layout.world.theme!=='empty' || layout.world.nature) && layout.world.terrain > 0;
    const shoulders = { positions: [] as number[], indices: [] as number[] };
    const surfaces = { positions: [] as number[], colors: [] as number[], indices: [] as number[] };
    const guides = { positions: [] as number[], indices: [] as number[] };
    const deckUv:number[]=[], casingUv:number[]=[];
    const casing = { positions: [] as number[], indices: [] as number[] };
    const slot = { positions: [] as number[], indices: [] as number[] };
    const edges = { positions: [] as number[], colors: [] as number[], indices: [] as number[] };
    const fascia = { positions: [] as number[], indices: [] as number[] };
    const previous = new Vector3();
    function strip(a: TrackPoint, b: TrackPoint, offset: number, width: number, height: number,
      target: { positions: number[]; indices: number[] }) {
      const first = target.positions.length / 3;
      for (const point of [a, b]) for (const sign of [-1, 1]) {
        previous.copy(point.position).addScaledVector(point.right, offset + sign * width / 2).addScaledVector(point.up, height);
        target.positions.push(previous.x, previous.y, previous.z);
        if (target === surfaces) deckUv.push((offset+sign*width/2)/3.4,point.s/3.4);
      }
      target.indices.push(first, first + 2, first + 1, first + 1, first + 2, first + 3);
    }
    // Fill each interval between the two lane shoulders with a cubic
    // cross-section tangent to both banks. Keep the rail beds planar.
    function apron(index: number) {
      const row = network.courses.map(route => route.points[index]).sort((a,b) => a.lane! - b.lane!);
      const vertices: Vector3[] = [];
      const edge = (p: TrackPoint, sign: number) => {
        const outside = p.lane === (sign < 0 ? 0 : network.count - 1);
        return p.position.clone().addScaledVector(p.up, -.014)
          .addScaledVector(p.right, sign * (ROAD_HALF_WIDTH + (outside && p.stunt ? shoulder(p.t) : 0)));
      };
      for (let j = 0; j < row.length; j++) {
        const a = row[j], b = row[j + 1];
        const left = edge(a, -1), right = edge(a, 1);
        vertices.push(left, right);
        if (!b) break;
        const end = edge(b, -1);
        const width = Math.max(0, end.clone().sub(right).dot(course.points[index].right));
        for (let k = 1; k < 8; k++) {
          const u = k / 8;
          vertices.push(right.clone().lerp(end, u*u*(3-2*u))
            .addScaledVector(a.right, width*u*(1-u)**2)
            .addScaledVector(b.right, -width*u*u*(1-u)));
        }
      }
      return vertices;
    }
    function rampSurface(index: number) {
      const p = course.points[index];
      const first = surfaces.positions.length / 3;
      const a = apron(index), b = apron(index+1);
      tint.setHex(network.problems.has(p.piece) ? 0xa5262d : naturalRoad ? 0x626461 : 0x36373a);
      for (const [j, row] of [a,b].entries()) {
        const frame = course.points[index+j];
        for (const pos of row) {
          surfaces.positions.push(pos.x, pos.y, pos.z);
          surfaces.colors.push(tint.r,tint.g,tint.b);
          deckUv.push(previous.copy(pos).sub(frame.position).dot(frame.right)/3.4,frame.s/3.4);
        }
      }
      for (let k = 1; k < a.length; k++) {
        const q = first + k, r = q + a.length;
        surfaces.indices.push(q-1, r-1, q, q, r-1, r);
        const lip = course.points[index+2]?.gap ? b : course.points[index-1]?.gap ? a : null;
        if (lip) {
          const v = fascia.positions.length / 3;
          for (const pos of [lip[k-1], lip[k]]) fascia.positions.push(pos.x,pos.y,pos.z,pos.x,pos.y-DECK_DEPTH,pos.z);
          fascia.indices.push(v,v+1,v+2,v+2,v+1,v+3);
        }
      }
    }
    let instance = 0;
    for (let i = chunk.from; i < chunk.to; i += stride) {
      if (course.points[i].gap || course.points[Math.min(i + stride, chunk.to)].gap) continue;
      const kind = layout.pieces[course.points[i].piece].kind;
      if (kind === 'tunnel') {
        const a = course.points[i], b = course.points[Math.min(i + stride, chunk.to)];
        const wall = (network.count * LANE_SPACE) / 2 + .13;
        const first = casing.positions.length / 3;
        for (const point of [a, b]) for (const [offset, height] of [[-wall, -.05], [-wall, 1.18], [-wall * .76, 1.58], [wall * .76, 1.58], [wall, 1.18], [wall, -.05]]) {
          previous.copy(point.position).addScaledVector(point.right, offset).addScaledVector(point.up, height);
          casing.positions.push(previous.x, previous.y, previous.z);
          casingUv.push(height > 1.5 ? (.5*offset/wall) : 0,point.s/6);
        }
        for (let n = 0; n < 5; n++) casing.indices.push(first+n, first+n+6, first+n+1, first+n+1, first+n+6, first+n+7);
      }
      const firstFace = surfaces.indices.length / 3;
      const ramp = course.points[i].stunt;
      if (ramp) rampSurface(i);
      const flat = kind === 'shuffle' && network.flatShuffle;
      if (flat) {
        const a = course.points[i], b = course.points[Math.min(i + stride, chunk.to)];
        const width = (network.count - 1) * LANE_SPACE + ROAD_HALF_WIDTH * 2;
        strip(a, b, 0, width, -.014, surfaces);
        tint.setHex(network.problems.has(a.piece) ? 0xa5262d : naturalRoad ? 0x666866 : 0x36373a);
        for (let n = 0; n < 4; n++) surfaces.colors.push(tint.r, tint.g, tint.b);
        for (const side of [-1, 1]) {
          strip(a, b, side * (width / 2 - .02), .045, .008, edges);
          tint.setHex(0xf0ede4);
          for (let n = 0; n < 4; n++) edges.colors.push(tint.r, tint.g, tint.b);
          const first = fascia.positions.length / 3;
          for (const point of [a, b]) for (const height of [-DECK_DEPTH, -.02]) {
            previous.copy(point.position).addScaledVector(point.right, side * width / 2).addScaledVector(point.up, height);
            fascia.positions.push(previous.x, previous.y, previous.z);
          }
          fascia.indices.push(first, first + 1, first + 2, first + 1, first + 3, first + 2);
        }
      }
      for (const [lane, route] of network.courses.entries()) {
        const a = route.points[i];
        const b = route.points[Math.min(i + stride, chunk.to)];
        if (lane && a.merged && b.merged) continue;
        if (!flat && !ramp) {
          strip(a, b, 0, ROAD_HALF_WIDTH * 2, -.014, surfaces);
          const invalid = network.problems.has(a.piece);
          tint.setHex(invalid ? 0xa5262d : naturalRoad ? 0x626461 : a.piece % 2 ? 0x313236 : 0x36373a);
          for (let n = 0; n < 4; n++) surfaces.colors.push(tint.r, tint.g, tint.b);
        }
        if (naturalRoad && !a.merged && a.up.y > .89 && b.up.y > .89 && grounded.has(kind) && !flat) {
          for (const side of [-1, 1]) {
            if (lane !== (side === -1 ? 0 : network.count - 1)) continue;
            const first = shoulders.positions.length / 3;
            for (const point of [a, b]) for (const edge of [0, 1]) {
              const reach = 1.07 + Math.sin(point.position.x*.081 + point.position.z*.13)*.32;
              previous.copy(point.position).addScaledVector(point.right, side * (ROAD_HALF_WIDTH + reach * edge))
                .addScaledVector(point.up, -.07 - edge * .45);
              shoulders.positions.push(previous.x, previous.y, previous.z);
            }
            shoulders.indices.push(first, first + 2, first + 1, first + 1, first + 2, first + 3);
          }
        }
        if (detailed) strip(a, b, 0, .064, -.005, slot);
        for (const side of [-.09, .09]) strip(a, b, side, detailed ? .042 : .063, .003, guides);
        if (!flat) for (const side of [-1, 1]) {
          if (!a.merged && kind !== 'shuffle' && (ramp ? a.lane : lane) !== (side < 0 ? 0 : network.count - 1)) continue;
          const first = fascia.positions.length / 3;
          for (const point of [a, b]) for (const height of [-DECK_DEPTH, -.02]) {
            const extra = ramp && point.stunt ? shoulder(point.t) : 0;
            previous.copy(point.position).addScaledVector(point.right, side * (ROAD_HALF_WIDTH + extra)).addScaledVector(point.up, height);
            fascia.positions.push(previous.x, previous.y, previous.z);
          }
          fascia.indices.push(first, first + 1, first + 2, first + 1, first + 3, first + 2);
          const curved = !ramp && Math.abs(a.curvature.dot(a.right)) > .006 || kind === 'bridge' || kind === 'shuffle';
          strip(a, b, side * .815, curved ? .15 : .048, .008, edges);
          if (curved && (a.position.y > .7 || detailed && kind !== 'loop' && kind !== 'doubleLoop' && kind !== 'asyncLoop')) {
            strip(a, b, side * .854, .072, .32, guides);
            strip(a, b, side * .853, .054, .22, guides);
          }
          tint.setHex(curved && Math.floor(a.s / 1.5) % 2 ? 0xc63329 : 0xf0ede4);
          for (let n = 0; n < 4; n++) edges.colors.push(tint.r, tint.g, tint.b);
        }
        if ((kind === 'start' || network.flatShuffle && a.piece === 0) && a.s < 1.3) for (let n = 0; n < 6; n++) {
          strip(a, b, (n - 2.5) * .26, .26, .014, edges);
          tint.setHex((n + Number(a.s > .6)) % 2 ? 0x222327 : 0xefede5);
          for (let k = 0; k < 4; k++) edges.colors.push(tint.r, tint.g, tint.b);
        }
        if (detailed && b.piece !== a.piece) {
          const first = slot.positions.length / 3;
          for (const point of [b.position.clone().addScaledVector(b.forward, -.035), b.position]) {
            for (const side of [-1, 1]) {
              previous.copy(point).addScaledVector(b.right, side * .85).addScaledVector(b.up, .012);
              slot.positions.push(previous.x, previous.y, previous.z);
            }
          }
          slot.indices.push(first, first + 2, first + 1, first + 1, first + 2, first + 3);
        }
        if (!flat && detailed && Math.floor((i - chunk.from) / stride) % tieStride === 0) {
          pivot.quaternion.setFromRotationMatrix(basis.makeBasis(a.right, a.up, a.forward));
          pivot.position.copy(a.position).addScaledVector(a.up, -.145);
          pivot.scale.set(1.72, .11, .13);
          pivot.updateMatrix();
          ties.setMatrixAt(instance++, pivot.matrix);
        }
      }
      for (let f = firstFace; f < surfaces.indices.length / 3; f++) pickPieces.push(course.points[i].piece);
    }
    const floor = new BufferGeometry();
    floor.setAttribute('position', new Float32BufferAttribute(surfaces.positions, 3));
    floor.setAttribute('color', new Float32BufferAttribute(surfaces.colors, 3));
    floor.setAttribute('uv', new Float32BufferAttribute(deckUv, 2));
    floor.setIndex(surfaces.indices);
    floor.computeVertexNormals();
    const strips = new BufferGeometry();
    strips.setAttribute('position', new Float32BufferAttribute(guides.positions, 3));
    strips.setIndex(guides.indices);
    strips.computeVertexNormals();
    const road = new Mesh(floor, detailed ? detailedDecking : decking);
    road.receiveShadow = true;
    road.castShadow = detailed;
    road.customDepthMaterial = deckShadow;
    road.userData.pieces = new Uint16Array(pickPieces);
    const metal = new Mesh(strips, rail);
    metal.receiveShadow = true;
    group.add(road, metal);
    for (const [shape, material] of [[fascia, sleepers], [slot, slotMaterial], [edges, curbMaterial], [shoulders, vergeMaterial]] as const) {
      if (!shape.indices.length) continue;
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new Float32BufferAttribute(shape.positions, 3));
      if ('colors' in shape) geometry.setAttribute('color', new Float32BufferAttribute(shape.colors, 3));
      if (shape === shoulders) {
        const texture = new Float32Array(shape.positions.length / 3 * 2);
        for (let i = 0; i < shape.positions.length; i += 3) {
          texture[i / 3 * 2] = shape.positions[i] * .38;
          texture[i / 3 * 2 + 1] = shape.positions[i + 2] * .38;
        }
        geometry.setAttribute('uv', new Float32BufferAttribute(texture, 2));
      }
      geometry.setIndex(shape.indices);
      geometry.computeVertexNormals();
      const mesh = new Mesh(geometry, material);
      mesh.receiveShadow = shape === shoulders;
      mesh.castShadow = detailed && shape === fascia;
      group.add(mesh);
    }
    if (casing.indices.length) {
      const canopy = new BufferGeometry();
      canopy.setAttribute('position', new Float32BufferAttribute(casing.positions, 3));
      canopy.setAttribute('uv',new Float32BufferAttribute(casingUv,2));
      canopy.setIndex(casing.indices);
      canopy.computeVertexNormals();
      const arch=new Mesh(canopy,tunnelShell);
      arch.castShadow = detailed;
      group.add(arch);
    }
    if (detailed && instance) { ties.count = instance; group.add(ties); }
    const structure = [];
    for (let i = chunk.from; i < chunk.to; i++) {
      const frame = supports.get(i);
      if (frame) structure.push(...frame);
    }
    if (structure.length) {
      const columns = new InstancedMesh(deck, sleepers, structure.length);
      const matrix = new Matrix4();
      for (const [i, part] of structure.entries()) {
        matrix.compose(part.center, part.rotation, part.size);
        columns.setMatrixAt(i, matrix);
      }
      columns.receiveShadow=true;
      columns.castShadow=detailed;
      group.add(columns);
    }
    scene.add(group);
    return group;
  }

  const gantry = new Group();
  const gantryMetal = new MeshStandardMaterial({ color: 0x33404a, roughness: .7 });
  const lampMaterials = [0xff373f, 0xffc33e, 0x6bfd63].map(color => new MeshBasicMaterial({ color }));
  const plaque = document.createElement('canvas');
  plaque.width = 224;
  plaque.height = 64;
  const plaqueInk = plaque.getContext('2d')!;
  const plaqueTexture = new CanvasTexture(plaque);
  plaqueTexture.colorSpace = SRGBColorSpace;
  function beam(material: MeshBasicMaterial | MeshStandardMaterial, x: number, y: number, z: number, w: number, h: number, d: number) {
    const mesh = new Mesh(deck, material);
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    gantry.add(mesh);
    return mesh;
  }
  const leftPost = beam(gantryMetal, 0, 1.6, 0, .28, 3.2, .30);
  const rightPost = beam(gantryMetal, 0, 1.6, 0, .28, 3.2, .30);
  const crossbar = beam(gantryMetal, 0, 3.2, 0, 1, .41, .32);
  beam(new MeshBasicMaterial({ map: plaqueTexture }), 0, 3.57, -.10, 2.45, .70, .31);
  lampMaterials.forEach((lamp, index) => beam(lamp, (index - 1) * .55, 3.18, -.19, .23, .23, .10));
  gantry.visible = false;
  scene.add(gantry);
  let gantryKey = '';
  function startSignal(phase?: 'red' | 'amber' | 'green', place?: number) {
    gantry.visible = !!phase && !!course?.points.length;
    const state = String(phase) + ':' + (place ?? '');
    if (!phase || gantryKey === state) return;
    gantryKey = state;
    const active = ['red', 'amber', 'green'].indexOf(phase);
    for (const [index, lamp] of lampMaterials.entries()) lamp.color.setHex(index === active ? [0xff373f, 0xffc33e, 0x6bfd63][index] : 0x252730);
    plaqueInk.fillStyle = '#172332';
    plaqueInk.fillRect(0, 0, plaque.width, plaque.height);
    plaqueInk.fillStyle = '#f2fbdf';
    plaqueInk.textAlign = 'center';
    plaqueInk.font = 'bold 34px sans-serif';
    plaqueInk.fillText(place ? String(place) + '-е место' : 'CARDRIVE', 112, 44);
    plaqueTexture.needsUpdate = true;
  }

  let worldEffects = true;
  let padMesh: InstancedMesh | undefined;
  let activePads: BoostPads | undefined;
  let padRevision = -1;
  const padMaterial = new MeshBasicMaterial();

  function showBoosts(boosts?: BoostPads) {
    if (activePads !== boosts) {
      if (padMesh) { padMesh.removeFromParent(); padMesh.dispose(); }
      activePads = boosts;
      padMesh = undefined;
      padRevision = -1;
      if (boosts?.pads.length) {
        padMesh = new InstancedMesh(deck, padMaterial, boosts.pads.length);
        padMesh.frustumCulled = false;
        scene.add(padMesh);
      }
    }
    if (!padMesh || !boosts || padRevision === boosts.revision) return;
    padRevision = boosts.revision;
    for (const [index, pad] of boosts.pads.entries()) {
      const course = network.courses[pad.lane];
      const point = course?.points[course.offsets[pad.piece] + 1];
      if (!point) continue;
      pivot.position.copy(point.position).addScaledVector(point.up, .029);
      pivot.quaternion.setFromRotationMatrix(basis.makeBasis(point.right, point.up, point.forward));
      pivot.scale.set(1.38, .025, 2.2);
      pivot.updateMatrix();
      padMesh.setMatrixAt(index, pivot.matrix);
      padMesh.setColorAt(index, tint.setHex(pad.blue ? 0x379bff : 0x94ff59));
    }
    padMesh.instanceMatrix.needsUpdate = true;
    if (padMesh.instanceColor) padMesh.instanceColor.needsUpdate = true;
  }
  function replace(nextNetwork: Network, nextLayout: Layout) {
    showBoosts();

    for (const chunk of chunks) {
      dispose(chunk.low);
      if (chunk.high) dispose(chunk.high);
    }
    network = nextNetwork;
    course = nextNetwork.base;
    layout = nextLayout;
    startSignal();
    const start = course.points[0];
    if (start) {
      const postOffset = network.count * LANE_SPACE / 2 + .75;
      leftPost.position.x = -postOffset;
      rightPost.position.x = postOffset;
      crossbar.scale.x = 2 * postOffset + .35;
      gantry.position.copy(start.position).addScaledVector(start.forward, 3);
      gantry.quaternion.setFromRotationMatrix(basis.makeBasis(start.right, start.up, start.forward));
    }
    const kinds = layout.pieces.map(piece => piece.kind);
    const floor = layout.board ? tableSurface(network, kinds) : -.67;
    const groundScale = (layout.boardSize ?? LEGACY_BOARD_SIZE) / BOARD_SIZE;
    grid.scale.set(groundScale, 1, groundScale);
    surface.scale.set(groundScale, 1, groundScale);
    grid.position.set(layout.board?.[0] ?? 0, floor + .035, layout.board?.[1] ?? 0);
    surface.position.set(grid.position.x, floor - .75, grid.position.z);
    supports = trackSupports(network, kinds, floor, Boolean(layout.board));
    const environment = world.replace(network, layout, floor);
    surface.material.color.setHex(environment.floorColor);
    landscapeEnabled = environment.hasWorld;
    renderer.domElement.dataset.biomes = environment.biomes.join(',');
    const list=document.getElementById('nature-result');
    if(list) {
      const names=environment.biomes.map(id=>biomes[id]);
      list.textContent=names.length?'На трассе · '+names.join(', '):'';
    }
    grid.visible = !environment.hasWorld;
    mist.density = layout.world?.weather === 'fog' ? .016 : .003;
    surface.visible = !!layout.board;
    contact.geometry.dispose();
    contact.geometry = new BufferGeometry();
    contact.visible = Boolean(layout.board && !environment.hasWorld);
    if (contact.visible) {
      const vertices: number[] = [], faces: number[] = [];
      const half = network.count * LANE_SPACE * .5 + .35;
      let previous = -Infinity;
      for (const [index, p] of course.points.entries()) {
        if (index < course.points.length - 1 && p.s - previous < 2) continue;
        const offset = vertices.length / 3;
        for (const sign of [-1, 1]) {
          vertices.push(p.position.x + .32 * p.position.y + p.right.x * half * sign,
            floor + .02, p.position.z - .19 * p.position.y + p.right.z * half * sign);
        }
        if (offset > 0 && !p.gap && !course.points[index-1]?.gap) faces.push(offset - 2, offset, offset - 1, offset - 1, offset, offset + 1);
        previous = p.s;
      }
      contact.geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
      contact.geometry.setIndex(faces);
    }
    grid.material.transparent = true;
    grid.material.opacity = layout.board ? .34 : .6;
    chunks = [];
    outline.geometry.dispose();
    outline.geometry = new LineGeometry();
    const positions: number[] = [], colors: number[] = [];
    let last = -Infinity;
    for (const [i, p] of course.points.entries()) {
      if (i < course.points.length - 1 && p.s - last < 7) continue;
      positions.push(p.position.x, p.position.y + .15, p.position.z);
      tint.setHex(network.problems.has(p.piece) ? 0xe52a45 : p.position.y > 3 ? 0x98ecfa : 0x49a9c5);
      colors.push(tint.r, tint.g, tint.b);
      last = p.s;
    }
    if (positions.length >= 6) outline.geometry.setPositions(positions).setColors(colors);

    for (let from = 0; from < course.points.length - 1; from += 280) {
      const to = Math.min(from + 280, course.points.length - 1);
      const center = course.points[(from + to) >> 1].position;
      let radius = 0;
      for (let i = from; i <= to; i++) {
        const p = course.points[i];
        radius = Math.max(radius, p.position.distanceTo(center));
        if (p.stunt) for (const route of network.courses) radius = Math.max(radius, route.points[i].position.distanceTo(center) + 2);
      }
      const chunk = { from, to, center, radius } as Chunk;
      chunk.low = chunkModel(chunk, false);
      chunks.push(chunk);
    }
    selector.visible = ghost.visible = false;
    tracked = false;
  }

  function focus(index?: number) {
    const points = index === undefined ? course.points : course.points.slice(course.offsets[index], (course.offsets[index + 1] ?? course.points.length - 1) + 1);
    if (!points.length) return;
    const bounds = new Box3();
    for (const point of points) bounds.expandByPoint(point.position);
    const center = bounds.getCenter(new Vector3());
    let radius = 3;
    for (const point of points) radius = Math.max(radius, point.position.distanceTo(center));
    if (index !== undefined && !points.some(p=>p.stunt)) {
      selector.geometry.setFromPoints(points.map(p => p.position.clone().addScaledVector(p.up, .27)));
      selector.geometry.computeBoundingSphere();
      selector.visible = true;
    } else selector.visible = false;
    const coastal = index === undefined && layout.world && resolveTheme(layout.world) === 'coast';
    camera.position.copy(center).add(new Vector3(radius * (coastal ? -1.08 : .94), radius * (coastal ? .95 : 1.22),
      radius * (coastal ? -.53 : -1.01)));
    camera.up.set(0, 1, 0);
    camera.far = Math.max(BOARD_SIZE * 1.75, radius * 4);
    camera.updateProjectionMatrix();
    orbit.target.copy(center);
    orbit.update();
  }

  function setMode(value: typeof mode, isOverview = false) {
    if (mode !== value) tracked = false;
    mode = value;
    overview = isOverview;
    orbit.enabled = mode === 'free';
    size();
    if (overview || mode === 'free') {
      camera.up.set(0, 1, 0);
      camera.far = Math.max(camera.far, BOARD_SIZE * 1.75);
      camera.updateProjectionMatrix();
    } else {
      camera.near = .045;
      camera.far = 710;
      camera.updateProjectionMatrix();
    }
  }

  let lastOrbitDistance = Infinity;
  let shadowRecovery = 0;
  function frame(driver: VisualDriver, dt: number, braking: boolean, rivals: VisualDriver[] = [],
    split?: { modes: readonly ('first' | 'chase')[]; colors: readonly number[] }) {
    if (!course) return;
    const activeCameras = split ? splitCameras.slice(0, split.modes.length) : [camera];
    if (!split) splitTracked.clear();
    models.forEach((toy, i) => toy.paint.color.setHex(split?.colors[i] ?? carColors[i]));
    const positions = activeCameras.map(view => view.position);
    const landscapeStatus = world.ready ? 'ready' : 'loading';
    if (renderer.domElement.dataset.landscape !== landscapeStatus) renderer.domElement.dataset.landscape = landscapeStatus;
    const ahead = mode === 'free' && !split ? [orbit.target] : activeCameras.map(view =>
      view.getWorldDirection(new Vector3()).multiplyScalar(118).add(view.position));
    const panoramic = mode === 'free' && !split && lastOrbitDistance > 430;
    const time = world.frame(camera.position, dt, layout, panoramic, worldEffects, positions, frameAverage, ahead);
    const settings = layout.world;
    const tier = worldTier(settings?.quality);
    const landscape = landscapeEnabled;
    const cycle = settings?.time === 'cycle';
    const sunset = settings?.time === 'sunset';
    const sunlight = cycle ? .06 + .94 * Math.max(0, .22 + .78 * Math.cos(time / 24))
      : settings?.time === 'night' ? .07 : sunset ? .57 : 1;
    rainFilm.value = settings?.weather==='rain' && worldEffects ? 1 : 0;
    const foggy = worldEffects && settings?.weather === 'fog';
    const weather = settings?.weather === 'rain' || settings?.weather === 'snow' ? .71 : 1;
    const elevation = sunset ? .17 : sunlight < .17 ? .14 : .29 + sunlight * .49;
    const azimuth = cycle ? .76 + time / 39 : .76;
    sunDirection.set(-Math.cos(azimuth), elevation, Math.sin(azimuth)).normalize();
    const dusk = sunset || cycle && sunlight < .65 && sunlight > .20;
    key.color.copy(landscape && dusk ? warmSun : whiteSun);
    key.intensity = landscape ? (.12 + 2.82 * sunlight) * weather * (foggy ? .52 : 1) : 2.4;
    hemisphere.color.copy(landscape ? dusk ? warm : cool : whiteSun);
    hemisphere.intensity = landscape ? (.32 + sunlight * 1.04) * (1.28 - weather * .28) : 1.65;
    rim.intensity = landscape ? .14 + sunlight * .19 : .65;
    if (landscape) ambience.copy(nightSky).lerp(dusk ? duskSky : daySky, Math.min(1, sunlight * 1.27));
    else ambience.setHex(0x73716f);
    if (landscape && (weather < 1 || foggy)) ambience.lerp(cool, foggy ? .64 : .42).multiplyScalar(.85);
    (scene.background as Color).copy(ambience);
    mist.color.copy(ambience);
    if (landscape && level(settings,'reflectionDetail') >= 2 && worldEffects) {
      scene.environment = environment(sunlight);
      scene.environmentIntensity = .28 + .38 * sunlight;
    } else scene.environment = null;
    const tone = worldEffect(settings, 'filmic') ? ACESFilmicToneMapping : NeutralToneMapping;
    if (tone !== previousTone) { renderer.toneMapping = tone; previousTone = tone; }
    const running = driver.course;
    const i = running.points.length > 1 ? pointIndex(running, driver.distance) : 0;
    const inTunnel = layout.pieces[running.points[i]?.piece]?.kind === 'tunnel';
    const exposure = landscape && worldEffect(settings, 'grading')
      ? (1.02 + (1-sunlight)*.46 + (1-weather)*.22) * (inTunnel ? 1.57 : 1) : 1.12;
    renderer.toneMappingExposure += (exposure-renderer.toneMappingExposure)*(1-Math.exp(-dt*2.8));
    if (dt > 0) frameAverage += (dt - frameAverage) * .045;
    if (automatic && scale === null && dt > 0) {
      if (++qualityFrames >= 105) {
        qualityFrames = 0;
        const target = frameAverage > .024 ? Math.max(.6, autoScale - .12)
          : frameAverage < .016 ? Math.min(1, autoScale + .06) : autoScale;
        if (target !== autoScale) { autoScale = target; size(); }
      }
    }
    const p: TrackPoint | undefined = running.points[i];
    if (p) {
      const q = running.points[i + 1] ?? p;
      const t = Math.min(1, Math.max(0, (driver.distance - p.s) / Math.max(.001, q.s - p.s)));
      location.copy(p.position).lerp(q.position, t);
      up.copy(p.up).lerp(q.up, t).normalize();
      forward.copy(p.forward).lerp(q.forward, t).normalize();
      model.car.position.copy(location).addScaledVector(up, .11);
      if (driver.jumping) model.car.position.copy(driver.airPosition);
      if (driver.state === 'crashed') model.car.position.copy(driver.fallingPosition);
      if (driver.pose) {
        model.car.position.copy(driver.pose.position);
        forward.copy(driver.pose.forward);
        up.copy(driver.pose.up);
      }
      model.car.up.copy(up);
      model.car.lookAt(next.copy(model.car.position).add(forward));
      if (driver.state === 'crashed') model.car.rotateZ(driver.elapsed * .11 + driver.fallingPosition.y * .22);
      if (driver.righting > 0) {
        const angle = Math.PI * driver.righting ** 2 * (3 - 2 * driver.righting);
        model.car.rotateZ(angle);
        model.car.position.addScaledVector(up, .72 * Math.sin(angle / 2));
      }
      for (const wheel of model.wheels) wheel.rotation.x = driver.distance / .25;
      model.tails.emissiveIntensity = braking ? 4.7 : .55;
      model.contact.visible = !driver.jumping && driver.state !== 'crashed';
      model.lights.emissiveIntensity = 1.6 + 2*(1-sunlight);
      model.car.visible = mode !== 'first' && !overview;
      if (mode !== 'free') {
        const first = mode === 'first';
        if (!first && driver.jumping && p.stunt) {
          forward.copy(course.points[i].forward);
          up.copy(course.points[i].up);
        }
        next.copy(model.car.position).addScaledVector(up, first ? .68 : 2.6).addScaledVector(forward, first ? .27 : -5.8);
        const mix = !tracked || first ? 1 : 1 - Math.exp(-dt * 9);
        camera.position.lerp(next, mix);
        look.copy(model.car.position).addScaledVector(forward, first ? 7 : 3).addScaledVector(up, first ? .52 : .35);
        cameraTarget.position.copy(camera.position);
        cameraTarget.up.copy(up);
        cameraTarget.lookAt(look);
        orientation.slerp(cameraTarget.quaternion, tracked ? 1 - Math.exp(-dt * (first ? 23 : 13)) : 1);
        camera.quaternion.copy(orientation);
        tracked = true;
      }
    } else model.car.visible = false;
    for (const [n, toy] of opponents.entries()) {
      const rival = rivals[n];
      toy.car.visible = !overview && !!rival && rival.course.points.length > 0;
      if (!rival || !toy.car.visible) continue;
      const index = pointIndex(rival.course, rival.distance);
      const a = rival.course.points[index], b = rival.course.points[index + 1] ?? a;
      const blend = Math.min(1, Math.max(0, (rival.distance - a.s) / Math.max(.001, b.s - a.s)));
      toy.car.position.copy(a.position).lerp(b.position, blend).addScaledVector(a.up, .11);
      if (rival.jumping) toy.car.position.copy(rival.airPosition);
      if (rival.state === 'crashed') toy.car.position.copy(rival.fallingPosition);
      if (rival.pose) toy.car.position.copy(rival.pose.position);
      toy.car.up.copy(rival.pose?.up ?? up.copy(a.up).lerp(b.up, blend).normalize());
      toy.car.lookAt(next.copy(toy.car.position).add(rival.pose?.forward ?? forward.copy(a.forward).lerp(b.forward, blend).normalize()));
      if (rival.state === 'crashed') toy.car.rotateZ(rival.elapsed * .11 + rival.fallingPosition.y * .22);
      if (rival.righting > 0) {
        const angle = Math.PI * rival.righting ** 2 * (3 - 2 * rival.righting);
        toy.car.rotateZ(angle);
        toy.car.position.addScaledVector(toy.car.up, .72 * Math.sin(angle / 2));
      }
      toy.tails.emissiveIntensity = rival.braking ? 4.7 : .55;
      toy.contact.visible = !rival.jumping && rival.state !== 'crashed';
      toy.lights.emissiveIntensity = model.lights.emissiveIntensity;
      for (const wheel of toy.wheels) wheel.rotation.x = rival.distance / .25;
    }
    if (split) {
      const cars = [driver, ...rivals];
      activeCameras.forEach((view, index) => {
        const car = cars[index];
        const toy = models[index];
        const first = split.modes[index] === 'first';
        const route = car.course;
        const n = pointIndex(route, car.distance);
        const a = route.points[n], b = route.points[n + 1] ?? a;
        const fraction = Math.max(0, Math.min(1, (car.distance - a.s) / Math.max(.001, b.s - a.s)));
        forward.copy(car.pose?.forward ?? next.copy(a.forward).lerp(b.forward, fraction)).normalize();
        up.copy(car.pose?.up ?? next.copy(a.up).lerp(b.up, fraction)).normalize();
        if (!first && car.jumping && a.stunt) {
          forward.copy(course.points[n].forward);
          up.copy(course.points[n].up);
        }
        const snap = !splitTracked.has(index);
        next.copy(toy.car.position).addScaledVector(up, first ? .68 : 2.6).addScaledVector(forward, first ? .27 : -5.8);
        view.position.lerp(next, snap ? 1 : 1 - Math.exp(-dt * (first ? 34 : 9)));
        cameraTarget.position.copy(view.position);
        cameraTarget.up.copy(up);
        look.copy(toy.car.position).addScaledVector(forward, first ? 7 : 3).addScaledVector(up, first ? .52 : .35);
        cameraTarget.lookAt(look);
        view.quaternion.slerp(cameraTarget.quaternion, snap ? 1 : 1 - Math.exp(-dt * (first ? 23 : 13)));
        splitTracked.add(index);
      });
    } else if (mode === 'free') orbit.update();
    lastOrbitDistance = camera.position.distanceTo(orbit.target);
    if (mode === 'free') {
      const near = Math.max(.045, lastOrbitDistance * .003);
      if (Math.abs(camera.near - near) > .015) {
        camera.near = near;
        camera.updateProjectionMatrix();
      }
    }
    if (p && !layout.board && mode !== 'free') {
      grid.position.x = Math.round(p.position.x / 100) * 100;
      grid.position.z = Math.round(p.position.z / 100) * 100;
      grid.position.y = Math.min(-.67, p.position.y - .67);
    }
    mist.density = landscape ? mode === 'free'
      ? Math.min(foggy ? .007 : .0019, (foggy ? .89 : .24) / Math.max(1, lastOrbitDistance))
      : foggy ? .010 : settings?.weather === 'rain' ? .0042 : .0019
      : mode === 'free' ? Math.min(.002, .45 / Math.max(1, lastOrbitDistance)) : .0022;
    outline.visible = !layout.board && mode === 'free' && lastOrbitDistance > 550 && course.points.length > 1;
    const visibleRadius = mode === 'free' ? (lastOrbitDistance > 300 ? 24000 : 660) : 590;
    for (const chunk of chunks) {
      const distance = Math.min(...activeCameras.map(view => view.position.distanceTo(chunk.center))) - chunk.radius;
      const visible = distance < visibleRadius;
      const high = visible && detail && distance < (split ? 54 : 64) && (!!split || mode === 'free' || Math.abs(i - (chunk.from + chunk.to) / 2) < 1900 || i < 300);
      if (high && !chunk.high) chunk.high = chunkModel(chunk, true);
      if (chunk.high) {
        chunk.high.visible = high;
        if (distance > 165) { dispose(chunk.high); chunk.high = undefined; }
      }
      chunk.low.visible = visible && !high;
    }
    if (frameAverage > .051) shadowRecovery = 100;
    else if (shadowRecovery > 0 && frameAverage < .036) shadowRecovery--;
    const dynamicShadows = Boolean(!split && landscape && worldEffects && !panoramic && detail && !mobile && sunlight > .20
      && worldEffect(settings, 'shadows') && !shadowRecovery);
    renderer.shadowMap.enabled = dynamicShadows;
    cascades(camera.position,sunDirection,level(settings, 'shadowDetail'),dynamicShadows);
    sky.mesh.visible = landscape;
    const clouds = landscape && worldEffects && worldEffect(settings, 'clouds');
    if (sky.mesh.visible) sky.frame(camera.position, sunlight, time, ambience, clouds, sunDirection, foggy, level(settings,'cloudDetail'), weather);
    world.light(positions, { direction: sunDirection, sky: ambience, daylight: sunlight, time }, frameAverage, panoramic, worldEffects);
    if (!diagnostics.hidden) renderer.info.reset();
    if (!split) {
      if (!(settings && landscape && worldEffects && !mobile && post.render(settings, panoramic, frameAverage, ('speed' in driver && typeof driver.speed === 'number' && driver.speed > 5)))) {
        renderer.render(scene, camera);
      }
      showDiagnostics(performance.now(), frameAverage);
      return;
    }
    renderer.getSize(viewportSize);
    const w = viewportSize.x, h = viewportSize.y;
    const halfW = Math.floor(w / 2), halfH = Math.floor(h / 2);
    const count = activeCameras.length;
    renderer.setScissorTest(true);
    activeCameras.forEach((view, index) => {
      const x = index === 1 || count === 4 && index === 2 ? halfW : 0;
      const y = count > 2 && index > 1 ? halfH : 0;
      const width = count === 3 && index === 2 ? w : x ? w - halfW : halfW;
      const height = count === 2 ? h : y ? h - halfH : halfH;
      const aspect = width / Math.max(1, height);
      if (view.aspect !== aspect) { view.aspect = aspect; view.updateProjectionMatrix(); }
      renderer.setViewport(x, y, width, height);
      renderer.setScissor(x, y, width, height);
      models[index].car.visible = split.modes[index] !== 'first';
      if (sky.mesh.visible) sky.frame(view.position, sunlight, time, ambience, clouds, sunDirection, foggy, level(settings,'cloudDetail'), weather);
      world.weather(view.position, layout, worldEffects);
      renderer.render(scene, view);
      models[index].car.visible = true;
    });
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, w, h);
    showDiagnostics(performance.now(), frameAverage);
  }

  function pick(x: number, y: number) {
    const bounds = renderer.domElement.getBoundingClientRect();
    pointer.set(2 * (x - bounds.left) / bounds.width - 1, 1 - 2 * (y - bounds.top) / bounds.height);
    raycaster.setFromCamera(pointer, camera);
    const roads = chunks.flatMap(chunk => {
      if (chunk.high?.visible) return [chunk.high.children[0]];
      return chunk.low.visible ? [chunk.low.children[0]] : [];
    });
    const hit = raycaster.intersectObjects(roads, false)[0];
    if (!hit || hit.faceIndex == null) return -1;
    return hit.object.userData.pieces[hit.faceIndex] ?? -1;
  }
  function preview(piece?: Piece, index = 0) {
    ghost.visible = !!piece;
    if (!piece) return;
    const anchor = course.points[course.offsets[index] ?? course.points.length - 1];
    const routes = compileLayout({ name: 'Превью', pieces: [piece], lanes: network.count }, false).courses;
    if (anchor) basis.makeBasis(anchor.right, anchor.up, anchor.forward).setPosition(anchor.position);
    else basis.identity();
    const points: Vector3[] = [];
    for (const route of routes) for (let i = 1; i < route.points.length; i++) {
      const a = route.points[i - 1], b = route.points[i];
      if (a.gap || b.gap) continue;
      points.push(a.position.clone().addScaledVector(a.up, .16).applyMatrix4(basis),
        b.position.clone().addScaledVector(b.up, .16).applyMatrix4(basis));
    }
    ghost.geometry.setFromPoints(points);
    ghost.geometry.computeBoundingSphere();
  }
  return { replace, focus, setMode, setDiagnostics(enabled: boolean) { diagnostics.hidden = !enabled; renderer.info.autoReset = !enabled; }, resetSplit: () => splitTracked.clear(), setWorldEffects: (enabled: boolean) => { worldEffects = enabled; }, showBoosts, startSignal, frame, pick, preview, element: renderer.domElement,
    quality(mode: 'auto' | 'high' | 'fast', resolution: number | null) {
      automatic = mode === 'auto';
      detail = mode === 'high' || automatic && !mobile;
      scale = resolution;
      autoScale = 1;
      frameAverage = 1 / 60;
      qualityFrames = 0;
      size();
    },
    stats() { return renderer.info.render; },
  };
}
