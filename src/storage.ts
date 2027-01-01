
import { BOARD_SIZE } from './board';
import { decorNames, parseWorld, type Decoration } from './world-layout';
import { CLOSURE_BUDGET, MAX_PIECES, kinds, type Layout, type Piece, type Kind } from './track';

export interface SavedTrack { id: string; date: number; layout: Layout }
type PackedPiece = [Kind, number, number, number, number[][]?, number?, number?, number?, boolean?, Piece['spline']?, true?, Piece['jumpAngles']?];
type PackedTrack = [string, number, string, PackedPiece[], number?, Layout['board']?, Layout['world']?, Decoration[]?, number?];
const PREFIX = 'cardrive.rails.v2.';
const pack = (tracks: SavedTrack[]) => JSON.stringify(tracks.map(({ id, date, layout }) =>
  [id, date, layout.name, layout.pieces.map(p => [p.kind, p.length, p.angle, p.rotation, p.controls, p.rise, p.radius, p.bank, p.localControls, p.spline, p.stock, p.jumpAngles]), layout.lanes, layout.board, layout.world, layout.decorations, layout.boardSize]));
function read(key: string): SavedTrack[] {
  try {
    return (JSON.parse(localStorage.getItem(PREFIX + key) ?? '[]') as PackedTrack[]).map(([id, date, name, pieces, lanes, board, world, decorations, boardSize]) => ({
      id, date, layout: { name, lanes: lanes ?? 1, board: board ?? undefined, boardSize: validBoardSize(boardSize) ? boardSize : undefined, world: world ?? undefined, decorations: decorations ?? undefined, pieces: pieces.map(([kind, length, angle, rotation, controls, rise, radius, bank, localControls, spline, stock, jumpAngles]) => ({
        kind, length, angle, rotation, controls: controls ?? undefined, rise: rise ?? undefined,
        radius: radius ?? undefined, bank: bank ?? undefined, localControls: localControls || undefined, spline: spline ?? undefined, stock: stock === true || undefined, jumpAngles: jumpAngles ?? undefined,
      })) },
    }));
  } catch {
    return [];
  }
}
export function saved() { return read('saved'); }
export function history() { return read('history'); }
export function store(layout: Layout, collection: 'saved' | 'history') {
  if (!layout.pieces.length) return true;
  const signature = JSON.stringify(layout.pieces);
  const items = read(collection).filter(item => (item.layout.lanes ?? 1) !== (layout.lanes ?? 1)
    || JSON.stringify(item.layout.pieces) !== signature
    || (collection === 'saved' && item.layout.name !== layout.name));
  items.unshift({ id: Date.now() + '-' + Math.floor(Math.random() * 1e6), date: Date.now(), layout });
  if (collection === 'history') items.splice(48);
  while (items.length) {
    try {
      localStorage.setItem(PREFIX + collection, pack(items));
      return true;
    } catch {
      if (collection === 'saved') return false;
      items.pop();
    }
  }
  return false;
}
export function exportLayout(layout: Layout) {
  const href = URL.createObjectURL(new Blob([JSON.stringify({ format: 'cardrive-track-1', ...layout })], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = href;
  link.download = (layout.name || 'CarDrive').replace(/[^\p{L}\p{N} _-]/gu, '') + '.json';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(href), 1000);
}
function validBoardSize(size: unknown): size is number {
  return typeof size === 'number' && Number.isFinite(size) && size >= 100 && size <= BOARD_SIZE;
}

export function parseLayout(text: string): Layout {
  const value = JSON.parse(text) as { name?: unknown; pieces?: unknown; format?: unknown; lanes?: unknown; board?: unknown; boardSize?: unknown; world?: unknown; decorations?: unknown };
  if (value.format !== 'cardrive-track-1' || typeof value.name !== 'string' || !Array.isArray(value.pieces)
      || value.pieces.length > MAX_PIECES + CLOSURE_BUDGET) throw new Error('Неизвестный формат трассы.');
  const pieces: Piece[] = value.pieces.map(p => {
    if (!p || !Object.hasOwn(kinds, p.kind) || !Number.isFinite(p.length) || p.length < 1 || p.length > (p.spline ? 12000 : 4000)
        || !Number.isFinite(p.angle) || Math.abs(p.angle) > 180 || !Number.isFinite(p.rotation)) {
      throw new Error('В файле есть недопустимый элемент.');
    }
    if (p.controls !== undefined && (p.kind !== 'join' && p.localControls !== true || !Array.isArray(p.controls) || ![4, 6].includes(p.controls.length)
      || !p.controls.every((row: unknown) => Array.isArray(row) && row.length === 3
        && row.every(value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 100000)))) {
      throw new Error('В файле есть некорректное замыкание.');
    }
    if (p.spline !== undefined && (!Array.isArray(p.spline) || p.spline.length < 1 || p.spline.length > 64
      || !p.spline.every((part: {span: number; controls: unknown[]}) => part && part.span > 0 && part.span <= 1
        && Array.isArray(part.controls) && part.controls.length === 4
        && part.controls.every(row => Array.isArray(row) && row.length === 3
          && row.every(value => Number.isFinite(value) && Math.abs(value) < 100000))))) {
      throw new Error('В файле есть некорректная кривая.');
    }
    if (p.rise !== undefined && (!Number.isFinite(p.rise) || Math.abs(p.rise) > 80)) throw new Error('Недопустимый перепад высоты.');
    if (p.radius != null && (!Number.isFinite(p.radius) || p.radius < 2 || p.radius > 500)
      || p.bank != null && (!Number.isFinite(p.bank) || p.bank < 0 || p.bank > 75)) throw new Error('Недопустимый радиус или наклон.');
    if (p.jumpAngles !== undefined && (p.kind !== 'swapJump' || !p.jumpAngles
      || typeof p.jumpAngles.launch !== 'number' || typeof p.jumpAngles.landing !== 'number'
      || Math.abs(p.jumpAngles.launch) > 12 || Math.abs(p.jumpAngles.landing) > 12
      || ![p.jumpAngles.launch, p.jumpAngles.landing].every(Number.isFinite))) {
      throw new Error('Недопустимые углы трамплина.');
    }
    return { kind: p.kind, length: p.length, angle: p.angle, rotation: p.rotation, controls: p.controls ?? undefined,
      rise: p.rise ?? undefined, radius: p.radius ?? undefined, bank: p.bank ?? undefined,
      localControls: p.localControls === true || undefined, spline: p.spline, stock: p.stock === true || undefined, jumpAngles: p.jumpAngles };

  });
  const lanes = value.lanes ?? 1;
  if (typeof lanes !== 'number' || !Number.isInteger(lanes) || lanes < 1 || lanes > 4) throw new Error('Число дорожек должно быть от 1 до 4.');
  const board = value.board;
  if (value.boardSize !== undefined && (!board || !validBoardSize(value.boardSize))) throw new Error('Недопустимый размер площадки.');
  if (board !== undefined && (!Array.isArray(board) || board.length !== 2 || !board.every(n => typeof n === 'number' && Number.isFinite(n)))) {
    throw new Error('Недопустимое положение площадки.');
  }
  const decorations = Array.isArray(value.decorations) ? value.decorations.slice(0, 300).filter(part =>
    part && Object.hasOwn(decorNames, part.kind) && [part.x, part.z, part.angle, part.scale].every(Number.isFinite)
    && Math.abs(part.x) < 4000 && Math.abs(part.z) < 4000 && part.scale >= .2 && part.scale <= 4) as Decoration[] : undefined;
  return { name: value.name.slice(0, 80), pieces, lanes, board: board as Layout['board'], boardSize: value.boardSize as number | undefined,
    world: parseWorld(value.world), decorations };
}
export function forget(id: string) {
  localStorage.setItem(PREFIX + 'saved', pack(saved().filter(item => item.id !== id)));
}
export function bestLap(layout: Layout, next?: number) {
  let id = 2166136261;
  for (const letter of JSON.stringify(layout.pieces)) id = Math.imul(id ^ letter.charCodeAt(0), 16777619);
  const key = PREFIX + 'lap.' + (id >>> 0) + ((layout.lanes ?? 1) > 1 ? '.' + layout.lanes : '');
  try {
    if (next !== undefined) localStorage.setItem(key, String(next));
    const result = Number(localStorage.getItem(key));
    return result > 0 ? result : null;
  } catch {
    return null;
  }
}
