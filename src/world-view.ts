import {
  BoxGeometry, BufferGeometry, Color, ConeGeometry, CylinderGeometry, Float32BufferAttribute, Group,
  IcosahedronGeometry, InstancedMesh, MeshStandardMaterial, Object3D, Points, PointsMaterial, type Vector3,
} from 'three';
import type { Network } from './network';
import type { Layout } from './track';
import { clearance, randomWorld, worldObjects, type DecorKind, type Theme } from './world-layout';

const ground: Record<Theme, number> = {
  empty: 0xdfd7ce, circuit: 0x666970, city: 0x29354a, alpine: 0x667759, canyon: 0xb68b60,
  snow: 0xd8e4ed, industrial: 0x77766c, forest: 0x4f6345, random: 0xdfd7ce,
};
const shapes = {
  block: new BoxGeometry(), cone: new ConeGeometry(.5, 1, 7), stone: new IcosahedronGeometry(.6, 0),
  pillar: new CylinderGeometry(.5, .5, 1, 10),
};
type Primitive = [keyof typeof shapes, number, number, number, number, number, number, number];
const dark = 0x31343a;
function model(kind: DecorKind, theme: Theme): Primitive[] {
  const foliage = theme === 'snow' ? 0xb3cbd3 : theme === 'canyon' ? 0xa39a50 : 0x567c45;
  switch (kind) {
    case 'tree': return [['pillar', 0x684d34, 0, 1.4, 0, .56, 2.8, .56],
      ['stone', foliage, 0, 3.5, 0, 4.2, 4.6, 4.2], ['stone', 0x678e43, .6, 4.2, -.4, 2.8, 3.1, 2.8]];
    case 'pine': return [['pillar', 0x584732, 0, 1.5, 0, .44, 3, .44],
      ['cone', foliage, 0, 3.0, 0, 4, 4.6, 4], ['cone', foliage, 0, 4.6, 0, 3.1, 4, 3.1]];
    case 'bush': return [['stone', foliage, 0, .66, 0, 2.1, 1.4, 1.7]];
    case 'grass': return [['cone', foliage, 0, .38, 0, .32, .8, .32], ['cone', foliage, .26, .24, 0, .24, .48, .24]];
    case 'flower': return [['pillar', foliage, 0, .26, 0, .08, .55, .08], ['stone', 0xefb35c, 0, .55, 0, .34, .18, .34]];
    case 'rock': return [['stone', 0x80827d, 0, .73, 0, 2, 1.6, 2.1]];
    case 'ridge': return [['stone', theme === 'canyon' ? 0xbf7951 : 0x82858b, 0, 3, 0, 13, 14, 14],
      ['stone', theme === 'snow' ? 0xd6e5ed : 0x929184, -.7, 8, .6, 9.2, 9, 9.2]];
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
    case 'fence': return [['block', 0x888a84, 0, .7, 0, 5, .24, .16],
      ['block', dark, -2.35, .5, 0, .15, 1, .15], ['block', dark, 2.35, .5, 0, .15, 1, .15]];
    case 'lamp': return [['pillar', dark, 0, 2.5, 0, .23, 5, .23], ['block', 0xffe6ad, .55, 5.03, 0, 1.25, .26, .55]];
    case 'banner': return [['block', dark, 0, 1.2, 0, .22, 2.4, .22], ['block', 0xc06343, 0, 2.3, 0, 5, 1.18, .16],
      ['block', 0xf3d8b5, 0, 2.1, 0, 4.65, .20, .17]];
    case 'tyres': return [['pillar', dark, 0, .33, 0, 1.35, .66, 1.35], ['pillar', 0x963c37, 0, .76, 0, 1.25, .22, 1.25]];
  }
}

