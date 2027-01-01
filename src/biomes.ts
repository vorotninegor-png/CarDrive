import type { Theme } from './world-layout';
import { landscapeNoise } from './terrain-noise';

export const biomes = {
  conifer: 'Хвойный лес', broadleaf: 'Лиственный лес', mixed: 'Смешанный лес', autumn: 'Осенний лес',
  snow: 'Заснеженный лес', tropical: 'Тропический лес', meadow: 'Альпийские луга', tundra: 'Горная тундра',
  canyon: 'Пустынные каньоны', coast: 'Побережье',
} as const;
export type Biome = keyof typeof biomes;
export const biomeIds = Object.keys(biomes) as Biome[];
export const natureSliders = {
  forests: 'Густота лесов', growth: 'Плотность растительности', variety: 'Разнообразие растительности',
  transition: 'Плавность переходов', details: 'Плотность мелких объектов', scale: 'Масштаб природных зон',
} as const;
export const natureDefaults = { count: 5, forests: 80, growth: 80, variety: 80, transition: 65, details: 80, scale: 50 };
export type NatureSettings = typeof natureDefaults & { mode: 'single' | 'mixed' | 'random'; selected: Biome[] };
type Site = { type: Biome; x: number; z: number };
type Point = { x: number; y: number; z: number };
export type BiomePlan = { sites: Site[]; span: number; blend: number; seed: number; board: [number, number]; size: number };

// Average temperature, moisture, rock cover, snow, tree cover and relief scale.
export const habitat = {
  conifer:   { theme:'conifer', color:0x586e39, heat:.39, damp:.70, stone:.15, snow:0,   trees:.90, relief:1.02 },
  broadleaf: { theme:'forest',  color:0x698242, heat:.64, damp:.69, stone:.09, snow:0,   trees:.89, relief:.71 },
  mixed:     { theme:'forest',  color:0x687739, heat:.51, damp:.71, stone:.13, snow:0,   trees:.91, relief:.89 },
  autumn:    { theme:'forest',  color:0x827245, heat:.48, damp:.58, stone:.15, snow:0,   trees:.84, relief:.76 },
  snow:      { theme:'snow',    color:0xdce6ec, heat:.09, damp:.63, stone:.14, snow:.92, trees:.51, relief:1.37 },
  tropical:  { theme:'tropical',color:0x567335, heat:.97, damp:.95, stone:.11, snow:0,   trees:.97, relief:1.13 },
  meadow:    { theme:'alpine',  color:0x929e52, heat:.42, damp:.57, stone:.22, snow:0,   trees:.09, relief:1.22 },
  tundra:    { theme:'alpine',  color:0x787759, heat:.21, damp:.44, stone:.58, snow:.14, trees:.02, relief:1.36 },
  canyon:    { theme:'canyon',  color:0xc18a5a, heat:.91, damp:.10, stone:.70, snow:0,   trees:0,   relief:1.23 },
  coast:     { theme:'coast',   color:0x888b55, heat:.57, damp:.78, stone:.33, snow:0,   trees:.18, relief:.80 },
} satisfies Record<Biome, {theme: Theme; color: number; heat: number; damp: number; stone: number; snow: number; trees: number; relief: number}>;

const themeBiomes: Partial<Record<Theme, Biome>> = {
  conifer:'conifer', forest:'broadleaf', snow:'snow', tropical:'tropical', alpine:'meadow',
  plains:'meadow', canyon:'canyon', desert:'canyon', coast:'coast',
};
export const defaultBiome = (theme: Theme) => themeBiomes[theme];

export function parseNature(raw: unknown): NatureSettings | undefined {
  if (!raw || typeof raw !== 'object') return;
  const value = raw as Partial<NatureSettings>;
  if (value.mode !== 'single' && value.mode !== 'mixed' && value.mode !== 'random') return;
  const percent = (key: keyof typeof natureSliders) => Number.isFinite(value[key])
    ? Math.max(0, Math.min(100, value[key]!)) : natureDefaults[key];
  return {
    mode: value.mode,
    count: Number.isFinite(value.count) ? Math.max(1, Math.min(10, Math.round(value.count!))) : natureDefaults.count,
    selected: Array.isArray(value.selected) ? [...new Set(value.selected.filter(id => Object.hasOwn(biomes,id)))] : [],
    forests: percent('forests'), growth: percent('growth'), variety: percent('variety'),
    transition: percent('transition'), details: percent('details'), scale: percent('scale'),
  };
}

export function biomeSeed(value: string) {
  let hash = 2166136261;
  for (const char of value) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return hash >>> 0;
}
export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export function smooth(x: number) {
  const t = clamp01(x);
  return t*t*(3-2*t);
}
function compatible(a: Biome, b: Biome) {
  if (a === 'canyon' || b === 'canyon') return [a,b].every(type => type === 'canyon' || type === 'coast' || type === 'meadow' || type === 'tundra');
  return !([a,b].includes('tropical') && [a,b].some(type => type === 'snow' || type === 'tundra' || type === 'conifer'));
}

