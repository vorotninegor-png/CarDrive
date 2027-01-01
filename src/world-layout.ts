import { parseNature, type NatureSettings } from './biomes';
import { LEGACY_BOARD_SIZE } from './board';
import type { Network } from './network';

export const themes = {
  empty: 'Пустая площадка', circuit: 'Профессиональный автодром', city: 'Ночной мегаполис',
  alpine: 'Горная местность', canyon: 'Пустынный каньон', snow: 'Заснеженная местность',
  industrial: 'Промышленная зона', forest: 'Лиственный лес', conifer: 'Хвойный лес',
  plains: 'Равнины и луга', tropical: 'Тропики', coast: 'Побережье', desert: 'Песчаная пустыня', random: 'Случайная тематика',
} as const;
export type Theme = keyof typeof themes;
export const worldPresets = { minimum: 'Минимальное', low: 'Низкое', medium: 'Среднее', high: 'Высокое', ultra: 'Ультра', extreme: 'Экстремальное' } as const;
export type WorldQuality = keyof typeof worldPresets;
export const graphicsLevels = { groundDetail: 'Геометрия рельефа', waterDetail: 'Вода', shadowDetail: 'Дальность и качество теней',
  cloudDetail: 'Облака', reflectionDetail: 'Отражения' } as const;
export type GraphicsLevel = keyof typeof graphicsLevels;
export function level(world: WorldSettings | undefined, key: GraphicsLevel) {
  return worldTier(world?.levels?.[key] ?? world?.quality);
}
export const worldEffects = { volumetric: 'Объёмная дымка и лучи', shadows: 'Динамические тени', reflections: 'Отражения на воде', waves: 'Волны и течение', clouds: 'Облака',
  ao: 'Контактное затенение SSAO', bloom: 'Мягкое свечение', fxaa: 'Сглаживание FXAA', grading: 'Цветокоррекция',
  motionBlur: 'Размытие движения', depthOfField: 'Глубина резкости', ssr: 'Экранные отражения SSR',
  filmic: 'Тональная компрессия ACES' } as const;
export type WorldEffect = keyof typeof worldEffects;
export const worldTier = (quality: WorldQuality = 'high') => Object.keys(worldPresets).indexOf(quality);
export interface WorldSettings {
  theme: Theme; seed: string; density: number; foliage: number; terrain: number;
  time: 'day' | 'sunset' | 'night' | 'cycle';
  weather: 'clear' | 'fog' | 'rain' | 'snow';
  quality: WorldQuality;
  levels?: Partial<Record<GraphicsLevel, WorldQuality>>;
  effects?: Partial<Record<WorldEffect, boolean>>;
  distance?: number;
  textureDetail?: number;
  nature?: NatureSettings;
}
export function worldEffect(world: WorldSettings | undefined, effect: WorldEffect) {
  const tier = worldTier(world?.quality);
  const automatic = { volumetric: tier >= 3, shadows: tier >= 3, reflections: tier >= 4, waves: tier > 0, clouds: tier >= 2,
    ao: tier >= 5, bloom: tier >= 4, fxaa: tier >= 4, grading: tier >= 3, motionBlur: false, depthOfField: false, ssr: false, filmic: true };
  return world?.effects?.[effect] ?? automatic[effect];
}
export const defaults: WorldSettings = { theme: 'empty', seed: '', density: 55, foliage: 65, terrain: 45,
  time: 'day', weather: 'clear', quality: 'high' };

export const decorNames = {
  tree: 'Лиственное дерево', pine: 'Хвойное дерево', bush: 'Куст', grass: 'Трава', flower: 'Цветы',
  rock: 'Камень', ridge: 'Скала', reeds: 'Камыши', fern: 'Папоротник', pond: 'Водоём', building: 'Здание', factory: 'Цех',
  pit: 'Зона пит-лейна', garage: 'Пит-гараж', tower: 'Судейская башня', marshal: 'Маршал', flag: 'Флаг', sign: 'Указатель',
  cones: 'Конусы', containers: 'Контейнеры', falls: 'Водопад',
  stand: 'Трибуна', fence: 'Ограждение', lamp: 'Фонарь', banner: 'Баннер', tyres: 'Защитные шины',
} as const;
export type DecorKind = keyof typeof decorNames;
export type Decoration = { kind: DecorKind; x: number; z: number; angle: number; scale: number };
const size: Record<DecorKind, number> = { tree: 2.6, pine: 2.5, bush: 1.4, grass: .5, flower: .5, rock: 1.5,
  pit: 12, garage: 9, tower: 4, marshal: 1, flag: 2, sign: 2, cones: 3, containers: 7, falls: 8,
  ridge: 8, reeds: .7, fern: 1.2, pond: 13, building: 6, factory: 8, stand: 10, fence: 3, lamp: 1.3, banner: 3.2, tyres: 1 };