export function worldView() {
  const root = new Group();
  const material = new MeshStandardMaterial({ roughness: .8 });
  const foliage = material.clone();
  const wind = { value: 0 };
  foliage.onBeforeCompile = shader => {
    shader.uniforms.uWorldWind = wind;
    shader.vertexShader = 'uniform float uWorldWind;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n#ifdef USE_INSTANCING\ntransformed.x += sin(uWorldWind + instanceMatrix[3].x * 0.13 + instanceMatrix[3].z * 0.09) * 0.12 * max(0.0, transformed.y + 0.4);\n#endif');
  };
  const matrix = new Object3D(), tint = new Color();
  const groups = new Map<string, { group: Group; x: number; z: number }>();
  let flakes: Points | undefined;
  let time = 0;
  function reset() {
    for (const { group } of groups.values()) {
      group.children.forEach(mesh => (mesh as InstancedMesh).dispose());
      group.removeFromParent();
    }
    groups.clear();
    if (flakes) { flakes.geometry.dispose(); (flakes.material as PointsMaterial).dispose(); flakes.removeFromParent(); flakes = undefined; }
    time = 0;
  }
  function replace(network: Network, layout: Layout, floor: number) {
    reset();
    const world = layout.world;
    const generated = world ? worldObjects(network, world, layout.board) : { theme: 'empty' as const, objects: [] };
    const manual = layout.decorations?.length ? layout.decorations.filter(clearance(network)) : [];
    const objects = [...generated.objects, ...manual];
    const batches = new Map<string, { group: Group; shape: keyof typeof shapes; moving: boolean; detail: boolean; items: [number, number, number, number, number, number, number, number][] }>();
    for (const object of objects) {
      const col = Math.floor(object.x / 96), row = Math.floor(object.z / 96);
      const key = col + ':' + row;
      let chunk = groups.get(key);
      if (!chunk) {
        chunk = { group: new Group(), x: col * 96 + 48, z: row * 96 + 48 };
        groups.set(key, chunk);
        root.add(chunk.group);
      }
      const c = Math.sin(object.angle), s = Math.cos(object.angle);
      for (const [shape, color, x, y, z, width, height, depth] of model(object.kind, generated.theme)) {
        const moving = ['tree', 'pine', 'bush', 'grass', 'flower'].includes(object.kind) && shape !== 'pillar';
        const detail = ['grass', 'flower', 'tyres', 'bush'].includes(object.kind);
        const batchKey = key + ':' + shape + ':' + moving + ':' + detail;
        let batch = batches.get(batchKey);
        if (!batch) { batch = { group: chunk.group, shape, moving, detail, items: [] }; batches.set(batchKey, batch); }
        batch.items.push([object.x + (x * s + z * c) * object.scale, floor + y * object.scale,
          object.z + (-x * c + z * s) * object.scale, width * object.scale, height * object.scale, depth * object.scale, object.angle, color]);
      }
    }
    for (const { shape, group, items, moving, detail } of batches.values()) {
      const mesh = new InstancedMesh(shapes[shape], moving ? foliage : material, items.length);
      for (const [index, [x, y, z, w, h, d, angle, color]] of items.entries()) {
        matrix.position.set(x, y, z);
        matrix.rotation.set(0, angle, 0);
        matrix.scale.set(w, h, d);
        matrix.updateMatrix();
        mesh.setMatrixAt(index, matrix.matrix);
        mesh.setColorAt(index, tint.setHex(color).multiplyScalar(.92 + .16 * (Math.sin(x + z) + 1) / 2));
      }
      mesh.computeBoundingSphere();
      mesh.userData.detail = detail;
      group.add(mesh);
    }
    if (world && (world.weather === 'rain' || world.weather === 'snow')) {
      const random = randomWorld(world.seed + world.weather);
      const positions = Array.from({ length: (world.quality === 'low' ? 260 : 700) * 3 }, (_, i) =>
        i % 3 === 1 ? random() * 48 : (random() - .5) * 115);
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
      flakes = new Points(geometry, new PointsMaterial({ color: world.weather === 'snow' ? 0xffffff : 0xb8cedf,
        size: world.weather === 'snow' ? .16 : .11, transparent: true, opacity: .7, depthWrite: false }));
      root.add(flakes);
    }
    return { floorColor: ground[generated.theme], hasWorld: generated.theme !== 'empty' };
  }

  return { root, replace, frame(camera: Vector3, dt: number, layout: Layout, overview: boolean, effects: boolean) {
    if (effects) { time += dt; wind.value = time * 1.15; }
    for (const { group, x, z } of groups.values()) {
      const distance = (x - camera.x) ** 2 + (z - camera.z) ** 2;
      group.visible = overview || distance < (layout.world?.quality === 'low' ? 190 : 320) ** 2;
      if (group.visible) for (const mesh of group.children) if (mesh.userData.detail) mesh.visible = !overview && distance < 145 ** 2;
    }
    if (flakes) {
      flakes.visible = effects;
      if (effects) flakes.position.set(camera.x + Math.sin(time) * 2, camera.y - (time * (layout.world?.weather === 'rain' ? 19 : 3.2)) % 48, camera.z);
    }
    return time;
  } };
}
