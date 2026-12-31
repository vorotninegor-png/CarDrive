import { BOARD_SIZE } from './board';
import type { Network } from './network';

export const themes = {
  empty: 'Пустая площадка', circuit: 'Профессиональный автодром', city: 'Ночной мегаполис',
  alpine: 'Горная местность', canyon: 'Пустынный каньон', snow: 'Заснеженная местность',
  industrial: 'Промышленная зона', forest: 'Лес и джунгли', random: 'Случайная тематика',
} as const;
export type Theme = keyof typeof themes;
export interface WorldSettings {
  theme: Theme; seed: string; density: number; foliage: number; terrain: number;
  time: 'day' | 'sunset' | 'night' | 'cycle';
  weather: 'clear' | 'fog' | 'rain' | 'snow';
  quality: 'low' | 'high';
}
export const defaults: WorldSettings = { theme: 'empty', seed: '', density: 55, foliage: 65, terrain: 45,
  time: 'day', weather: 'clear', quality: 'high' };

export const decorNames = {
  tree: 'Лиственное дерево', pine: 'Хвойное дерево', bush: 'Куст', grass: 'Трава', flower: 'Цветы',
  rock: 'Камень', ridge: 'Скала', pond: 'Водоём', building: 'Здание', factory: 'Цех',
  pit: 'Зона пит-лейна', garage: 'Пит-гараж', tower: 'Судейская башня', marshal: 'Маршал', flag: 'Флаг', sign: 'Указатель',
  cones: 'Конусы', containers: 'Контейнеры', falls: 'Водопад',
  stand: 'Трибуна', fence: 'Ограждение', lamp: 'Фонарь', banner: 'Баннер', tyres: 'Защитные шины',
} as const;
export type DecorKind = keyof typeof decorNames;
export type Decoration = { kind: DecorKind; x: number; z: number; angle: number; scale: number };
const size: Record<DecorKind, number> = { tree: 2.6, pine: 2.5, bush: 1.4, grass: .5, flower: .5, rock: 1.5,
  pit: 12, garage: 9, tower: 4, marshal: 1, flag: 2, sign: 2, cones: 3, containers: 7, falls: 8,
  ridge: 8, pond: 13, building: 6, factory: 8, stand: 10, fence: 3, lamp: 1.3, banner: 3.2, tyres: 1 };
const boardHalf = BOARD_SIZE / 2;
const cell = 12;
const key = (x: number, z: number) => Math.floor(x / cell) + ':' + Math.floor(z / cell);
export function clearance(network: Network) {
  const occupied = new Map<string, { x: number; z: number }[]>();
  for (const route of network.courses) {
    let last = -Infinity;
    for (const point of route.points) {
      if (point.s - last < 1.7) continue;
      last = point.s;
      const { x, z } = point.position;
      const id = key(x, z);
      const points = occupied.get(id) ?? [];
      if (!points.length) occupied.set(id, points);
      points.push({ x, z });
    }
  }
  return (object: Decoration) => {
    const radius = size[object.kind] * object.scale + 3;
    for (let x = object.x - radius; x <= object.x + radius + cell; x += cell) {
      for (let z = object.z - radius; z <= object.z + radius + cell; z += cell) {
        if (occupied.get(key(x, z))?.some(p => (p.x - object.x) ** 2 + (p.z - object.z) ** 2 < radius ** 2)) return false;
      }
    }
    return true;
  };
}

export function randomWorld(seed: string) {
  let state = 2166136261;
  for (const char of seed) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
}

