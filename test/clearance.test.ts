
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { conflicts } from '../src/clearance';
import { compileLayout } from '../src/network';
import { compile, defaultPiece, type Course } from '../src/track';

function roadAt(x: number, y: number, z: number, angle: number): Course {
  const route = compile([{ ...defaultPiece('straight'), length: 20 }], false);
  const origin = new Vector3(x, y, z);
  const up = new Vector3(0, 1, 0);
  route.points.forEach(p => {
    p.position.sub(new Vector3(0, 0, 10)).applyAxisAngle(up, angle).add(origin);
    p.forward.applyAxisAngle(up, angle);
    p.right.applyAxisAngle(up, angle);
  });
  return route;
}

describe('габариты полотна', () => {
  it('отмечает пересечение на одной высоте и пропускает эстакаду, стыки и параллельные рельсы', () => {
    const straight = roadAt(0, 0, 0, 0);
    expect(conflicts([straight, roadAt(0, 0, 0, Math.PI / 2)], 0, false).size).toBeGreaterThan(0);
    expect(conflicts([straight, roadAt(0, 1.4, 0, Math.PI / 2)], 0, false).size).toBe(0);
    expect(conflicts([straight, roadAt(0, 1.4, 0, Math.PI / 2)], 0, false, [defaultPiece('tunnel')]).size).toBe(1);
    expect(conflicts([straight, roadAt(1.72, 0, 0, 0)], 0, false).size).toBe(0);
    const join = compileLayout({ name: 'стык', lanes: 4, pieces: [defaultPiece('straight'), defaultPiece('long'), defaultPiece('short')] });
    expect(join.problems.size).toBe(0);
  });
  it('разводит переставляющиеся дорожки по высоте', () => {
    const pieces = [{ ...defaultPiece('shuffle'), length: 65 }, defaultPiece('bridge')];
    for (const lanes of [2, 3, 4]) {
      expect(compileLayout({ name: 'верх и низ', lanes, pieces }).problems.size).toBe(0);
    }
  });
});
