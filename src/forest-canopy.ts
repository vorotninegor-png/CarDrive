import { CanvasTexture, DoubleSide, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { landscapeNoise } from './terrain-noise';
import { randomWorld, type Decoration, type Theme } from './world-layout';

export function canopyGeometry() {
  const a = new PlaneGeometry(4.5, 7.5).translate(0, 3.75, 0);
  const b = a.clone().rotateY(Math.PI / 2);
  const mesh = mergeGeometries([a,b]);
  a.dispose();
  b.dispose();
  return mesh;
}

export function canopyMaterial(winter: boolean) {
  const sheet = document.createElement('canvas');
  sheet.width = 96;
  sheet.height = 144;
  const canvas = sheet.getContext('2d')!;
  const random = randomWorld(winter ? 'snow-tips' : 'pine-tips');
  const trunk = canvas.createLinearGradient(43,0,53,0);
  trunk.addColorStop(0,'#383527');
  trunk.addColorStop(1,'#65563f');
  canvas.fillStyle = trunk;
  canvas.fillRect(44,59,6,84);
  for (let layer = 11; layer >= 0; layer--) {
    const t = layer / 11;
    const y = 11 + t*101;
    const width = 8+t*37;
    const branches = 5+Math.round(t*10);
    for (let i=0; i<branches; i++) {
      const side = i%2 ? 1 : -1;
      const length = width*(.36+random()*.64);
      const shift = (random()-.5)*8;
      const light = 31 + Math.floor(random()*54);
      canvas.fillStyle = winter && random() > .40 ? `rgb(${light+68},${light+83},${light+86})`
        : `rgb(${light-7},${light+11},${light-13})`;
      canvas.beginPath();
      canvas.moveTo(47 + shift, y - 11);
      canvas.lineTo(47 + side * length * .56 + shift, y + length*.18);
      canvas.lineTo(47 + side * length + shift, y + 7 + random()*12);
      canvas.lineTo(47+side*length*.72+shift,y+10+random()*9);
      canvas.lineTo(47+shift,y+7);
      canvas.closePath();
      canvas.fill();
    }
  }
  const texture = new CanvasTexture(sheet);
  texture.colorSpace = SRGBColorSpace;
  return new MeshStandardMaterial({ map: texture, alphaTest: .39, side: DoubleSide, roughness: .98 });
}

const lowlandBiome = (theme: Theme) => theme === 'conifer' || theme === 'forest';

export function forestCanopy(theme: Theme, seed: string, foliage: number, tier: number, left: number, near: number, width: number,
  heightAt: (x: number,z: number) => number, landFree: (x: number,z: number) => boolean, clear: (plant: Decoration) => boolean) {
  if (!['alpine','conifer','forest','coast','tropical','snow'].includes(theme) || foliage < 1) return [];
  const random = randomWorld(seed + ':woodland-density');
  const noise = landscapeNoise(Math.floor(random() * 2**32));
  const spacing = (lowlandBiome(theme) ? [76, 47, 28, 17, 14, 11] : [82, 57, 39, 27, 21, 17])[tier] * (.92 + (100-foliage)*.004);
  const trees: Decoration[] = [];
  const pine = theme !== 'forest' && theme !== 'tropical';
  const lowlands = lowlandBiome(theme);
  for (let z = near + spacing/2; z < near + width - spacing/2; z += spacing) {
    for (let x = left + spacing/2; x < left + width - spacing/2; x += spacing) {
      const px = x + (random()-.5)*spacing*.89, pz = z + (random()-.5)*spacing*.89;
      const moisture = .55 + noise.fractal(px / 240 + 8, pz / 210)*1.3;
      const glade = noise.perlin(px/130+13,pz/150);
      const elevation = heightAt(px, pz);
      const slope = Math.hypot(heightAt(px+6,pz)-heightAt(px-6,pz),heightAt(px,pz+6)-heightAt(px,pz-6))/12;
      if (slope > .78 || elevation < .31 || !landFree(px,pz) || theme === 'snow' && elevation > 158) continue;
      const altitude = theme === 'alpine' ? Math.max(.08,1.30-elevation/189) : 1;
      const density = Math.max(.03, Math.min(1, (moisture - .14 + glade*(lowlands ? .89 : .50)) *
        (lowlands ? 1.64 : .93) * altitude));
      if (random() > density*foliage/100) continue;
      const tree: Decoration = { kind: pine ? 'pine' : 'tree', x: px, z: pz, scale: .58 + random()**1.4*1.25, angle: random()*Math.PI*2 };
      if (clear(tree)) trees.push(tree);
    }
  }
  return trees;
}