export function planBiomes(settings: NatureSettings, seed: string, theme: Theme, board: [number,number], size: number,
  route: readonly Point[], length: number): BiomePlan {
  const hash = biomeSeed(seed + ':biome-regions');
  const noise = landscapeNoise(hash);
  const explicit = settings.selected.length > 0 ? settings.selected : biomeIds;
  const pool = settings.mode === 'random' ? biomeIds : explicit;
  const fallback = defaultBiome(theme) ?? 'mixed';
  const suggested = pool.includes(fallback) ? fallback : pool[0];
  const first = settings.mode === 'random' ? pool[hash % pool.length]
    : settings.mode === 'single' && settings.selected.length ? settings.selected[0] : suggested;
  let west=Infinity,eastEdge=-Infinity,north=Infinity,south=-Infinity;
  for(const point of route){
    west=Math.min(west,point.x);
    eastEdge=Math.max(eastEdge,point.x);
    north=Math.min(north,point.z);
    south=Math.max(south,point.z);
  }
  const footprint=route.length ? Math.max(250, Math.hypot(eastEdge-west,south-north)) : size;
  // A large board can hold a compact circuit. Measure site spacing against its actual
  // footprint so a long, folded route still crosses multiple environmental regions.
  const span=Math.min(size,footprint);
  const minSpan = Math.max(125,span * (.092 + .16 * settings.scale/100));
  const count = settings.mode === 'single' ? 1 : Math.min(settings.count, 2 + Math.floor(length / (minSpan * 2.4)),
    Math.max(2, Math.floor(size * size / (minSpan * minSpan * 2.7))));
  const types = [first, ...pool.filter(type => type !== first).sort((a,b) => biomeSeed(seed+a)-biomeSeed(seed+b))]
    .reduce<Biome[]>((result,type) => result.length < count && result.every(other => compatible(type,other)) ? [...result,type] : result, []);
  const [cx,cz] = board;
  const stride = Math.max(1,Math.floor(route.length/420));
  const candidates = route.filter((_,i) => i%stride===0);
  if (candidates.length === 0) candidates.push({x:cx,y:0,z:cz});
  const coast = types.includes('coast');
  const centers = [coast ? candidates.reduce((east,p)=>p.x>east.x?p:east) : candidates[hash % candidates.length]];
  for (let i=1; i<types.length; i++) {
    let best = candidates[0], score = -Infinity;
    for (const point of candidates) {
      const min = Math.min(...centers.map(center => Math.hypot(point.x-center.x,point.z-center.z)));
      const value = min + 52*noise.perlin(point.x/380, point.z/380);
      if (value > score) { best = point; score = value; }
    }
    if (score < minSpan*.78) break;
    centers.push(best);
  }
  const east = coast ? centers.shift() : undefined;
  const angle = hash/2**32*Math.PI*2;
  const climate = (p: Point) => coast ? -p.x+.26*p.z+p.y*3 : Math.sin(angle)*p.x+Math.cos(angle)*p.z+p.y*3;
  centers.sort((a,b)=>climate(a)-climate(b));
  const remaining = types.filter(type=>type!=='coast').slice(0, centers.length);
  // Keep the first requested climate when space allows only a few regions.
  remaining.sort((a,b)=>habitat[b].heat-habitat[a].heat);
  const sites: Site[] = centers.map(({x,z},i)=>({x,z,type:remaining[i]}));
  if (east) sites.push({x:east.x,z:east.z,type:'coast'});
  return { sites, span:minSpan, blend:minSpan*(.23+.98*settings.transition/100), seed:hash, board, size };
}

export function biomeSampler(plan: BiomePlan) {
  const {sites, span, blend, seed} = plan;
  const noise = landscapeNoise(seed);
  const [cx,cz] = plan.board;
  const result = new Float64Array(sites.length);
  return (x: number, z: number) => {
    if (sites.length === 1) { result[0]=1; return result; }
    const u=(x-cx)/span, v=(z-cz)/span;
    const px=x+span*.59*noise.fractal(u*.79,v*.79);
    const pz=z+span*.59*noise.fractal(u*.79+31,v*.79-13);
    let nearest=Infinity, sum=0;
    for(let i=0; i<sites.length; i++){
      const s=sites[i];
      result[i]=Math.hypot(px-s.x,pz-s.z);
      nearest=Math.min(nearest,result[i]);
    }
    for(let i=0; i<sites.length; i++){
      result[i]=1-smooth((result[i]-nearest)/blend);
      sum+=result[i];
    }
    for(let i=0; i<sites.length; i++) result[i]/=sum;
    return result;
  };
}
