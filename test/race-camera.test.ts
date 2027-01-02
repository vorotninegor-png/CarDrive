import { Object3D, PerspectiveCamera, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { Driver } from '../src/driver';
import { RaceCamera, raceCameras, type RaceCameraMode } from '../src/race-camera';
import { stockPiece } from '../src/stock';
import { compileLayout } from '../src/network';

function rig() {
  const car = new Object3D();
  const camera = new PerspectiveCamera();
  const following = new RaceCamera();
  const course = compileLayout({ name: 'Camera', pieces: [stockPiece('swapJump')] }, false).base;
  const driver = new Driver(course);
  const road = course.points[0];
  return { car, camera, following, driver, road };
}

for (const from of raceCameras) for (const to of raceCameras) {
  if (from === to) continue;
  it('blends ' + from + ' to ' + to, () => {
    const { car, camera, following, driver, road } = rig();
    const update = (mode: RaceCameraMode, dt: number) => following.update(camera, mode, dt, car, driver, road, 'straight', []);
    update(from, 0);
    const start = camera.position.clone();
    const startRotation = camera.quaternion.clone();
    update(to, 1 / 60);
    expect(camera.position.distanceTo(start)).toBeLessThan(.045);
    expect(camera.quaternion.angleTo(startRotation)).toBeLessThan(.04);

    for (let frame = 0; frame < 110; frame++) {
      const dt = frame % 3 === 0 ? 1 / 30 : 1 / 90;
      const previous = camera.position.clone();
      const lastRotation = camera.quaternion.clone();
      car.position.z += 38 * dt;
      update(to, dt);
      previous.z += 38 * dt;
      expect(camera.position.distanceTo(previous)).toBeLessThan(29 * dt);
      expect(camera.quaternion.angleTo(lastRotation)).toBeLessThan(5.5 * dt);
      expect(camera.position.y).toBeGreaterThan(.74);
    }
    const expected = new PerspectiveCamera();
    new RaceCamera().update(expected, to, 0, car, driver, road, 'straight', []);
    expect(camera.position.distanceTo(expected.position)).toBeLessThan(.15);
    expect(camera.quaternion.angleTo(expected.quaternion)).toBeLessThan(.035);
  });
}

it('keeps velocity continuous when a new camera interrupts the orbit', () => {
  const { car, camera, following, driver, road } = rig();
  const update = (mode: RaceCameraMode, dt = 1 / 120) =>
    following.update(camera, mode, dt, car, driver, road, 'straight', []);
  update('chase');
  for (let frame = 0; frame < 41; frame++) update('front');
  const previous = camera.position.clone();
  update('front');
  const step = camera.position.clone().sub(previous);
  previous.copy(camera.position);
  update('first');
  expect(camera.position.clone().sub(previous).distanceTo(step)).toBeLessThan(.025);
});

it('keeps the horizon stable during an airborne flip while switching cameras', () => {
  const { car, camera, following, driver, road } = rig();
  road.t = .65;
  driver.isPlannedJump = true;
  const rollAxis = new Vector3(1, 0, 0);
  following.update(camera, 'cinematic', 0, car, driver, road, 'swapJump', []);
  for (let i = 0; i < 80; i++) {
    car.quaternion.setFromAxisAngle(rollAxis, i * Math.PI / 40);
    const previous = camera.quaternion.clone();
    following.update(camera, i < 30 ? 'cinematic' : 'first', 1 / 60, car, driver, road, 'swapJump', []);
    expect(camera.quaternion.angleTo(previous)).toBeLessThan(.065);
  }
});
