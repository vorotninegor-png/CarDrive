import { stockPiece } from './stock';
import type { TurnModule } from './track-shapes';
import type { Piece } from './track';

// Opposite headings receive equal socket lengths. The order and types of
// straight-span modules can vary independently without changing closure.
export function diagonalRoute(count: number, level: number, lanes: number, random: () => number, serpentine = false): Piece[] | undefined {
  const turns = count < 20 ? (random() < .5 ? [45, 135] : [135, 45])
    : count < 36 || level <= 4 ? [45, 45, 90]
    : random() < .42 ? [135, -90, 45, 90] : [45, -45, 45, 45, 45, 45];
  const odd = count % 2;
  const snakeAngle = level >= 9 && random() < .5 ? 180 : 90;
  const snakeCount = 3 + Math.floor(random() * 4);
  const compensation = snakeCount % 2;
  const snake = serpentine ? Array.from({ length: snakeCount + compensation }, (_, i) =>
    [stockPiece(snakeAngle === 180 ? 'bank180' : 'bank90', i % 2 ? 1 : -1), stockPiece('short')]).flat() : [];
  const fixed = 2 * turns.length + 2 + (lanes > 1 ? 2 : 0) + odd * 7 + 2 * snake.length;
  if (count < fixed) return;
  const legs: Piece[][] = turns.map(() => []);
  const opposite: Piece[][] = turns.map(() => []);
  legs[0].push(stockPiece('start'));
  if (odd) opposite[0].push(...Array.from({ length: 8 }, () => stockPiece('short')));
  else opposite[0].push(stockPiece('straight'));
  if (lanes > 1) {
    legs[0].unshift(stockPiece('shuffle'));
    opposite[0].unshift(stockPiece('long'));
  }
  if (snake.length) { legs[1].push(...snake); opposite[1].push(...snake); }
  for (let i = fixed; i < count; i += 2) {
    const leg = Math.floor(random() * legs.length);
    const variation = random();
    const kind = count > 180 || count >= 70 && variation < .68 ? 'short'
      : level >= 7 && variation > .96 ? 'chicane'
      : count < 60 && variation > .86 ? 'long' : 'straight';
    legs[leg].push(stockPiece(kind, random() < .5 ? -1 : 1));
    opposite[leg].unshift(stockPiece(kind, random() < .5 ? -1 : 1));
  }
  const bank = turns.map(() => random() < Math.min(.8, level / 12));
  const result = [...legs, ...opposite].flatMap((leg, index) => {
    const corner = index % turns.length;
    const type = (bank[corner] ? 'bank' : 'flat') + Math.abs(turns[corner]);
    return [...leg, stockPiece(type as TurnModule, Math.sign(turns[corner]))];
  });
  const start = result.findIndex(piece => piece.kind === 'start');
  return result.slice(start).concat(result.slice(0, start));
}
