import { stockPiece, straightUnits } from './stock';
import type { Kind, Piece } from './track';
import { elevationModules, isElevationModule, oppositeGrade, type TurnModule } from './track-shapes';

export const routeTurns: Kind[] = ['flat45', 'flat90', 'flat135', 'flat180', 'bank45', 'bank90', 'bank135', 'bank180', 'verticalHairpin', 'riseTurn', 'fallTurn', 'mergeTaperTurn', 'doubleLoopExit'];
export function catalogRoute(count: number, lanes: number, required: ReadonlySet<Kind>, random: () => number, infield = 0) {
  const selected = [...required].filter(kind => routeTurns.includes(kind) || kind === 'hairpin');
  const winding = random() < .5 ? -1 : 1;
  if (!selected.length) selected.push('flat45', 'flat135');
  const corners: Piece[] = [];
  let angle = 0;
  for (const kind of selected) {
    const sign = angle > 135 ? -1 : 1;
    const piece = stockPiece(kind, winding * (kind === 'verticalHairpin' ? 1 : sign));
    corners.push(piece);
    angle += piece.angle * winding;
  }
  while (angle !== 180 && corners.length < 18) {
    const delta = 180 - angle;
    const change = Math.sign(delta) * Math.min(Math.abs(delta), 135);
    const kind = ('flat' + Math.abs(change)) as TurnModule;
    corners.push(stockPiece(kind, winding * Math.sign(change)));
    angle += change;
  }
  if (angle !== 180) return undefined;
  const legs: Piece[][] = corners.map(() => []);
  const opposite: Piece[][] = corners.map(() => []);
  legs[0].push(stockPiece('start'));
  opposite[0].push(stockPiece('straight'));
  if (lanes > 1) {
    legs[0].unshift(stockPiece('shuffle'));
    opposite[0].unshift(stockPiece('long'));
  }
  const spans = legs.map(leg => leg.reduce((sum, piece) => sum + piece.length, 0));
  const spanOf = (kind: Kind) => straightUnits[kind] ?? (isElevationModule(kind) ? elevationModules[kind].length / 2 : 0);
  const items = [...required].filter(kind => !selected.includes(kind) && kind !== 'start' && kind !== 'shuffle')
    .sort((a, b) => spanOf(b) - spanOf(a));
  const shuffleLeg = Math.floor(random() * legs.length);
  for (const kind of items) {
    if (!spanOf(kind)) return undefined;
    const targets = spans.map((span, index) => ({ index, score: span + random() * 135 })).sort((a, b) => a.score - b.score);
    const leg = kind === 'swapJump' || kind === 'wovenLoop' ? shuffleLeg : targets[0].index;
    const piece = stockPiece(kind, random() < .5 ? 1 : -1);
    spans[leg] += piece.length;
    if (kind === 'raisedSpan') {
      const ramp = stockPiece('levelLink');
      const down = oppositeGrade(ramp);
      legs[leg].push(ramp, piece, down);
      opposite[leg].unshift(ramp, piece, down);
      spans[leg] += ramp.length + down.length;
      continue;
    }
    legs[leg].push(piece);
    if (kind === 'wovenLoop' || kind === 'swapJump') opposite[leg].push(piece);
    else opposite[leg].unshift(oppositeGrade(piece));
  }
  if (infield) {
    const leg = Math.floor(random() * legs.length);
    const outside = infield > 2 ? 2 : 1;
    const reach = Array.from({ length: outside }, () => stockPiece('long'));
    const entry = stockPiece('turn', winding);
    const reverse = stockPiece('turn', -winding);
    const run = stockPiece('long');
    const pocket = [entry, ...reach, reverse, run, reverse, ...reach, entry];
    // Four 28 m sockets and the 112 m run advance 224 m along the original heading.
    // The facing leg adds the same advance, so the detour leaves closure intact.
    const from = legs[leg][0]?.kind === 'shuffle' ? 2 : legs[leg][0]?.kind === 'start' ? 1 : 0;
    legs[leg].splice(from, 0, ...pocket);
    opposite[leg].push(stockPiece('long'), stockPiece('long'));
  }
  let remaining = count - 2 * corners.length
    - [...legs, ...opposite].reduce((total, leg) => total + leg.length, 0);
  if (remaining % 2 !== 0) {
    if (remaining < 7) return undefined;
    const i = opposite[0].findIndex(piece => piece.kind === 'straight');
    opposite[0].splice(i, 1, ...Array.from({ length: 8 }, () => stockPiece('short')));
    remaining -= 7;
  }
  if (remaining < 0) return undefined;
  for (let i = 0; i < remaining; i += 2) {
    const leg = Math.floor(random() * legs.length);
    const piece = stockPiece(i < 6 && count < 60 && !selected.includes('verticalHairpin') ? 'straight' : 'short');
    legs[leg].push(piece);
    opposite[leg].unshift(piece);
  }
  const track = [...legs, ...opposite].flatMap((leg, index) => {
    const corner = corners[index % corners.length];
    return [...leg, index < corners.length ? corner : oppositeGrade(corner)];
  });
  const start = track.findIndex(piece => piece.kind === 'start');
  return track.slice(start).concat(track.slice(0, start));
}
