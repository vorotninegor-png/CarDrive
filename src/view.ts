
import {
  ACESFilmicToneMapping, Box3, Quaternion, DoubleSide, Float32BufferAttribute, BoxGeometry, BufferGeometry, Color, CylinderGeometry, DirectionalLight,
  CanvasTexture, FogExp2, GridHelper, Group, HemisphereLight, InstancedMesh, Line, LineSegments, LineBasicMaterial, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  Object3D, PerspectiveCamera, Raycaster, RepeatWrapping, Scene, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { BOARD_SIZE } from './board';
import { pointIndex, type Driver } from './driver';
import { compileLayout, LANE_SPACE, type Network } from './network';
import type { Course, Kind, Layout, Piece, TrackPoint } from './track';


const deck = new BoxGeometry();
const rail = new MeshStandardMaterial({ color: 0xcec8b8, metalness: .44, roughness: .32, side: DoubleSide });
const slotMaterial = new MeshStandardMaterial({ color: 0x0b0d10, roughness: .86, side: DoubleSide });
const curbMaterial = new MeshStandardMaterial({ roughness: .6, vertexColors: true, side: DoubleSide });
const decking = new MeshStandardMaterial({ roughness: .55, metalness: .18, vertexColors: true, side: DoubleSide });
const tunnelShell = new MeshStandardMaterial({ color: 0x41546c, roughness: .69, side: DoubleSide });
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

function toy(color = 0xe76130) {
  const car = new Group();
  const paint = new MeshStandardMaterial({ color, metalness: .22, roughness: .32 });
  const dark = new MeshStandardMaterial({ color: 0x111e31, roughness: .63 });
  const glass = new MeshStandardMaterial({ color: 0x2e678c, metalness: .34, roughness: .2 });
  const lights = new MeshStandardMaterial({ color: 0xd2f4ff, emissive: 0x6edaff, emissiveIntensity: .4 });
  const tails = new MeshStandardMaterial({ color: 0xd80b24, emissive: 0xff1739, emissiveIntensity: .28 });
  function box(w: number, h: number, d: number, x: number, y: number, z: number, material: MeshStandardMaterial) {
    const mesh = new Mesh(new BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    car.add(mesh);
    return mesh;
  }
  box(1.19, .23, 2.17, 0, .18, 0, paint);
  box(1.03, .18, .71, 0, .28, .65, paint);
  box(.86, .32, .88, 0, .412, -.16, glass);
  box(.82, .07, .55, 0, .59, -.19, paint);
  box(1.16, .09, .31, 0, .35, -.95, dark);
  box(.36, .045, .78, 0, .395, .67, lights);
  const wheels: Group[] = [];
  for (const x of [-.56, .56]) {
    box(.29, .065, .05, x * .7, .27, 1.095, lights);
    box(.25, .065, .05, x * .76, .24, -1.093, tails);
    for (const z of [-.66, .62]) {
      const wheel = new Group();
      const tire = new Mesh(new CylinderGeometry(.25, .25, .21, 18).rotateZ(Math.PI / 2), dark);
      const hub = new Mesh(new CylinderGeometry(.115, .115, .224, 14).rotateZ(Math.PI / 2), rail);
      const spoke = new Mesh(new BoxGeometry(.028, .178, .038), dark);
      spoke.position.x = Math.sign(x) * .116;
      wheel.position.set(x, .176, z);
      wheel.add(tire, hub, spoke);
      car.add(wheel);
      wheels.push(wheel);
    }
  }
  return { car, wheels, tails };
}

export function view(host: HTMLElement) {
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  renderer.domElement.setAttribute('aria-label', 'Трёхмерная трасса');
  host.append(renderer.domElement);
  const scene = new Scene();
  scene.background = new Color(0x73716f);
  const mist = new FogExp2(0x73716f, .002);
  scene.fog = mist;
  const grid = new GridHelper(BOARD_SIZE, 42, 0xa49e9a, 0xbdb6af);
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
  scene.add(key, rim, new HemisphereLight(0xfff3e7, 0x605c58, 1.65));
  const camera = new PerspectiveCamera(63, 1, .045, 900);
  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.enableDamping = true;
  orbit.dampingFactor = .13;
  orbit.maxDistance = 30000;
  const model = toy();
  const opponents = [0x58b9ee, 0xa4c641, 0xd86ac5].map(color => toy(color));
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
  const supportGrid = new Map<string, TrackPoint[]>();
  const supportCell = (x: number, z: number) => Math.floor(x / 8) + ':' + Math.floor(z / 8);
  let course: Course;
  let network: Network;
  let layout: Layout;
  let mode: 'chase' | 'first' | 'free' = 'free';
  let detail = true;
  let overview = true;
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
    renderer.setPixelRatio(Math.min(devicePixelRatio, detail ? 1.5 : 1));
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.setViewOffset(w, h, overview ? -Math.min(w * .14, 165) : 0, 0, w, h);
  }
  new ResizeObserver(size).observe(host);
  size();

  function chunkModel(chunk: Chunk, detailed: boolean) {
    const group = new Group();

    const stride = detailed ? 1 : 2;
    const segments = Math.ceil((chunk.to - chunk.from) / stride);
    const tieStride = detailed ? 5 : 1;
    const ties = new InstancedMesh(deck, sleepers, detailed ? Math.ceil(segments / tieStride) * network.count : 0);
    const surfaces = { positions: [] as number[], colors: [] as number[], indices: [] as number[] };
    const guides = { positions: [] as number[], indices: [] as number[] };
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
      }
      target.indices.push(first, first + 2, first + 1, first + 1, first + 2, first + 3);
    }
    let instance = 0;
    for (let i = chunk.from; i < chunk.to; i += stride) {
      const kind = layout.pieces[course.points[i].piece].kind;
      if (kind === 'tunnel') {
        const a = course.points[i], b = course.points[Math.min(i + stride, chunk.to)];
        const wall = (network.count * LANE_SPACE) / 2 + .13;
        const first = casing.positions.length / 3;
        for (const point of [a, b]) for (const [offset, height] of [[-wall, -.05], [-wall, 1.18], [-wall * .76, 1.58], [wall * .76, 1.58], [wall, 1.18], [wall, -.05]]) {
          previous.copy(point.position).addScaledVector(point.right, offset).addScaledVector(point.up, height);
          casing.positions.push(previous.x, previous.y, previous.z);
        }
        for (let n = 0; n < 5; n++) casing.indices.push(first+n, first+n+6, first+n+1, first+n+1, first+n+6, first+n+7);
      }
      for (const [lane, route] of network.courses.entries()) {
        const a = route.points[i];
        const b = route.points[Math.min(i + stride, chunk.to)];
        strip(a, b, 0, 1.72, -.014, surfaces);
        const invalid = network.problems.has(a.piece);
        tint.setHex(invalid ? 0xa5262d : a.piece % 2 ? 0x313236 : 0x36373a);
        for (let n = 0; n < 4; n++) surfaces.colors.push(tint.r, tint.g, tint.b);
        if (detailed) strip(a, b, 0, .064, -.005, slot);
        for (const side of [-.09, .09]) strip(a, b, side, detailed ? .042 : .063, .003, guides);
        for (const side of [-1, 1]) {
          if (kind !== 'shuffle' && lane !== (side < 0 ? 0 : network.count - 1)) continue;
          const first = fascia.positions.length / 3;
          for (const point of [a, b]) for (const height of [-.23, -.02]) {
            previous.copy(point.position).addScaledVector(point.right, side * .86).addScaledVector(point.up, height);
            fascia.positions.push(previous.x, previous.y, previous.z);
          }
          fascia.indices.push(first, first + 1, first + 2, first + 1, first + 3, first + 2);
          const curved = Math.abs(a.curvature.dot(a.right)) > .006 || kind === 'bridge' || kind === 'shuffle';
          strip(a, b, side * .815, curved ? .15 : .048, .008, edges);
          if (curved && (a.position.y > .7 || detailed && kind !== 'loop' && kind !== 'doubleLoop' && kind !== 'asyncLoop')) {
            strip(a, b, side * .854, .072, .32, guides);
            strip(a, b, side * .853, .054, .22, guides);
          }
          tint.setHex(curved && Math.floor(a.s / 1.5) % 2 ? 0xc63329 : 0xf0ede4);
          for (let n = 0; n < 4; n++) edges.colors.push(tint.r, tint.g, tint.b);
        }
        if (kind === 'start' && a.s < 1.3) for (let n = 0; n < 6; n++) {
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
        if (detailed && Math.floor((i - chunk.from) / stride) % tieStride === 0) {
          pivot.quaternion.setFromRotationMatrix(basis.makeBasis(a.right, a.up, a.forward));
          pivot.position.copy(a.position).addScaledVector(a.up, -.145);
          pivot.scale.set(1.72, .11, .13);
          pivot.updateMatrix();
          ties.setMatrixAt(instance++, pivot.matrix);
        }
      }
    }
    const floor = new BufferGeometry();
    floor.setAttribute('position', new Float32BufferAttribute(surfaces.positions, 3));
    floor.setAttribute('color', new Float32BufferAttribute(surfaces.colors, 3));
    floor.setIndex(surfaces.indices);
    floor.computeVertexNormals();
    const strips = new BufferGeometry();
    strips.setAttribute('position', new Float32BufferAttribute(guides.positions, 3));
    strips.setIndex(guides.indices);
    strips.computeVertexNormals();
    const road = new Mesh(floor, decking);
    road.userData.segment = { from: chunk.from, stride };
    group.add(road, new Mesh(strips, rail));
    for (const [shape, material] of [[fascia, sleepers], [slot, slotMaterial], [edges, curbMaterial]] as const) {
      if (!shape.indices.length) continue;
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new Float32BufferAttribute(shape.positions, 3));
      if ('colors' in shape) geometry.setAttribute('color', new Float32BufferAttribute(shape.colors, 3));
      geometry.setIndex(shape.indices);
      geometry.computeVertexNormals();
      group.add(new Mesh(geometry, material));
    }
    if (casing.indices.length) {
      const canopy = new BufferGeometry();
      canopy.setAttribute('position', new Float32BufferAttribute(casing.positions, 3));
      canopy.setIndex(casing.indices);
      canopy.computeVertexNormals();
      group.add(new Mesh(canopy, tunnelShell));
    }
    if (detailed) group.add(ties);
    {
      // Supports stop at the deck and leave the lower lane clear at an overpass.
      const bases: TrackPoint[] = [];
      let last = -Infinity;
      for (let i = chunk.from; i < chunk.to; i++) {
        const p = course.points[i];
        if (p.s - last < (p.position.y > .7 ? 9 : 16) || p.position.y < -.2 || p.up.y < .75) continue;
        if (!layout.board && p.position.y < .7) continue;
        bases.push(p);
        last = p.s;
      }
      if (bases.length) {
        const columns = new InstancedMesh(deck, sleepers, bases.length * 5);
        let column = 0;
        const width = network.count * LANE_SPACE;
        for (const p of bases) {
          const ground = -.67, height = p.position.y - ground - .16;
          const yaw = Math.atan2(p.forward.x, p.forward.z);
          for (const sign of [-1, 1]) {
            const foot = p.position.clone().addScaledVector(p.right, sign * (width * .39));
            let obstructed = false;
            if (height > 1) for (const x of [-8, 0, 8]) for (const z of [-8, 0, 8]) {
              for (const below of supportGrid.get(supportCell(foot.x + x, foot.z + z)) ?? []) {
                if (below.position.y < p.position.y - 1.1 && Math.abs(below.s - p.s) > 5
                  && Math.hypot(below.position.x - foot.x, below.position.z - foot.z) < width / 2 + .85) obstructed = true;
              }
            }
            if (obstructed) continue;
            pivot.rotation.set(0, yaw, 0);
            pivot.position.set(foot.x, ground + height / 2, foot.z);
            pivot.scale.set(.32, height, .38);
            pivot.updateMatrix();
            columns.setMatrixAt(column++, pivot.matrix);
            pivot.position.y = ground + .07;
            pivot.scale.set(.64, .14, .75);
            pivot.updateMatrix();
            columns.setMatrixAt(column++, pivot.matrix);
          }
          pivot.rotation.set(0, yaw, 0);
          pivot.position.copy(p.position);
          pivot.position.y -= .20;
          pivot.scale.set(width * .95, .2, .50);
          pivot.updateMatrix();
          columns.setMatrixAt(column++, pivot.matrix);
        }
        columns.count = column;
        group.add(columns);
      }
    }
    scene.add(group);
    return group;
  }

  function replace(nextNetwork: Network, nextLayout: Layout) {
    for (const chunk of chunks) {
      dispose(chunk.low);
      if (chunk.high) dispose(chunk.high);
    }
    network = nextNetwork;
    course = nextNetwork.base;
    layout = nextLayout;
    grid.position.set(layout.board?.[0] ?? 0, -.65, layout.board?.[1] ?? 0);
    surface.position.set(grid.position.x, -1.44, grid.position.z);
    surface.visible = !!layout.board;
    contact.geometry.dispose();
    contact.geometry = new BufferGeometry();
    contact.visible = !!layout.board;
    if (layout.board) {
      const vertices: number[] = [], faces: number[] = [];
      const half = network.count * LANE_SPACE * .5 + .35;
      let previous = -Infinity;
      for (const [index, p] of course.points.entries()) {
        if (index < course.points.length - 1 && p.s - previous < 2) continue;
        const offset = vertices.length / 3;
        for (const sign of [-1, 1]) {
          vertices.push(p.position.x + .32 * p.position.y + p.right.x * half * sign,
            -.665, p.position.z - .19 * p.position.y + p.right.z * half * sign);
        }
        if (offset > 0) faces.push(offset - 2, offset, offset - 1, offset - 1, offset, offset + 1);
        previous = p.s;
      }
      contact.geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
      contact.geometry.setIndex(faces);
    }
    grid.material.transparent = true;
    grid.material.opacity = layout.board ? .34 : .6;
    chunks = [];
    supportGrid.clear();
    let supportDistance = -Infinity;
    for (const point of course.points) {
      if (point.s - supportDistance < 1.7) continue;
      const key = supportCell(point.position.x, point.position.z);
      let nearby = supportGrid.get(key);
      if (!nearby) { nearby = []; supportGrid.set(key, nearby); }
      nearby.push(point);
      supportDistance = point.s;
    }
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
      const radius = Math.max(...course.points.slice(from, to + 1).map(p => p.position.distanceTo(center)));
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
    if (index !== undefined) {
      selector.geometry.setFromPoints(points.map(p => p.position.clone().addScaledVector(p.up, .27)));
      selector.geometry.computeBoundingSphere();
      selector.visible = true;
    } else selector.visible = false;
    camera.position.copy(center).add(new Vector3(radius * .94, radius * 1.22, -radius * 1.01));
    camera.up.set(0, 1, 0);
    camera.far = Math.max(850, radius * 4);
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
      camera.far = Math.max(camera.far, 900);
      camera.updateProjectionMatrix();
    } else {
      camera.far = 710;
      camera.updateProjectionMatrix();
    }
  }

  let lastOrbitDistance = Infinity;
  function frame(driver: Driver, dt: number, braking: boolean, rivals: Driver[] = []) {
    if (!course) return;
    const running = driver.course;
    const i = running.points.length > 1 ? pointIndex(running, driver.distance) : 0;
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
      model.car.up.copy(up);
      model.car.lookAt(next.copy(model.car.position).add(forward));
      if (driver.state === 'crashed') model.car.rotateZ(driver.elapsed * .11 + driver.fallingPosition.y * .22);
      if (driver.righting > 0) {
        const angle = Math.PI * driver.righting ** 2 * (3 - 2 * driver.righting);
        model.car.rotateZ(angle);
        model.car.position.addScaledVector(up, .72 * Math.sin(angle / 2));
      }
      for (const wheel of model.wheels) wheel.rotation.x = driver.distance / .25;
      model.tails.emissiveIntensity = braking ? 2 : .28;
      model.car.visible = mode !== 'first' && !overview;
      if (mode !== 'free') {
        const first = mode === 'first';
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
      toy.car.up.copy(a.up);
      toy.car.lookAt(next.copy(toy.car.position).add(a.forward));
      for (const wheel of toy.wheels) wheel.rotation.x = rival.distance / .25;
    }
    if (mode === 'free') orbit.update();
    lastOrbitDistance = camera.position.distanceTo(orbit.target);
    if (p && !layout.board && mode !== 'free') {
      grid.position.x = Math.round(p.position.x / 100) * 100;
      grid.position.z = Math.round(p.position.z / 100) * 100;
      grid.position.y = Math.min(-.67, p.position.y - .67);
    }
    mist.density = mode === 'free' ? Math.min(.002, .45 / Math.max(1, lastOrbitDistance)) : .0022;
    outline.visible = !layout.board && mode === 'free' && lastOrbitDistance > 550 && course.points.length > 1;
    const visibleRadius = mode === 'free' ? (lastOrbitDistance > 300 ? 24000 : 660) : 590;
    for (const chunk of chunks) {
      const distance = camera.position.distanceTo(chunk.center) - chunk.radius;
      const visible = distance < visibleRadius;
      const high = visible && detail && distance < 64 && (mode === 'free' || Math.abs(i - (chunk.from + chunk.to) / 2) < 1900 || i < 300);
      if (high && !chunk.high) chunk.high = chunkModel(chunk, true);
      if (chunk.high) {
        chunk.high.visible = high;
        if (distance > 165) { dispose(chunk.high); chunk.high = undefined; }
      }
      chunk.low.visible = visible && !high;
    }
    renderer.render(scene, camera);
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
    const { from, stride } = hit.object.userData.segment;
    return course.points[from + Math.floor(hit.faceIndex / (2 * network.count)) * stride].piece;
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
      points.push(a.position.clone().addScaledVector(a.up, .16).applyMatrix4(basis),
        b.position.clone().addScaledVector(b.up, .16).applyMatrix4(basis));
    }
    ghost.geometry.setFromPoints(points);
    ghost.geometry.computeBoundingSphere();
  }
  return { replace, focus, setMode, frame, pick, preview, element: renderer.domElement,
    quality(high: boolean) { detail = high; size(); },
    stats() { return renderer.info.render; },
  };
}
