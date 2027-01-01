import {
  DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, SRGBColorSpace,
} from 'three';
import { landscapeNoise } from './terrain-noise';

const tile = 256, pad = 16, span = tile + pad * 2;
const width = 4 * span, height = 2 * span;
const profiles = [
  { base: [99, 110, 67], dark: [53, 65, 38], bright: [159, 158, 111], rough: .92, type: 'grass' },
  { base: [91, 73, 53], dark: [36, 31, 25], bright: [155, 132, 98], rough: .77, type: 'soil' },
  { base: [119, 113, 104], dark: [59, 57, 55], bright: [174, 170, 159], rough: .89, type: 'rock' },
  { base: [137, 130, 113], dark: [79, 74, 65], bright: [191, 183, 166], rough: .94, type: 'gravel' },
  { base: [186, 157, 111], dark: [133, 103, 70], bright: [223, 201, 164], rough: .96, type: 'sand' },
  { base: [212, 219, 224], dark: [152, 165, 181], bright: [241, 245, 251], rough: .83, type: 'snow' },
  { base: [95, 106, 52], dark: [49, 64, 34], bright: [153, 160, 88], rough: .85, type: 'moss' },
  { base: [137, 113, 86], dark: [71, 62, 53], bright: [187, 165, 132], rough: .98, type: 'scree' },
];
const clamp = (x: number) => Math.min(1, Math.max(0, x));

// Packed PBR atlases. Gutters contain a wrapped copy of each tile for filtered sampling.
export function landscapeTextures() {
  const albedo = new Uint8Array(width * height * 4);
  const surface = new Uint8Array(albedo.length);
  const normal = new Uint8Array(albedo.length);
  const relief = new Float32Array(tile * tile);
  const noise = landscapeNoise(19036721);
  const colors = new Float32Array(tile * tile);
  const cellHash = (x: number, y: number) => ((Math.imul(x ^ 9217, 0x9e3779b1)
    ^ Math.imul(y, 0x85ebca77)) >>> 8) / 0x1000000;
  function stones(x: number, y: number, cells: number) {
    const u = x * cells, v = y * cells, ix = Math.floor(u), iy = Math.floor(v);
    let first = Infinity, second = Infinity;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const col = ix + a, row = iy + b;
      const tx = (col + cells) % cells, ty = (row + cells) % cells;
      const fx = .16 + .68 * cellHash(tx, ty), fy = .16 + .68 * cellHash(ty + 113, tx);
      const distance = Math.hypot(u - col - fx, v - row - fy);
      if (distance < first) { second = first; first = distance; } else second = Math.min(second, distance);
    }
    return { stone: clamp(1 - first * 1.06), edge: clamp((second - first) * 3.2) };
  }
  for (const [index, profile] of profiles.entries()) {
    for (let j = 0; j < tile; j++) for (let i = 0; i < tile; i++) {
      const x = i / tile, y = j / tile;
      const warp = noise.fractal(x * 6 + index * 6.7, y * 5 + 13.1);
      const fine = noise.simplex(x * 82 + warp, y * 85 + index * .7);
      const patch = noise.fractal(x * 19 + index * 3, y * 23);
      let value = .48 + patch * .36 + fine * .19;
      let h = .46 + fine * .14 + patch * .28;
      if (['rock', 'gravel', 'scree'].includes(profile.type)) {
        const grains = stones(x, y, profile.type === 'gravel' ? 45 : profile.type === 'scree' ? 27 : 11);
        const strata = Math.sin((y + warp * .19 + x * .28) * 75) * .14;
        const crack = clamp((grains.edge - .12) * 2.4);
        h = grains.stone * .60 + crack * .22 + fine * .09 + strata;
        value = .18 + grains.edge * .50 + patch * .32 + fine * .16 + strata * .6;
      } else if (profile.type === 'grass' || profile.type === 'moss') {
        const stems = noise.simplex(x * 75 + warp, y * 29) * .28;
        h += stems * .51;
        value += stems * .66 + warp * .45;
      } else if (profile.type === 'sand') {
        const ripples = Math.cos((y + warp * .122 + x * .29) * 98) * .075;
        h += ripples;
        value += ripples * .59;
      }
      const at = j * tile + i;
      relief[at] = clamp(h);
      colors[at] = clamp(value);
    }
    for (let j = -pad; j < tile + pad; j++) for (let i = -pad; i < tile + pad; i++) {
      const x = (i + tile) % tile, y = (j + tile) % tile;
      const at = y * tile + x;
      const out = ((Math.floor(index / 4) * span + j + pad) * width + (index % 4) * span + i + pad) * 4;
      const blend = colors[at] * 2 - 1;
      for (let c = 0; c < 3; c++) albedo[out + c] = Math.round(profile.base[c] + (blend > 0
        ? blend * (profile.bright[c] - profile.base[c]) : -blend * (profile.dark[c] - profile.base[c])));
      albedo[out + 3] = 255;
      const dx = (relief[y * tile + (x + 1) % tile] - relief[y * tile + (x + tile - 1) % tile]) * 1.40;
      const dy = (relief[((y + 1) % tile) * tile + x] - relief[((y + tile - 1) % tile) * tile + x]) * 1.40;
      const length = Math.hypot(dx, dy, 1);
      normal[out] = Math.round(127.5 - dx / length * 127.5);
      normal[out + 1] = Math.round(127.5 - dy / length * 127.5);
      normal[out + 2] = Math.round(127.5 + 127.5 / length);
      normal[out + 3] = 255;
      surface[out] = Math.round(clamp(profile.rough - relief[at] * .18) * 255);
      surface[out + 1] = Math.round(clamp(.46 + relief[at] * .65) * 255);
      surface[out + 2] = Math.round(relief[at] * 255);
      surface[out + 3] = 255;
    }
  }
  function texture(pixels: Uint8Array) {
    const map = new DataTexture(pixels, width, height, RGBAFormat);
    map.magFilter = LinearFilter;
    map.minFilter = LinearMipmapLinearFilter;
    map.generateMipmaps = true;
    map.needsUpdate = true;
    return map;
  }
  const color = texture(albedo);
  color.colorSpace = SRGBColorSpace;
  return { color, normal: texture(normal), surface: texture(surface) };
}
