import { CORNER_CUT, SOCKET_UNIT, stockPiece, straightUnits } from './stock';
import type { Kind, Layout, Piece } from './track';
import { defaults, type Theme } from './world-layout';

type Corner = [number, number];
type Preset = { key: string; name: string; theme: Theme; corners: Corner[]; bridge: number; tunnel: number; technical: number };

// Coordinates describe the intersections of the straight axes in stock socket units.
const presets: Preset[] = [
  { key: 'edelweiss', name: 'Перевал Эдельвейс', theme: 'alpine', bridge: 2, tunnel: 5, technical: 3,
    corners: [[0,0],[0,212],[106,212],[106,141],[215,141],[215,68],[147,68],[147,0]] },
  { key: 'granite', name: 'Гранитное ущелье', theme: 'alpine', bridge: 4, tunnel: 7, technical: 1,
    corners: [[0,0],[0,230],[85,230],[85,307],[205,307],[205,163],[129,163],[129,74],[202,74],[202,0]] },
  { key: 'cedars', name: 'Кедровый бор', theme: 'conifer', bridge: 6, tunnel: 3, technical: 8,
    corners: [[0,0],[0,175],[67,175],[67,256],[232,256],[232,194],[153,194],[153,118],[251,118],[251,0]] },
  { key: 'grove', name: 'Лесной каскад', theme: 'conifer', bridge: 3, tunnel: 1, technical: 8,
    corners: [[0,0],[0,252],[115,252],[115,200],[234,200],[234,292],[312,292],[312,114],[176,114],[176,0]] },
  { key: 'mesa', name: 'Медное плато', theme: 'canyon', bridge: 4, tunnel: 6, technical: 0,
    corners: [[0,0],[0,192],[83,192],[83,125],[193,125],[193,250],[313,250],[313,51],[176,51],[176,0]] },
  { key: 'switchback', name: 'Террасы каньона', theme: 'canyon', bridge: 7, tunnel: 3, technical: 9,
    corners: [[0,0],[0,229],[99,229],[99,276],[293,276],[293,185],[218,185],[218,119],[309,119],[309,52],[139,52],[139,0]] },
  { key: 'glacier', name: 'Ледниковое озеро', theme: 'snow', bridge: 3, tunnel: 2, technical: 6,
    corners: [[0,0],[0,270],[105,270],[105,333],[267,333],[267,213],[193,213],[193,71],[115,71],[115,0]] },
  { key: 'winter', name: 'Снежный гребень', theme: 'snow', bridge: 7, tunnel: 4, technical: 6,
    corners: [[0,0],[0,188],[104,188],[104,264],[213,264],[213,308],[342,308],[342,120],[272,120],[272,0]] },
  { key: 'bay', name: 'Скалистая бухта', theme: 'coast', bridge: 0, tunnel: 8, technical: 7,
    corners: [[0,0],[0,242],[135,242],[135,296],[255,296],[255,203],[321,203],[321,83],[183,83],[183,0]] },
  { key: 'cape', name: 'Дорога к маяку', theme: 'coast', bridge: 7, tunnel: 2, technical: 3,
    corners: [[0,0],[0,189],[72,189],[72,305],[258,305],[258,229],[331,229],[331,149],[176,149],[176,66],[246,66],[246,0]] },
];

export function presetTracks(): Layout[] {
  return presets.map(preset => {
    const { corners } = preset;
    const pieces: Piece[] = [stockPiece('start')];
    const highland = preset.theme === 'alpine' || preset.theme === 'snow' || preset.theme === 'canyon';
    const climb = highland ? 'steepClimb' : 'climb';
    const descent = highland ? 'steepDescent' : 'descent';
    for (const [index, [x, z]] of corners.entries()) {
      const [nextX, nextZ] = corners[(index + 1) % corners.length];
      const [afterX, afterZ] = corners[(index + 2) % corners.length];
      const dx = nextX - x, dz = nextZ - z;
      let span = Math.abs(dx) + Math.abs(dz) - 2 * CORNER_CUT;
      if (index === 0) span -= straightUnits.start! + straightUnits.shuffle!;
      const ascent = stockPiece(climb);
      if (index === 0 && span >= ascent.length / 2) {
        pieces.push(ascent);
        span -= ascent.length / 2;
      }
      const extra: Kind | undefined = index === preset.bridge ? 'bridge' : index === preset.tunnel ? 'tunnelRock' : index === preset.technical ? 'chicane' : undefined;
      if (extra && span >= straightUnits[extra]!) {
        pieces.push(stockPiece(extra));
        span -= straightUnits[extra]!;
      }
      if (index === corners.length - 1 && span >= ascent.length / 2) {
        pieces.push(stockPiece(descent));
        span -= ascent.length / 2;
      }
      for (const kind of ['long', 'straight', 'short'] as const) {
        while (span >= straightUnits[kind]!) {
          pieces.push(stockPiece(kind));
          span -= straightUnits[kind]!;
        }
      }
      pieces.push(stockPiece('turn', Math.sign(dz * (afterX - nextX) - dx * (afterZ - nextZ))));
    }
    // This closes the last part of the first straight before the start.
    pieces.push(stockPiece('shuffle'));
    const x = corners.map(corner => corner[0]);
    const z = corners.map(corner => corner[1]);
    const centerX = (Math.min(...x) + Math.max(...x)) * SOCKET_UNIT / 2;
    const centerZ = (Math.min(...z) + Math.max(...z)) * SOCKET_UNIT / 2 - (CORNER_CUT + straightUnits.shuffle!) * SOCKET_UNIT;
    return { name: preset.name, pieces, lanes: 4, board: [centerX + (preset.theme === 'coast' ? 270 : 0), centerZ], world: {
      ...defaults, theme: preset.theme, seed: preset.key, terrain: 66, foliage: 79,
    } };
  });
}
