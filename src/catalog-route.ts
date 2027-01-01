import { stockPiece, straightUnits } from './stock';
import type { Kind, Piece } from './track';
import { elevationModules, isElevationModule, oppositeGrade, type TurnModule } from './track-shapes';

export const routeTurns: Kind[] = ['flat45', 'flat90', 'flat135', 'flat180', 'bank45', 'bank90', 'bank135', 'bank180', 'verticalHairpin', 'riseTurn', 'fallTurn', 'mergeTaperTurn', 'doubleLoopExit'];
export function catalogRoute(count: number, lanes: number, required: ReadonlySet<Kind>, random: () => number, infield = 0, varied = false) {
  const selected = [...required].filter(kind => routeTurns.includes(kind) || kind === 'hairpin');
  const winding = random() < .5 ? -1 : 1;
  if (infield >= 9 && selected.length > 3) {
    // Change the order of the actual catalogue bends as well as the intervening straights.
    for (let i = selected.length - 1; i > 0; i--) {
      const other = Math.floor(random() * (i + 1));
      [selected[i], selected[other]] = [selected[other], selected[i]];
    }
  }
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
  if (varied && corners.length < 3 && count >= 70) {
    const side = random() < .5 ? winding : -winding;
    const diagonal = [stockPiece('flat45', side), stockPiece('flat45', -side)];
    if (random() < .5) corners.push(...diagonal);
    else corners.unshift(...diagonal);
  }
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
  // Offset the matching runways from the woven loops. Avoid both stacking
  // the two longest modules and repeating them half a circuit apart.
  const runwayLeg = required.has('wovenLoop') && infield
    ? (shuffleLeg + Math.round(legs.length * .618)) % legs.length : shuffleLeg;
  for (const kind of items) {
    if (!spanOf(kind)) return undefined;
    const targets = spans.map((span, index) => ({ index, score: span + random() * 135 })).sort((a, b) => a.score - b.score);
    const leg = kind === 'swapJump' ? runwayLeg : kind === 'wovenLoop' ? shuffleLeg : targets[0].index;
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
  if (infield >= 21) {
    // Deeper stock switchbacks are attached to one or two separated legs rather than the perimeter corners.
    const first = Math.floor(random() * legs.length);
    const second = (first + Math.max(1, Math.floor(legs.length / 2))) % legs.length;
    const inserts = infield % 3 && second !== first ? [first, second] : [first];
    for (const [index, leg] of inserts.entries()) {
      const side = index ? -winding : winding;
      const bearings = [side, -side, -side, side];
      const reach = Array.from({ length: 1 + (infield + index) % 4 }, () => stockPiece('long'));
      const run = infield % 2 ? stockPiece('bridge') : stockPiece('long');
      const [a,b,c,d] = bearings.map(value => stockPiece('turn',value));
      const pocket = [a,...reach,b,run,c,...reach,d];
      const mate = run.kind === 'long' ? [stockPiece('long'),stockPiece('long')]
        : [stockPiece('bridge'),stockPiece('long')];
      const from = leg === 0 ? (lanes > 1 ? 2 : 1) : 0;
      if (infield % 4 < 2) legs[leg].splice(from,0,...pocket);
      else legs[leg].push(...pocket);
      opposite[leg].push(...mate);
    }
  } else if (infield >= 5) {
    // Use independent traverses on two axes. Both halves add identical socket displacements in
    // opposite headings; the pieces can stay stock and neither the road nor the lap seam is stretched.
    const headings = corners.map((_, i) => corners.slice(0, i).reduce((heading, corner) => heading + corner.angle, 0));
    const first = Math.floor(random() * legs.length);
    const second = headings.findIndex(heading => Math.abs(Math.sin((heading - headings[first]) * Math.PI / 180)) > .65);
    const traverses = second >= 0 && infield % 3 !== 2 ? [first, second] : [first];
    for (const [index, leg] of traverses.entries()) {
      const direction = index % 2 ? -winding : winding;
      const run = infield % 3 === 0 || !index ? 'long' : 'straight';
      const link = (side: number, raised: boolean) => {
        const reach = Array.from({ length: infield >= 13 ? 3 : infield >= 9 ? 2 : 1 }, () => stockPiece(run));
        const diagonal = [stockPiece('flat45', side), ...reach, stockPiece('flat45', -side)];
        if (infield % 4 !== 1) diagonal.push(stockPiece('flat45', -side), ...reach, stockPiece('flat45', side));
        if (raised) diagonal.push(stockPiece('climb'), stockPiece('straight'), stockPiece('descent'));
        return diagonal;
      };
      // Each S returns to its original heading and lateral position. Vary handedness and
      // placement to keep both sides of the circuit distinct.
      const grade = infield % 2 === 0 && !index;
      const from = leg === 0 ? (lanes > 1 ? 2 : 1) : 0;
      legs[leg].splice(from, 0, ...link(direction, grade));
      opposite[leg].push(...link(infield % 2 && infield % 4 !== 1 ? -direction : direction, grade));
    }
  } else if (infield) {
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
    const extend = varied && required.size > 12 && count < 160 && infield >= 5 && i < (infield % 5) * 2;
    const piece = stockPiece(extend ? (infield % 2 ? 'long' : 'straight')
      : i < 6 && count < 60 && !selected.includes('verticalHairpin') ? 'straight' : 'short');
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