const collections: Record<Exclude<Theme, 'empty' | 'random'>, DecorKind[]> = {
  circuit: ['stand', 'garage', 'tower', 'marshal', 'cones', 'flag', 'sign', 'fence', 'lamp', 'banner', 'tyres', 'grass'],
  city: ['building', 'building', 'lamp', 'banner', 'fence', 'bush'],
  alpine: ['ridge', 'pine', 'pine', 'rock', 'pond', 'falls', 'grass', 'sign'],
  canyon: ['ridge', 'ridge', 'rock', 'rock', 'grass', 'banner'],
  snow: ['pine', 'pine', 'ridge', 'rock', 'lamp'],
  industrial: ['factory', 'containers', 'containers', 'building', 'fence', 'tyres', 'lamp', 'sign'],
  forest: ['tree', 'tree', 'pine', 'bush', 'grass', 'flower', 'rock', 'pond', 'falls'],
};
const plants = new Set<DecorKind>(['tree', 'pine', 'bush', 'grass', 'flower']);
export function worldObjects(network: Network, options: WorldSettings, board: [number, number] = [0, 0]) {
  const rng = randomWorld(options.seed);
  const variants = Object.keys(collections) as (keyof typeof collections)[];
  const theme = options.theme === 'random' ? variants[Math.floor(rng() * variants.length)] : options.theme;
  if (theme === 'empty' || options.density <= 0) return { theme, objects: [] as Decoration[] };

  const free = clearance(network);
  const types = collections[theme];
  const objects: Decoration[] = [];
  const placed = new Set<string>();
  const sample = network.base.points;
  if (theme === 'circuit') {
    const start = sample[0];
    const forward = start.forward;
    const sideX = forward.z, sideZ = -forward.x;
    const heading = Math.atan2(forward.x, forward.z);
    for (const side of [1, -1]) {
      const offset = side * (network.count * 1.15 + 16);
      const pit: Decoration = { kind: 'pit', x: start.position.x + sideX * offset + forward.x * 8,
        z: start.position.z + sideZ * offset + forward.z * 8, angle: heading, scale: 1 };
      const garage: Decoration = { kind: 'garage', x: pit.x + side * sideX * 8,
        z: pit.z + side * sideZ * 8, angle: heading + side * Math.PI / 2, scale: 1 };
      if (free(pit) && free(garage) && [pit, garage].every(item =>
        Math.abs(item.x - board[0]) < boardHalf - 23 && Math.abs(item.z - board[1]) < boardHalf - 23)) {
        objects.push(pit, garage);
        break;
      }
    }
  }
  const limit = Math.round(options.density * (options.quality === 'low' ? 3 : 7));
  const habitat = randomWorld(options.seed + ':habitat');
  const phases = [habitat() * 7, habitat() * 7];
  const roadside = new Set<DecorKind>(['stand', 'fence', 'lamp', 'banner', 'marshal', 'tower']);
  for (let attempt = 0; attempt < limit * 5 && objects.length < limit; attempt++) {
    const kind = types[Math.floor(rng() * types.length)];
    if (plants.has(kind) && rng() * 100 > options.foliage) continue;
    if (kind === 'ridge' && rng() * 100 > options.terrain) continue;
    const point = sample[Math.floor(rng() * sample.length)];
    const trackside = theme === 'circuit' && roadside.has(kind) && point;
    const side = rng() < .5 ? -1 : 1;
    const heading = point ? Math.atan2(point.forward.x, point.forward.z) : 0;
    const axis = trackside ? -heading + (side < 0 ? Math.PI : 0) : rng() * Math.PI * 2;
    const angle = trackside ? heading + Math.PI / 2 * side : axis;
    const radius = trackside ? 8 + rng() * 24 : 5 + rng() * (kind === 'ridge' ? 110 : 52);
    const acrossBoard = !['circuit', 'city', 'industrial'].includes(theme) && rng() < .38;
    const x = acrossBoard ? board[0] + (rng() - .5) * (BOARD_SIZE - 48) : (point?.position.x ?? board[0]) + Math.cos(axis) * radius;
    const z = acrossBoard ? board[1] + (rng() - .5) * (BOARD_SIZE - 48) : (point?.position.z ?? board[1]) + Math.sin(axis) * radius;
    const cover = .5 + .5 * Math.sin(x / 46 + phases[0] + Math.cos(z / 68)) * Math.cos(z / 53 + phases[1]);
    if (plants.has(kind) && rng() > (kind === 'grass' || kind === 'flower' ? 1 - .65 * cover : .12 + .88 * cover ** 2)) continue;
    const scale = .65 + rng() * (kind === 'ridge' ? 1 + options.terrain / 100 : .75);
    const object = { kind, x, z, angle, scale };
    if (Math.abs(x - board[0]) > boardHalf - 8 || Math.abs(z - board[1]) > boardHalf - 8 || !free(object)) continue;
    if (objects.some(item => (item.kind === 'pit' || item.kind === 'garage') &&
      Math.hypot(item.x - x, item.z - z) < size[item.kind] + size[kind] * scale)) continue;
    const cluster = key(x * 12 / (size[kind] * 2.3), z * 12 / (size[kind] * 2.3)) + ':' + kind;
    if (placed.has(cluster)) continue;
    placed.add(cluster);
    objects.push(object);
  }
  return { theme, objects };
}

export function parseWorld(value: unknown): WorldSettings | undefined {
  if (!value || typeof value !== 'object') return;
  const p = value as Partial<WorldSettings>;
  const slider = (v: number | undefined, fallback: number) => typeof v === 'number' && Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : fallback;
  return { theme: p.theme && Object.hasOwn(themes, p.theme) ? p.theme : defaults.theme,
    seed: typeof p.seed === 'string' ? p.seed.slice(0, 64) : '', density: slider(p.density, defaults.density),
    foliage: slider(p.foliage, defaults.foliage), terrain: slider(p.terrain, defaults.terrain),
    time: p.time === 'night' || p.time === 'sunset' || p.time === 'cycle' ? p.time : 'day',
    weather: p.weather === 'rain' || p.weather === 'snow' || p.weather === 'fog' ? p.weather : 'clear',
    quality: p.quality === 'low' ? 'low' : 'high' };
}
