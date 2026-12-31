
import { Vector3 } from 'three';
import { it, expect } from 'vitest';
import { RoadCollision } from '../src/road-collision';
import { autoClose, compile, defaultPiece } from '../src/track';
import { Driver } from '../src/driver';

it('перехватывает падение на полотно и удар снизу между двумя кадрами', () => {
  const course = compile([defaultPiece('straight')]);
  const collision = new RoadCollision([course]);
  const tangent = new Vector3(0, 0, 1);
  const hitFromAbove = collision.sweep(new Vector3(0, 9, 5), new Vector3(0, -12, 5), tangent)!;
  expect(hitFromAbove.normal.y).toBe(1);
  expect(hitFromAbove.time).toBeGreaterThan(.4);
  expect(hitFromAbove.time).toBeLessThan(.5);
  const hitFromBelow = collision.sweep(new Vector3(0, -12, 5), new Vector3(0, 9, 5), tangent)!;
  expect(hitFromBelow.normal.y).toBe(-1);
  expect(collision.sweep(new Vector3(4, 9, 5), new Vector3(4, -12, 5), tangent)).toBeUndefined();
});

it('отпускает машину на трамплине, затем принимает её на направляющую', () => {
  const pieces = autoClose([defaultPiece('straight'), defaultPiece('jump'), defaultPiece('long')])!;
  const course = compile(pieces, true, 1, true);
  expect(course.closed).toBe(true);
  const collision = new RoadCollision([course]);
  const driver = new Driver(course, null, 50, 1, 0, 0, collision, () => .99);
  driver.state = 'driving';
  driver.speed = 15;
  driver.distance = course.points.find(p => p.airborne)!.s;
  let flew = false;
  for (let i = 0; i < 150; i++) {
    driver.step({ gas: false, brake: false }, 1 / 120);
    if (driver.jumping) flew = true;
    if (flew && !driver.jumping) break;
  }
  expect(flew).toBe(true);
  expect(driver.state, driver.reason).toBe('driving');
  expect(driver.jumping).toBe(false);
});