const cell = 12;
const key = (x: number, z: number) => Math.floor(x / cell) + ':' + Math.floor(z / cell);
export function clearance(network: Network) {
  const occupied = new Map<string, { x: number; z: number }[]>();
  function add(x: number, z: number) {
    const id = key(x, z);
    const points = occupied.get(id) ?? [];
    if (!points.length) occupied.set(id, points);
    points.push({ x, z });
  }
  for (const route of network.courses) {
    let last = -Infinity;
    for (const [index,point] of route.points.entries()) {
      if (point.s - last < 1.7) continue;
      last = point.s;
      const { x, z } = point.position;
      const width = point.stunt ? 4 * (network.count - 1) + 2 : 0;
      add(x,z);
      if (width && route === network.courses[0]) {
        const frame = network.base.points[index];
        for (let d=-width;d<=width;d+=2) add(frame.position.x+d*frame.right.x,frame.position.z+d*frame.right.z);
      }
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
  snow: ['pine', 'pine', 'rock', 'lamp'],
  conifer: ['pine', 'pine', 'pine', 'bush', 'grass', 'rock', 'pond'],
  plains: ['grass', 'grass', 'flower', 'tree', 'bush', 'pond', 'rock'],
  coast: ['grass', 'bush', 'rock', 'pond', 'tree'],
  desert: ['rock', 'rock', 'ridge', 'bush', 'grass'],
  tropical: ['tree', 'tree', 'bush', 'bush', 'fern', 'grass', 'flower', 'rock', 'pond'],
  industrial: ['factory', 'containers', 'containers', 'building', 'fence', 'tyres', 'lamp', 'sign'],
  forest: ['tree', 'tree', 'pine', 'bush', 'fern', 'grass', 'flower', 'rock', 'pond', 'falls'],
};
export function resolveTheme(world: WorldSettings) {
  const choices = Object.keys(collections) as (keyof typeof collections)[];
  return world.theme === 'random' ? choices[Math.floor(randomWorld(world.seed)() * choices.length)] : world.theme;
}
const plants = new Set<DecorKind>(['tree', 'pine', 'bush', 'grass', 'flower', 'reeds', 'fern']);
export function worldObjects(network: Network, options: WorldSettings, board: [number, number] = [0, 0], sizeOfBoard = LEGACY_BOARD_SIZE) {
  const boardHalf = sizeOfBoard / 2;
  const rng = randomWorld(options.seed);
  const theme = resolveTheme(options);
  if (options.theme === 'random') rng();
  if (theme === 'empty' || options.density <= 0) return { theme, objects: [] as Decoration[] };

  const free = clearance(network);
  const types = collections[theme];
  const objects: Decoration[] = [];
  const placed = new Set<string>();
  const sample = network.base.points;
  if (theme === 'circuit' && sample.length) {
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
  const limit = Math.round(options.density * [1.8, 3.5, 5.5, 8, 11, 14][worldTier(options.quality)]);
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
    const x = acrossBoard ? board[0] + (rng() - .5) * (sizeOfBoard - 48) : (point?.position.x ?? board[0]) + Math.cos(axis) * radius;
    const z = acrossBoard ? board[1] + (rng() - .5) * (sizeOfBoard - 48) : (point?.position.z ?? board[1]) + Math.sin(axis) * radius;
    const cover = .5 + .5 * Math.sin(x / 46 + phases[0] + Math.cos(z / 68)) * Math.cos(z / 53 + phases[1]);
    if (plants.has(kind) && rng() > (kind === 'grass' || kind === 'flower' ? 1 - .65 * cover : .17 + .83 * cover ** 2)) continue;
    const scale = plants.has(kind) ? .44 + rng() ** 1.6 * (theme === 'tropical' ? 1.64 : 1.15)
      : .65 + rng() * (kind === 'ridge' ? .65 + options.terrain / 175 : .75);
    const object = { kind, x, z, angle, scale };
    if (Math.abs(x - board[0]) > boardHalf - 8 || Math.abs(z - board[1]) > boardHalf - 8 || !free(object)) continue;
    if (objects.some(item => (item.kind === 'pit' || item.kind === 'garage') &&
      Math.hypot(item.x - x, item.z - z) < size[item.kind] + size[kind] * scale)) continue;
    const cluster = key(x * 12 / (size[kind] * 2.3), z * 12 / (size[kind] * 2.3)) + ':' + kind;
    if (placed.has(cluster)) continue;
    placed.add(cluster);
    objects.push(object);
  }
  if (['alpine', 'snow', 'forest', 'conifer', 'tropical'].includes(theme) && options.foliage > 0) {
    const tier = worldTier(options.quality);
    const forest = randomWorld(options.seed + ':groves');
    const budget = options.density * [1, 2, 4, 8, 13, 19][tier];
    const spacing = [76, 64, 51, 42, 34, 30][tier];
    let last = -Infinity, planted = 0;
    for (const point of sample) {
      if (point.s - last < spacing || planted >= budget) continue;
      last = point.s;
      const cover = .49 + .50 * Math.sin(point.position.x / 104 + phases[0]) * Math.cos(point.position.z / 94 + phases[1]);
      if (forest() * 100 > options.foliage * cover * 1.6) continue;
      const side = forest() < .5 ? 1 : -1;
      const reach = 25 + forest() * 81;
      for (let i = 0; i < (tier >= 3 ? 17 : 10) && planted < budget; i++) {
        const d = side * (reach + forest() * 29);
        const lateral = (forest() - .5) * 55;
        const species: DecorKind = theme === 'forest' || theme === 'tropical' ? (i % 7 === 0 ? 'bush' : 'tree') : 'pine';
        const object = { kind: species,
          x: point.position.x + point.right.x * d + point.forward.x * lateral,
          z: point.position.z + point.right.z * d + point.forward.z * lateral,
          angle: forest() * Math.PI * 2, scale: .58 + forest() ** 1.48 * 1.4 };
        const keyTree = Math.floor(object.x / 4.5) + ':' + Math.floor(object.z / 4.5) + ':grove';
        if (!placed.has(keyTree) && Math.abs(object.x - board[0]) < boardHalf - 8
          && Math.abs(object.z - board[1]) < boardHalf - 8 && free(object)) {
          placed.add(keyTree);
          objects.push(object);
          planted++;
        }
      }
    }
  }
  // Lay down small groups near the racing line, leaving occasional open clearings.
  if (!['city', 'industrial', 'snow', 'desert'].includes(theme) && options.foliage > 0) {
    const tier = worldTier(options.quality);
    const band = randomWorld(options.seed + ':verge');
    const spacing = [33, 23, 16, 11, 9, 7][tier];
    let last = -Infinity;
    let patches = 0;
    const maxPatches = options.density * [1, 2, 4, 8, 12, 16][tier];
    for (const point of sample) {
      if (point.s - last < spacing || patches >= maxPatches) continue;
      last = point.s;
      const cover = .49 + .45 * Math.sin(point.position.x / 34 + phases[0]) * Math.cos(point.position.z / 41 + phases[1]);
      if (band() * 100 > options.foliage * (.46 + cover)) continue;
      const side = band() < .5 ? 1 : -1;
      for (let i = 0; i < (tier >= 3 ? 5 : 2) && patches < maxPatches; i++) {
        const d = side * (network.count * .88 + 4.2 + band() * 11);
        const object = { kind: (band() > .93 ? 'flower' : 'grass') as DecorKind,
          x: point.position.x + point.right.x * d + point.forward.x * i * .87,
          z: point.position.z + point.right.z * d + point.forward.z * i * .87,
          angle: band() * Math.PI * 2, scale: .58 + band() * 1.15 };
        if (Math.abs(object.x - board[0]) < boardHalf && Math.abs(object.z - board[1]) < boardHalf && free(object)) {
          objects.push(object);
          patches++;
        }
      }
    }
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
    nature: parseNature(p.nature),
    quality: p.quality && Object.hasOwn(worldPresets, p.quality) ? p.quality : defaults.quality,
    distance: typeof p.distance === 'number' ? slider(p.distance, 60) : undefined,
    levels: p.levels && typeof p.levels === 'object' ? Object.fromEntries(
      (Object.keys(graphicsLevels) as GraphicsLevel[]).flatMap(key => {
        const value = p.levels?.[key];
        return value && Object.hasOwn(worldPresets, value) ? [[key, value]] : [];
      })) : undefined,
    textureDetail: typeof p.textureDetail === 'number' ? slider(p.textureDetail, 65) : undefined,
    effects: p.effects && typeof p.effects === 'object'
      ? Object.fromEntries(Object.keys(worldEffects).flatMap(name => {
        const value = p.effects?.[name as WorldEffect];
        return typeof value === 'boolean' ? [[name, value]] : [];
      })) : undefined };
}
