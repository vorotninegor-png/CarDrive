import { PerspectiveCamera, Vector3 } from 'three';
import type { Object3D } from 'three';
import type { VisualDriver } from './lan/playback';
import type { Kind, TrackPoint } from './track';

export const raceCameras = ['chase', 'first', 'front', 'cinematic'] as const;
export type RaceCameraMode = typeof raceCameras[number];
export type CameraMode = RaceCameraMode | 'free';
export const cameraNames: Record<CameraMode, string> = {
  chase: 'Камера сзади', front: 'Камера спереди', first: 'Первое лицо',
  cinematic: 'Кинематографическая камера', free: 'Свободная камера',
};

const stunts = new Set<Kind>(['loop', 'asyncLoop', 'doubleLoop', 'doubleLoopExit', 'wovenLoop',
  'spiral', 'taperLoop', 'mergeTaper', 'mergeTaperTurn', 'barrel', 'swapJump', 'verticalHairpin']);
const TAU = 2 * Math.PI;

export class RaceCamera {
  private readonly target = new PerspectiveCamera();
  private readonly ahead = new Vector3();
  private readonly up = new Vector3();
  private readonly right = new Vector3();
  private readonly focus = new Vector3();
  private readonly separation = new Vector3();
  private direction = 0;
  private height = 0;
  private radius = 0;
  private lead = 0;
  private side = 1;
  private transition = false;
  private previousMode?: RaceCameraMode;

  reset() { this.previousMode = undefined; }

  update(camera: PerspectiveCamera, mode: RaceCameraMode, dt: number, car: Object3D, driver: VisualDriver,
    road: TrackPoint, kind: Kind, nearby: readonly Object3D[]) {
    const first = mode === 'first';
    const changing = this.previousMode !== mode;
    const snap = this.previousMode === undefined;
    if (changing) this.transition = !snap;
    this.previousMode = mode;
    this.ahead.set(0, 0, 1).applyQuaternion(car.quaternion);
    this.up.set(0, 1, 0).applyQuaternion(car.quaternion);
    if (!first && (driver.jumping && road.stunt || driver.state === 'crashed' || driver.righting > 0)) {
      this.ahead.copy(road.forward);
      this.up.copy(road.up);
    }
    this.right.crossVectors(this.up, this.ahead).normalize();
    let angle = 0, distance = 6.1, elevation = 2.45, focusAhead = 3.8;
    if (first) {
      distance = -.32;
      elevation = .68;
      focusAhead = 8;
    } else if (mode === 'front') {
      angle = Math.PI;
      elevation = 2;
      focusAhead = -.65;
    } else if (mode === 'cinematic') {
      const curve = road.curvature.dot(road.right);
      const aerial = driver.jumping;
      const stunt = stunts.has(kind) && (!road.stunt || aerial || road.forward.y > .22);
      const event = driver.state === 'crashed' || driver.state === 'finished';
      let passing = false;
      if (!aerial && !event && !stunt) for (const other of nearby) {
        if (other === car) continue;
        this.separation.copy(other.position).sub(car.position);
        if (this.separation.lengthSq() > 25) continue;
        const lateral = this.separation.dot(this.right);
        if (Math.abs(lateral) < 1.15) continue;
        this.side = -Math.sign(lateral);
        passing = true;
        break;
      }
      if (!passing && Math.abs(curve) > .003 && !aerial) this.side = -Math.sign(curve);
      const corner = Math.min(1, Math.abs(curve) * 32);
      angle = this.side * (aerial || event ? 1.06 : stunt || passing ? .79 : .23 + .66 * corner);
      distance = aerial ? 8.6 : stunt || event ? 7.7 : 6.7;
      elevation = aerial ? 2.85 : stunt || event ? 2.65 : 2.2;
      focusAhead = aerial || event ? .7 : stunt ? 1.5 : 2.75;
    }

    // Ease offsets in the car's frame. The camera and car use the same
    // interpolated position, avoiding a trailing target at high speed.
    let turn = angle - this.direction;
    turn -= TAU * Math.round(turn / TAU);
    const mix = snap ? 1 : 1 - Math.exp(-dt * (this.transition ? 8 : 10));
    this.direction += turn * mix;
    this.radius += (distance - this.radius) * mix;
    this.height += (elevation - this.height) * mix;
    this.lead += (focusAhead - this.lead) * mix;
    const waitingForCamera = Math.abs(turn) + Math.abs(distance - this.radius) + Math.abs(elevation - this.height) > .04;
    if (!waitingForCamera) this.transition = false;
    camera.position.copy(car.position).addScaledVector(this.ahead, -Math.cos(this.direction) * this.radius)
      .addScaledVector(this.right, Math.sin(this.direction) * this.radius).addScaledVector(this.up, this.height);
    this.focus.copy(car.position).addScaledVector(this.ahead, this.lead).addScaledVector(this.up, first ? .67 : .32);
    this.target.position.copy(camera.position);
    this.target.up.copy(this.up);
    this.target.lookAt(this.focus);
    const rotationMix = snap || !this.transition && first ? 1 : 1 - Math.exp(-dt * (this.transition ? 13 : 26));
    camera.quaternion.slerp(this.target.quaternion, rotationMix);
    return !first || this.radius > 1.25;
  }
}
